import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Store } from './store.ts';

/**
 * The owner's important papers (ID, driving licence, insurance, receipts…), kept to be shown
 * when someone asks for them: "show me your ID".
 *
 * Each file is sealed with AES-256-GCM under a key of its own (documents.key, next to the
 * database, readable only by faro-core's account) and kept in faro-core's data folder, away
 * from the agent's account. The agent never reads them: it can only hand in a new copy (one it
 * downloaded, from the owner's email for example) through a drop folder, which Faro seals and
 * empties. A file is only opened for a device that has just confirmed the owner's passkey.
 */

export const DOC_CATEGORIES = ['id', 'driving', 'insurance', 'health', 'car', 'home', 'bills', 'other'] as const;
export type DocCategory = (typeof DOC_CATEGORIES)[number];

export interface DocEntry {
  id: string;
  title: string;
  category: DocCategory;
  mime: string;
  size: number;
  /** YYYY-MM-DD, when the document stops being valid (an ID, an insurance policy). */
  expires: string | null;
  /** Who put it here: the owner from the app, or the agent. */
  source: 'owner' | 'agent';
  addedAt: number;
  updatedAt: number;
}

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
export const MAX_DOCUMENT_BYTES = 30 * 1024 * 1024;
const MIMES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.gif': 'image/gif',
};

export function mimeFor(name: string, given?: string): string | null {
  if (given && Object.values(MIMES).includes(given)) return given;
  return MIMES[path.extname(name).toLowerCase()] ?? null;
}

export function cleanTitle(value: unknown, fallback = ''): string {
  const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  return title || fallback;
}

export function cleanCategory(value: unknown): DocCategory {
  return DOC_CATEGORIES.includes(value as DocCategory) ? (value as DocCategory) : 'other';
}

export function cleanExpires(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}

function loadKey(dataDir: string): Buffer {
  const file = path.join(dataDir, 'documents.key');
  try {
    fs.writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const key = fs.readFileSync(file);
  if (key.length !== 32) throw new Error('documents.key is damaged: expected 32 bytes');
  return key;
}

export class Documents {
  private readonly store: Store;
  private readonly key: Buffer;
  private readonly dir: string;

  constructor(store: Store, dataDir: string) {
    this.store = store;
    this.key = loadKey(dataDir);
    this.dir = path.join(dataDir, 'documents');
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        expires TEXT,
        source TEXT NOT NULL,
        added_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  list(): DocEntry[] {
    const rows = this.store.db.prepare('SELECT * FROM documents ORDER BY category, title').all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      title: String(row.title),
      category: cleanCategory(row.category),
      mime: String(row.mime),
      size: Number(row.size),
      expires: (row.expires as string | null) ?? null,
      source: row.source === 'agent' ? 'agent' : 'owner',
      addedAt: Number(row.added_at),
      updatedAt: Number(row.updated_at),
    }));
  }

  get(id: string): DocEntry | undefined {
    return this.list().find((d) => d.id === id);
  }

  add(data: Buffer, meta: { title: string; category: DocCategory; mime: string; expires: string | null; source: 'owner' | 'agent' }, now = Date.now()): DocEntry {
    if (data.length === 0) throw new Error('empty document');
    if (data.length > MAX_DOCUMENT_BYTES) throw new Error('document too large');
    const id = randomBytes(9).toString('base64url');
    this.seal(id, data);
    this.store.db
      .prepare('INSERT INTO documents (id, title, category, mime, size, expires, source, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, meta.title, meta.category, meta.mime, data.length, meta.expires, meta.source, now, now);
    return this.get(id)!;
  }

  /** A newer copy of the same document (renewed insurance): same card, new file. */
  replace(id: string, data: Buffer, mime: string, now = Date.now()): DocEntry | undefined {
    if (!this.get(id)) return undefined;
    this.seal(id, data);
    this.store.db.prepare('UPDATE documents SET mime = ?, size = ?, updated_at = ? WHERE id = ?').run(mime, data.length, now, id);
    return this.get(id);
  }

  update(id: string, meta: { title?: string; category?: DocCategory; expires?: string | null }, now = Date.now()): DocEntry | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    this.store.db
      .prepare('UPDATE documents SET title = ?, category = ?, expires = ?, updated_at = ? WHERE id = ?')
      .run(meta.title ?? current.title, meta.category ?? current.category, meta.expires === undefined ? current.expires : meta.expires, now, id);
    return this.get(id);
  }

  read(id: string): Buffer | undefined {
    if (!this.get(id)) return undefined;
    const sealed = fs.readFileSync(path.join(this.dir, `${id}.sealed`));
    const decipher = createDecipheriv('aes-256-gcm', this.key, sealed.subarray(0, NONCE_BYTES));
    decipher.setAAD(Buffer.from(id, 'utf8'));
    decipher.setAuthTag(sealed.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(NONCE_BYTES + TAG_BYTES)), decipher.final()]);
  }

  remove(id: string): boolean {
    const gone = this.store.db.prepare('DELETE FROM documents WHERE id = ?').run(id).changes > 0;
    fs.rmSync(path.join(this.dir, `${id}.sealed`), { force: true });
    return gone;
  }

  private seal(id: string, data: Buffer): void {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    // The id is authenticated, so a sealed file cannot be swapped under another card.
    cipher.setAAD(Buffer.from(id, 'utf8'));
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    const file = path.join(this.dir, `${id}.sealed`);
    fs.writeFileSync(`${file}.tmp`, Buffer.concat([nonce, cipher.getAuthTag(), body]), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }

  /**
   * Copies the agent handed in: a file plus "<file>.json" ({ "title", "category", "expires",
   * "replaces"? }) in the drop folder. Each is sealed and both are removed; anything unreadable
   * or not a PDF or picture is removed too, so nothing lingers there.
   */
  importDrop(dropDir: string, log: (line: string) => void = () => undefined): number {
    if (!dropDir || !fs.existsSync(dropDir)) return 0;
    let imported = 0;
    for (const name of fs.readdirSync(dropDir)) {
      if (name.endsWith('.json') || name.startsWith('.')) continue;
      const file = path.join(dropDir, name);
      const sidecar = `${file}.json`;
      try {
        const stat = fs.statSync(file);
        // Still being written: try again on the next round.
        if (!stat.isFile() || Date.now() - stat.mtimeMs < 5000) continue;
        const mime = mimeFor(name);
        if (!mime || stat.size === 0 || stat.size > MAX_DOCUMENT_BYTES) throw new Error('not a PDF or picture, or too large');
        let meta: Record<string, unknown> = {};
        try {
          meta = JSON.parse(fs.readFileSync(sidecar, 'utf8')) as Record<string, unknown>;
        } catch {
          // No details: the card takes the file's name.
        }
        const data = fs.readFileSync(file);
        const replaces = typeof meta.replaces === 'string' ? meta.replaces : '';
        if (replaces && this.replace(replaces, data, mime)) {
          if (meta.expires !== undefined) this.update(replaces, { expires: cleanExpires(meta.expires) });
        } else {
          this.add(data, {
            title: cleanTitle(meta.title, path.basename(name, path.extname(name)).slice(0, 80)),
            category: cleanCategory(meta.category),
            mime,
            expires: cleanExpires(meta.expires),
            source: 'agent',
          });
        }
        imported++;
        log(`documents: sealed a copy the agent handed in (${name})`);
      } catch (error) {
        log(`documents: dropped ${name}: ${error instanceof Error ? error.message : 'error'}`);
      }
      fs.rmSync(file, { force: true });
      fs.rmSync(sidecar, { force: true });
    }
    // Details left without their file.
    for (const name of fs.readdirSync(dropDir)) {
      if (name.endsWith('.json') && !fs.existsSync(path.join(dropDir, name.slice(0, -5)))) {
        const stat = fs.statSync(path.join(dropDir, name));
        if (Date.now() - stat.mtimeMs > 60_000) fs.rmSync(path.join(dropDir, name), { force: true });
      }
    }
    return imported;
  }
}
