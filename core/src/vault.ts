import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Store } from './store.ts';

/**
 * The owner's API keys, encrypted at rest.
 *
 * Each key is sealed with AES-256-GCM under a master key that lives in its own
 * file next to the database, readable only by faro-core's account. That keeps
 * keys out of database copies and backups of the table, and away from the
 * agent's account; it does not protect against root on this machine.
 *
 * A key never leaves this process once stored: the API only ever returns the
 * last four characters, and faro-core makes the provider calls itself.
 */

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MIN_SECRET = 8;
const MAX_SECRET = 512;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface VaultEntry {
  name: string;
  /** Last four characters, so the owner can tell keys apart. */
  hint: string;
  updatedAt: number;
}

export function isValidVaultName(name: unknown): name is string {
  return typeof name === 'string' && NAME_PATTERN.test(name);
}

export function isValidSecret(secret: unknown): secret is string {
  // Printable, no whitespace: a pasted key with a stray newline would fail at the provider.
  return typeof secret === 'string' && secret.length >= MIN_SECRET && secret.length <= MAX_SECRET && /^[\x21-\x7e]+$/.test(secret);
}

function loadMasterKey(dataDir: string): Buffer {
  const file = path.join(dataDir, 'vault.key');
  try {
    // "wx" fails if the file exists, so two processes cannot each mint a key.
    fs.writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const key = fs.readFileSync(file);
  if (key.length !== 32) throw new Error('vault.key is damaged: expected 32 bytes');
  return key;
}

export class Vault {
  private readonly store: Store;
  private readonly key: Buffer;

  constructor(store: Store, dataDir: string) {
    this.store = store;
    this.key = loadMasterKey(dataDir);
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS vault (
        name TEXT PRIMARY KEY,
        sealed BLOB NOT NULL,
        hint TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  list(): VaultEntry[] {
    const rows = this.store.db.prepare('SELECT name, hint, updated_at FROM vault ORDER BY name').all() as Array<{
      name: string;
      hint: string;
      updated_at: number;
    }>;
    return rows.map((row) => ({ name: row.name, hint: row.hint, updatedAt: Number(row.updated_at) }));
  }

  has(name: string): boolean {
    return !!this.store.db.prepare('SELECT 1 FROM vault WHERE name = ?').get(name);
  }

  set(name: string, secret: string, now = Date.now()): VaultEntry {
    if (!isValidVaultName(name)) throw new Error('invalid vault name');
    if (!isValidSecret(secret)) throw new Error('invalid secret');
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    // The name is authenticated, so a sealed key cannot be moved under another name.
    cipher.setAAD(Buffer.from(name, 'utf8'));
    const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    const sealed = Buffer.concat([nonce, cipher.getAuthTag(), body]);
    const hint = secret.slice(-4);
    this.store.db
      .prepare(
        'INSERT INTO vault (name, sealed, hint, updated_at) VALUES (?, ?, ?, ?) ' +
          'ON CONFLICT(name) DO UPDATE SET sealed = excluded.sealed, hint = excluded.hint, updated_at = excluded.updated_at',
      )
      .run(name, sealed, hint, now);
    return { name, hint, updatedAt: now };
  }

  /** For faro-core's own provider calls only; never send the result to a browser. */
  reveal(name: string): string | undefined {
    const row = this.store.db.prepare('SELECT sealed FROM vault WHERE name = ?').get(name) as { sealed: Uint8Array } | undefined;
    if (!row) return undefined;
    const sealed = Buffer.from(row.sealed);
    const decipher = createDecipheriv('aes-256-gcm', this.key, sealed.subarray(0, NONCE_BYTES));
    decipher.setAAD(Buffer.from(name, 'utf8'));
    decipher.setAuthTag(sealed.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(NONCE_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
  }

  delete(name: string): boolean {
    return this.store.db.prepare('DELETE FROM vault WHERE name = ?').run(name).changes > 0;
  }
}
