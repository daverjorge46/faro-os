import http from 'node:http';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import type { Store } from './store.ts';

/**
 * Root access for the agent, under the owner's control.
 *
 * The agent runs as an unprivileged account. When it needs root it runs
 * `faro-sudo <command>`, which reaches the faro-root daemon; that daemon asks
 * this module for a decision over a private Unix socket and executes only on
 * "allowed". A decision comes from one of three places, checked in order:
 * a trust window (at most a day; there is no "trust forever"), an "always
 * allow" rule for that exact command in that folder with those very files
 * (faro-root reports the fingerprint of every file in the command that the
 * agent could have changed: a changed script asks again), or the owner
 * answering the request from a signed-in device.
 */

const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_PENDING = 20;
const MAX_ARGV_BYTES = 32 * 1024;
const AUDIT_KEEP = 500;
/** What "trust until I turn it off" was saved as before it was removed: now it means ask. */
export const TRUST_FOREVER = -1;
const MAX_TRUST_MINUTES = 24 * 60;

/** Files the command uses that the agent could change, by path: their SHA-256 (from faro-root). */
export type RootFiles = Record<string, string>;

export interface RootRule {
  argv: string[];
  cwd: string;
  files: RootFiles;
}

function ruleKey(argv: string[], cwd: string, files: RootFiles): string {
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify({ argv, cwd, files: sorted });
}

export function isValidFiles(value: unknown): value is RootFiles {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length <= 64 &&
    Object.entries(value).every(([path, hash]) => path.startsWith('/') && path.length < 4096 && typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash))
  );
}

export interface RootRequest {
  id: string;
  argv: string[];
  cwd: string;
  files: RootFiles;
  createdAt: number;
  expiresAt: number;
}

export interface AuditEntry {
  id: number;
  argv: string[];
  cwd: string;
  decision: 'approved' | 'denied' | 'expired' | 'rule' | 'trusted';
  decidedBy: string | null;
  createdAt: number;
  exitCode: number | null;
}

interface Pending extends RootRequest {
  settle(outcome: { allowed: boolean; reason: string; auditId: number }): void;
  timer: NodeJS.Timeout;
}

export function isValidArgv(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((part) => typeof part === 'string' && !part.includes('\u0000')) &&
    (value[0] as string).length > 0 &&
    JSON.stringify(value).length <= MAX_ARGV_BYTES
  );
}

export class RootAccess {
  private readonly store: Store;
  private readonly pending = new Map<string, Pending>();
  private readonly listeners = new Set<() => void>();

  constructor(store: Store) {
    this.store = store;
    store.db.exec(`
      DROP TABLE IF EXISTS root_rules;
      CREATE TABLE IF NOT EXISTS root_rules_v2 (key TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS root_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        argv TEXT NOT NULL,
        cwd TEXT NOT NULL,
        decision TEXT NOT NULL,
        decided_by TEXT,
        created_at INTEGER NOT NULL,
        exit_code INTEGER
      );
    `);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  // ---- policy -----------------------------------------------------------

  /** 0 = ask every time, otherwise the epoch-ms deadline of the trust window (a saved "forever" asks). */
  trustUntil(now = Date.now()): number {
    const value = Number(this.store.getMeta('root_trust_until') ?? 0);
    return value > now ? value : 0;
  }

  setTrust(minutes: number | null, now = Date.now()): void {
    if (minutes !== null && !(Number.isInteger(minutes) && minutes > 0 && minutes <= MAX_TRUST_MINUTES)) throw new Error('a trust window is 1 to 1440 minutes');
    const value = minutes ? now + minutes * 60_000 : 0;
    this.store.setMeta('root_trust_until', String(value));
    this.changed();
  }

  rules(): RootRule[] {
    const rows = this.store.db.prepare('SELECT key FROM root_rules_v2 ORDER BY created_at').all() as { key: string }[];
    return rows.map((row) => JSON.parse(row.key) as RootRule);
  }

  /** Removes every rule for that command in that folder (whatever its files were). */
  removeRule(argv: string[], cwd: string): void {
    for (const rule of this.rules()) {
      if (rule.cwd === cwd && JSON.stringify(rule.argv) === JSON.stringify(argv)) {
        this.store.db.prepare('DELETE FROM root_rules_v2 WHERE key = ?').run(ruleKey(rule.argv, rule.cwd, rule.files));
      }
    }
    this.changed();
  }

  private hasRule(argv: string[], cwd: string, files: RootFiles): boolean {
    return !!this.store.db.prepare('SELECT 1 FROM root_rules_v2 WHERE key = ?').get(ruleKey(argv, cwd, files));
  }

  // ---- audit ------------------------------------------------------------

  private record(argv: string[], cwd: string, decision: AuditEntry['decision'], decidedBy: string | null): number {
    const result = this.store.db
      .prepare('INSERT INTO root_audit (argv, cwd, decision, decided_by, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(JSON.stringify(argv), cwd, decision, decidedBy, Date.now());
    const id = Number(result.lastInsertRowid);
    this.store.db.prepare('DELETE FROM root_audit WHERE id <= ?').run(id - AUDIT_KEEP);
    return id;
  }

  recordExit(auditId: number, exitCode: number): void {
    this.store.db.prepare('UPDATE root_audit SET exit_code = ? WHERE id = ?').run(exitCode, auditId);
    this.changed();
  }

  audit(limit = 30): AuditEntry[] {
    const rows = this.store.db.prepare('SELECT * FROM root_audit ORDER BY id DESC LIMIT ?').all(limit) as Record<
      string,
      unknown
    >[];
    return rows.map((row) => ({
      id: Number(row.id),
      argv: JSON.parse(row.argv as string) as string[],
      cwd: row.cwd as string,
      decision: row.decision as AuditEntry['decision'],
      decidedBy: (row.decided_by as string | null) ?? null,
      createdAt: Number(row.created_at),
      exitCode: row.exit_code == null ? null : Number(row.exit_code),
    }));
  }

  // ---- requests ---------------------------------------------------------

  listPending(): RootRequest[] {
    return [...this.pending.values()].map(({ id, argv, cwd, files, createdAt, expiresAt }) => ({ id, argv, cwd, files, createdAt, expiresAt }));
  }

  /** Resolves once the command is allowed or refused. Never rejects. */
  request(argv: string[], cwd: string, files: RootFiles = {}): Promise<{ allowed: boolean; reason: string; auditId: number }> {
    if (this.trustUntil() !== 0) {
      const auditId = this.record(argv, cwd, 'trusted', null);
      this.changed();
      return Promise.resolve({ allowed: true, reason: 'trust window active', auditId });
    }
    if (this.hasRule(argv, cwd, files)) {
      const auditId = this.record(argv, cwd, 'rule', null);
      this.changed();
      return Promise.resolve({ allowed: true, reason: 'always-allow rule', auditId });
    }
    if (this.pending.size >= MAX_PENDING) {
      return Promise.resolve({ allowed: false, reason: 'too many requests are already waiting for the owner', auditId: 0 });
    }
    return new Promise((resolve) => {
      const id = randomBytes(12).toString('base64url');
      const now = Date.now();
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        const auditId = this.record(argv, cwd, 'expired', null);
        resolve({ allowed: false, reason: 'the owner did not answer in time', auditId });
        this.changed();
      }, APPROVAL_TIMEOUT_MS);
      this.pending.set(id, { id, argv, cwd, files, createdAt: now, expiresAt: now + APPROVAL_TIMEOUT_MS, settle: resolve, timer });
      this.changed();
    });
  }

  /** The requester went away (agent stopped the command): drop the card. */
  cancel(argv: string[], cwd: string): void {
    for (const entry of this.pending.values()) {
      if (entry.cwd === cwd && JSON.stringify(entry.argv) === JSON.stringify(argv)) {
        clearTimeout(entry.timer);
        this.pending.delete(entry.id);
        entry.settle({ allowed: false, reason: 'cancelled', auditId: 0 });
      }
    }
    this.changed();
  }

  decide(id: string, approve: boolean, remember: boolean, deviceName: string): boolean {
    const entry = this.pending.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    if (approve && remember) {
      this.store.db
        .prepare('INSERT OR IGNORE INTO root_rules_v2 (key, created_at) VALUES (?, ?)')
        .run(ruleKey(entry.argv, entry.cwd, entry.files), Date.now());
    }
    const auditId = this.record(entry.argv, entry.cwd, approve ? 'approved' : 'denied', deviceName);
    entry.settle({ allowed: approve, reason: approve ? 'approved by the owner' : 'denied by the owner', auditId });
    this.changed();
    return true;
  }

  snapshot() {
    return { trustUntil: this.trustUntil(), pending: this.listPending(), rules: this.rules(), audit: this.audit() };
  }

  close(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.settle({ allowed: false, reason: 'Faro OS is restarting', auditId: 0 });
    }
    this.pending.clear();
  }
}

/**
 * The private door the faro-root daemon knocks on. A Unix socket readable only
 * by this service account (and root): the agent account cannot reach it, so it
 * can ask for root only through faro-root, never answer on the owner's behalf.
 */
export function startRootSocket(root: RootAccess, socketPath: string): http.Server {
  fs.rmSync(socketPath, { force: true });
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const reply = (status: number, body: unknown) => {
        if (res.writableEnded) return;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      let body: { argv?: unknown; cwd?: unknown; files?: unknown; auditId?: unknown; exitCode?: unknown };
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as typeof body;
      } catch {
        return reply(400, { error: 'malformed JSON' });
      }
      if (req.method === 'POST' && req.url === '/request') {
        if (!isValidArgv(body.argv)) return reply(400, { error: 'argv must be a non-empty array of strings' });
        const argv = body.argv;
        const cwd = typeof body.cwd === 'string' && body.cwd.startsWith('/') ? body.cwd : '/';
        if (body.files !== undefined && !isValidFiles(body.files)) return reply(400, { error: 'files must map paths to SHA-256 fingerprints' });
        const files = (body.files ?? {}) as RootFiles;
        let answered = false;
        res.on('close', () => {
          if (!answered) root.cancel(argv, cwd);
        });
        void root.request(argv, cwd, files).then((outcome) => {
          answered = true;
          reply(200, outcome);
        });
        return;
      }
      if (req.method === 'POST' && req.url === '/result') {
        if (typeof body.auditId === 'number' && typeof body.exitCode === 'number') root.recordExit(body.auditId, body.exitCode);
        return reply(200, { ok: true });
      }
      reply(404, { error: 'not found' });
    });
  });
  server.listen(socketPath, () => fs.chmodSync(socketPath, 0o600));
  return server;
}
