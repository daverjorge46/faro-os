import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface Credential {
  id: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  deviceName: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface Session {
  credentialId: string;
  expiresAt: number;
  lastSeenAt: number;
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_IDLE_MS = 14 * 24 * 60 * 60 * 1000;
/** Crockford base32 without I, L, O, U: unambiguous when read from a terminal. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** 16 symbols x 5 bits = 80 bits of entropy, grouped for typing. */
export function generateEnrollmentCode(): string {
  const bytes = randomBytes(16);
  let out = '';
  for (let i = 0; i < 16; i++) {
    out += CODE_ALPHABET[bytes[i]! & 31];
    if (i % 4 === 3 && i < 15) out += '-';
  }
  return out;
}

export function normalizeEnrollmentCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/[^0-9A-Z]/g, '');
}

export class Store {
  readonly db: DatabaseSync;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path.join(dataDir, 'faro.sqlite'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS credentials (
        id TEXT PRIMARY KEY,
        public_key BLOB NOT NULL,
        counter INTEGER NOT NULL,
        transports TEXT NOT NULL,
        device_name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id_hash TEXT PRIMARY KEY,
        credential_id TEXT NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS enrollments (
        code_hash TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  // ---- meta -------------------------------------------------------------

  getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value;
  }

  deleteMeta(key: string): void {
    this.db.prepare('DELETE FROM meta WHERE key = ?').run(key);
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  /** Stable opaque WebAuthn user handle for the single owner. */
  ownerHandle(): Uint8Array<ArrayBuffer> {
    let hex = this.getMeta('owner_handle');
    if (!hex) {
      hex = randomBytes(32).toString('hex');
      this.setMeta('owner_handle', hex);
    }
    return new Uint8Array(Buffer.from(hex, 'hex'));
  }

  // ---- credentials ------------------------------------------------------

  private rowToCredential(row: Record<string, unknown>): Credential {
    return {
      id: row.id as string,
      publicKey: new Uint8Array(row.public_key as Uint8Array),
      counter: Number(row.counter),
      transports: JSON.parse(row.transports as string) as string[],
      deviceName: row.device_name as string,
      createdAt: Number(row.created_at),
      lastUsedAt: row.last_used_at == null ? null : Number(row.last_used_at),
    };
  }

  listCredentials(): Credential[] {
    const rows = this.db.prepare('SELECT * FROM credentials ORDER BY created_at').all() as Record<string, unknown>[];
    return rows.map((row) => this.rowToCredential(row));
  }

  getCredential(id: string): Credential | undefined {
    const row = this.db.prepare('SELECT * FROM credentials WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToCredential(row) : undefined;
  }

  countCredentials(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM credentials').get() as { n: number };
    return Number(row.n);
  }

  addCredential(c: Omit<Credential, 'createdAt' | 'lastUsedAt'>, now = Date.now()): void {
    this.db
      .prepare(
        'INSERT INTO credentials (id, public_key, counter, transports, device_name, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      // Enrolling signs the device in, so it counts as its first use.
      .run(c.id, c.publicKey, c.counter, JSON.stringify(c.transports), c.deviceName, now, now);
  }

  touchCredential(id: string, counter: number, now = Date.now()): void {
    this.db.prepare('UPDATE credentials SET counter = ?, last_used_at = ? WHERE id = ?').run(counter, now, id);
  }

  /** Removes the device and, through the foreign key, every session it holds. */
  deleteCredential(id: string): boolean {
    return this.db.prepare('DELETE FROM credentials WHERE id = ?').run(id).changes > 0;
  }

  // ---- sessions ---------------------------------------------------------

  createSession(credentialId: string, now = Date.now()): { token: string; expiresAt: number } {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now + SESSION_TTL_MS;
    this.db
      .prepare('INSERT INTO sessions (id_hash, credential_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(token), credentialId, now, expiresAt, now);
    return { token, expiresAt };
  }

  getSession(token: string, now = Date.now()): Session | undefined {
    if (!token) return undefined;
    const hash = sha256(token);
    const row = this.db.prepare('SELECT * FROM sessions WHERE id_hash = ?').get(hash) as
      | Record<string, unknown>
      | undefined;
    if (!row) return undefined;
    const expiresAt = Number(row.expires_at);
    const lastSeenAt = Number(row.last_seen_at);
    if (expiresAt <= now || lastSeenAt + SESSION_IDLE_MS <= now) {
      this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(hash);
      return undefined;
    }
    // Sliding idle window; throttled so a busy tab does not write on every request.
    if (now - lastSeenAt > 60_000) {
      this.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?').run(now, hash);
    }
    return { credentialId: row.credential_id as string, expiresAt, lastSeenAt: now };
  }

  deleteSession(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(token));
  }

  // ---- enrollment codes -------------------------------------------------

  createEnrollment(ttlMs: number, now = Date.now()): { code: string; expiresAt: number } {
    this.db.prepare('DELETE FROM enrollments WHERE expires_at <= ?').run(now);
    const code = generateEnrollmentCode();
    const expiresAt = now + ttlMs;
    this.db
      .prepare('INSERT INTO enrollments (code_hash, expires_at) VALUES (?, ?)')
      .run(sha256(normalizeEnrollmentCode(code)), expiresAt);
    return { code, expiresAt };
  }

  isEnrollmentValid(code: string, now = Date.now()): boolean {
    const row = this.db
      .prepare('SELECT expires_at FROM enrollments WHERE code_hash = ?')
      .get(sha256(normalizeEnrollmentCode(code))) as { expires_at: number } | undefined;
    return !!row && Number(row.expires_at) > now;
  }

  /** Single use: returns true only for the caller that actually removed a live code. */
  consumeEnrollment(code: string, now = Date.now()): boolean {
    const result = this.db
      .prepare('DELETE FROM enrollments WHERE code_hash = ? AND expires_at > ?')
      .run(sha256(normalizeEnrollmentCode(code)), now);
    return result.changes > 0;
  }
}
