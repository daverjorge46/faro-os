import { randomBytes } from 'node:crypto';
import { sha256 } from './store.ts';
import type { Store } from './store.ts';
import type { Vault } from './vault.ts';

/**
 * People who may sign in with Google, in addition to the owner's passkey devices.
 *
 * There is one administrator, named on the server console with `faro google`.
 * Everyone else on the list is a member: they can talk to the agent and use
 * the single box, and nothing that belongs to the machine (root approvals,
 * the key vault, devices, updates, this list).
 */

export type Role = 'admin' | 'member';

export interface User {
  email: string;
  role: Role;
  name: string | null;
  addedAt: number;
  lastSignInAt: number | null;
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_IDLE_MS = 14 * 24 * 60 * 60 * 1000;
/** Reserved vault entry; names starting with "faro-" are never listed or changed from the web. */
export const GOOGLE_SECRET_NAME = 'faro-google-secret';

export function normalizeEmail(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email) ? email : undefined;
}

export class Users {
  private readonly store: Store;
  private readonly vault: Vault;

  constructor(store: Store, vault: Vault) {
    this.store = store;
    this.vault = vault;
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        email TEXT PRIMARY KEY,
        name TEXT,
        added_at INTEGER NOT NULL,
        last_sign_in_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS user_sessions (
        id_hash TEXT PRIMARY KEY,
        email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
    `);
  }

  // ---- Google sign-in settings (written from the server console only) ------

  adminEmail(): string | undefined {
    return this.store.getMeta('admin_email');
  }

  clientId(): string | undefined {
    return this.store.getMeta('google_client_id');
  }

  clientSecret(): string | undefined {
    return this.vault.reveal(GOOGLE_SECRET_NAME);
  }

  /** Google sign-in is offered only when all three are set. */
  googleReady(): boolean {
    return !!this.adminEmail() && !!this.clientId() && this.vault.has(GOOGLE_SECRET_NAME);
  }

  configureGoogle(input: { adminEmail: string; clientId: string; clientSecret: string }): void {
    const admin = normalizeEmail(input.adminEmail);
    if (!admin) throw new Error('That is not a valid email address');
    if (!/^[\w.-]{10,200}$/.test(input.clientId)) throw new Error('That does not look like a Google client ID');
    const previous = this.adminEmail();
    this.vault.set(GOOGLE_SECRET_NAME, input.clientSecret);
    this.store.setMeta('google_client_id', input.clientId);
    this.store.setMeta('admin_email', admin);
    // A replaced administrator loses access altogether, not just the role.
    if (previous && previous !== admin) this.remove(previous, true);
    this.add(admin);
  }

  disableGoogle(): void {
    this.vault.delete(GOOGLE_SECRET_NAME);
    this.store.db.exec("DELETE FROM meta WHERE key IN ('google_client_id', 'admin_email'); DELETE FROM user_sessions; DELETE FROM users;");
  }

  // ---- the list ---------------------------------------------------------------

  private roleOf(email: string): Role {
    return email === this.adminEmail() ? 'admin' : 'member';
  }

  private toUser(row: Record<string, unknown>): User {
    const email = row.email as string;
    return {
      email,
      role: this.roleOf(email),
      name: (row.name as string | null) ?? null,
      addedAt: Number(row.added_at),
      lastSignInAt: row.last_sign_in_at == null ? null : Number(row.last_sign_in_at),
    };
  }

  list(): User[] {
    const rows = this.store.db.prepare('SELECT * FROM users ORDER BY added_at, email').all() as Record<string, unknown>[];
    return rows.map((row) => this.toUser(row));
  }

  get(email: string): User | undefined {
    const row = this.store.db.prepare('SELECT * FROM users WHERE email = ?').get(email) as Record<string, unknown> | undefined;
    return row ? this.toUser(row) : undefined;
  }

  add(email: string, now = Date.now()): User {
    this.store.db.prepare('INSERT INTO users (email, added_at) VALUES (?, ?) ON CONFLICT(email) DO NOTHING').run(email, now);
    return this.get(email)!;
  }

  /** Removes the person and, through the foreign key, signs them out everywhere. */
  remove(email: string, evenAdmin = false): boolean {
    if (!evenAdmin && email === this.adminEmail()) return false;
    return this.store.db.prepare('DELETE FROM users WHERE email = ?').run(email).changes > 0;
  }

  // ---- sessions -----------------------------------------------------------------

  /** Null when the address is not on the list: knowing a Google account is not enough. */
  signIn(email: string, name: string | null, now = Date.now()): { token: string; expiresAt: number } | null {
    if (!this.get(email)) return null;
    this.store.db.prepare('UPDATE users SET name = ?, last_sign_in_at = ? WHERE email = ?').run(name, now, email);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now + SESSION_TTL_MS;
    this.store.db
      .prepare('INSERT INTO user_sessions (id_hash, email, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(token), email, now, expiresAt, now);
    return { token, expiresAt };
  }

  session(token: string, now = Date.now()): User | undefined {
    if (!token) return undefined;
    const hash = sha256(token);
    const row = this.store.db.prepare('SELECT * FROM user_sessions WHERE id_hash = ?').get(hash) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    const lastSeenAt = Number(row.last_seen_at);
    if (Number(row.expires_at) <= now || lastSeenAt + SESSION_IDLE_MS <= now) {
      this.store.db.prepare('DELETE FROM user_sessions WHERE id_hash = ?').run(hash);
      return undefined;
    }
    if (now - lastSeenAt > 60_000) this.store.db.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id_hash = ?').run(now, hash);
    return this.get(row.email as string);
  }

  endSession(token: string): void {
    this.store.db.prepare('DELETE FROM user_sessions WHERE id_hash = ?').run(sha256(token));
  }
}
