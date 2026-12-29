import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The copy in the owner's Google Drive. Every night (and on request) the whole Faro is packed by
 * faro-backup-pack (root: the agent's files are the agent's) into one file sealed with the
 * owner's backup key, plus a readable folder. Faro-core sends both to a folder in their Drive:
 *
 *   Faro – <agent>/Copias cifradas   the sealed copies: 7 daily + 1 a week for 4 weeks
 *   Faro – <agent>/Legible           conversations, plans and the agent's files, kept in step
 *
 * Only Google's drive.file permission is used: Faro sees the files it made, nothing else of
 * their Drive. The key is shown to the owner once as a recovery code (base32, groups of four):
 * with it, faro-seal.mjs opens a copy on any computer, even with this Faro gone.
 */

export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const CHUNK = 8 * 1024 * 1024; // a multiple of 256 KB, as Drive's resumable uploads ask
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface DriveBackupMeta {
  enabled: boolean;
  lastAt: number;
  lastOk: boolean;
  lastError: string;
  /** When the last request was left for the packer (a run in progress). */
  requestedAt: number;
  folders: { root?: string; sealed?: string; readable?: string };
  /** The readable folder as last sent: path → Drive id and MD5, so unchanged files are not sent again. */
  index: Record<string, { id: string; md5: string }>;
  dirs: Record<string, string>;
}

export const emptyMeta = (): DriveBackupMeta => ({ enabled: false, lastAt: 0, lastOk: false, lastError: '', requestedAt: 0, folders: {}, index: {}, dirs: {} });

/** 32 bytes as the recovery code the owner keeps (same encoding as faro-seal.mjs). */
export function recoveryCode(key: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of key) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join('-');
}

/** Which sealed copies stay: the 7 newest days, then the newest of each of the 4 weeks before. */
export function copiesToDelete(names: Array<{ id: string; name: string }>, now = Date.now()): string[] {
  const dated = names
    .map((f) => ({ ...f, day: /faro-copia-(\d{4}-\d{2}-\d{2})/.exec(f.name)?.[1] ?? '' }))
    .filter((f) => f.day)
    .sort((a, b) => b.name.localeCompare(a.name));
  const keep = new Set<string>();
  const days = new Set<string>();
  for (const f of dated) {
    if (days.size < 7 && !days.has(f.day)) {
      days.add(f.day);
      keep.add(f.id);
    }
  }
  const weeks = new Set<number>();
  for (const f of dated) {
    const age = Math.floor((now - Date.parse(`${f.day}T00:00:00Z`)) / (7 * 86_400_000));
    if (age < 1 || age > 4 || weeks.has(age)) continue;
    weeks.add(age);
    keep.add(f.id);
  }
  return dated.filter((f) => !keep.has(f.id)).map((f) => f.id);
}

/** What the readable folder needs in Drive: files to send (new or changed) and files to remove. */
export function mirrorPlan(local: Record<string, string>, index: DriveBackupMeta['index']): { send: string[]; remove: string[] } {
  const send = Object.keys(local).filter((p) => index[p]?.md5 !== local[p]);
  const remove = Object.keys(index).filter((p) => !(p in local));
  return { send: send.sort(), remove: remove.sort() };
}

/** Every file under a folder, as relative path → MD5. */
export function filesWithMd5(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) out[path.relative(root, full).split(path.sep).join('/')] = createHash('md5').update(fs.readFileSync(full)).digest('hex');
    }
  };
  if (fs.existsSync(root)) walk(root);
  return out;
}

export interface DriveBackupOptions {
  dataDir: string;
  /** The file faro-backup-pack watches (beside the update flag); null = this install cannot pack. */
  requestFile: string | null;
  /** A current Google access token (null when Google is not connected). */
  token: () => string | null;
  getMeta: () => string | undefined;
  setMeta: (value: string) => void;
  agentName: () => string;
  lang: () => 'es' | 'en';
  fetch?: typeof fetch;
  log?: (line: string) => void;
  now?: () => number;
}

export class DriveBackup {
  private readonly out: string;
  private unreadable = false;
  private readonly keyFile: string;
  private sending = false;
  private readonly o: DriveBackupOptions;

  constructor(options: DriveBackupOptions) {
    this.o = options;
    this.out = path.join(options.dataDir, 'backup-out');
    this.keyFile = path.join(options.dataDir, 'drive-backup.key');
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  meta(): DriveBackupMeta {
    try {
      return { ...emptyMeta(), ...(JSON.parse(this.o.getMeta() ?? 'null') as Partial<DriveBackupMeta>) };
    } catch {
      return emptyMeta();
    }
  }

  private save(change: Partial<DriveBackupMeta>): DriveBackupMeta {
    const next = { ...this.meta(), ...change };
    this.o.setMeta(JSON.stringify(next));
    return next;
  }

  hasKey(): boolean {
    return fs.existsSync(this.keyFile);
  }

  /** What Settings shows (no secret). */
  status() {
    const m = this.meta();
    const running = this.sending || (m.requestedAt > 0 && this.now() - m.requestedAt < 3 * 3_600_000);
    return {
      possible: Boolean(this.o.requestFile),
      enabled: m.enabled,
      hasKey: this.hasKey(),
      running,
      lastAt: m.lastAt,
      lastOk: m.lastOk,
      lastError: m.lastError,
      folderUrl: m.folders.root ? `https://drive.google.com/drive/folders/${m.folders.root}` : '',
    };
  }

  /** Turns the copy on. A new key (shown once, as the recovery code) only when there is none. */
  enable(): { code: string | null } {
    let code: string | null = null;
    if (!this.hasKey()) code = this.newKey();
    this.save({ enabled: true });
    return { code };
  }

  disable(): void {
    this.save({ enabled: false, requestedAt: 0 });
  }

  /** A new key: copies from now on open only with the new code (older ones keep the old code). */
  newKey(): string {
    const key = randomBytes(32);
    fs.mkdirSync(this.o.dataDir, { recursive: true });
    fs.writeFileSync(this.keyFile, `${key.toString('hex')}\n`, { mode: 0o600 });
    return recoveryCode(key);
  }

  /** Leaves a request for the packer (it answers within seconds, then packs for a few minutes). */
  request(): void {
    if (!this.o.requestFile) throw new Error('This installation cannot make the copy');
    if (!this.hasKey()) throw new Error('Turn the copy on first');
    fs.writeFileSync(this.o.requestFile, JSON.stringify({ at: this.now(), lang: this.o.lang(), agent: this.o.agentName() }), { mode: 0o600 });
    this.save({ requestedAt: this.now() });
  }

  /** Hourly: the nightly copy, between 2 and 5 at night, once a day. */
  tick(): void {
    const m = this.meta();
    if (!m.enabled || !this.o.requestFile || !this.hasKey() || !this.o.token()) return;
    const hour = new Date(this.now()).getHours();
    const busy = m.requestedAt > 0 && this.now() - m.requestedAt < 3 * 3_600_000;
    if (!busy && hour >= 2 && hour < 5 && this.now() - m.lastAt > 20 * 3_600_000) this.request();
  }

  /** Every few seconds: a packed copy waiting is sent to Drive. */
  async poll(): Promise<void> {
    if (this.sending || !fs.existsSync(this.out)) return;
    const pack = this.packStatus();
    // A folder it cannot read (left with the wrong owner) must never stop Faro: it was an error
    // thrown every 20 s that restarted faro-core, cutting calls. Said once in the log; the next
    // copy packed fixes the folder's owner.
    let ready: string[];
    try {
      ready = fs.readdirSync(this.out).filter((d) => d.startsWith('ready-')).sort();
      this.unreadable = false;
    } catch (error) {
      if (!this.unreadable) this.o.log?.(`[faro-core] Drive copy: cannot read ${this.out} (${(error as NodeJS.ErrnoException).code ?? 'error'})`);
      this.unreadable = true;
      return;
    }
    if (!ready.length) {
      if (pack && !pack.ok && pack.at > this.meta().requestedAt - 60_000 && this.meta().requestedAt) {
        this.save({ requestedAt: 0, lastAt: this.now(), lastOk: false, lastError: pack.error || 'packing failed' });
      }
      return;
    }
    this.sending = true;
    try {
      // Only the newest is sent; older ones (a night missed) are dropped.
      for (const old of ready.slice(0, -1)) fs.rmSync(path.join(this.out, old), { recursive: true, force: true });
      const dir = path.join(this.out, ready.at(-1)!);
      await this.send(dir);
      fs.rmSync(dir, { recursive: true, force: true });
      this.save({ requestedAt: 0, lastAt: this.now(), lastOk: true, lastError: '' });
      this.o.log?.('[faro-core] Drive copy sent');
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 300) : 'sending failed';
      this.save({ requestedAt: 0, lastAt: this.now(), lastOk: false, lastError: message });
      this.o.log?.(`[faro-core] Drive copy failed: ${message}`);
    } finally {
      this.sending = false;
    }
  }

  private packStatus(): { ok: boolean; at: number; error: string } | null {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.out, 'pack-status.json'), 'utf8')) as { ok: boolean; at: number; error: string };
    } catch {
      return null;
    }
  }

  // ---- Drive ------------------------------------------------------------------

  private async api<T>(url: string, init: RequestInit = {}): Promise<T> {
    const token = this.o.token();
    if (!token) throw new Error('Google is not connected');
    const res = await (this.o.fetch ?? fetch)(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers as Record<string, string> | undefined) } });
    if (res.status === 204) return undefined as T;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status === 401 || res.status === 403) throw new Error(`Google refused (${res.status}): reconnect Google and allow copies in Drive`);
      throw new Error(`Google Drive ${res.status}: ${text.slice(0, 160)}`);
    }
    return (await res.json()) as T;
  }

  private async folderExists(id: string | undefined): Promise<boolean> {
    if (!id) return false;
    try {
      const f = await this.api<{ trashed?: boolean }>(`${DRIVE_API}/files/${id}?fields=id,trashed`);
      return !f.trashed;
    } catch {
      return false;
    }
  }

  private async folder(name: string, parent?: string): Promise<string> {
    const f = await this.api<{ id: string }>(`${DRIVE_API}/files?fields=id`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
    });
    return f.id;
  }

  /** The three folders, made again if the owner deleted them. */
  async folders(): Promise<Required<DriveBackupMeta['folders']>> {
    let { folders } = this.meta();
    const words = this.o.lang() === 'en' ? { sealed: 'Encrypted copies', readable: 'Readable' } : { sealed: 'Copias cifradas', readable: 'Legible' };
    if (!(await this.folderExists(folders.root))) {
      folders = { root: await this.folder(`Faro – ${this.o.agentName()}`) };
      this.save({ folders, index: {}, dirs: {} });
    }
    if (!(await this.folderExists(folders.sealed))) folders = { ...folders, sealed: await this.folder(words.sealed, folders.root) };
    if (!(await this.folderExists(folders.readable))) {
      folders = { ...folders, readable: await this.folder(words.readable, folders.root) };
      this.save({ index: {}, dirs: {} });
    }
    this.save({ folders });
    return folders as Required<DriveBackupMeta['folders']>;
  }

  /** A file to Drive in 8 MB pieces (resumable), new or replacing an existing one. */
  async upload(file: string, name: string, parent: string, replace?: string): Promise<string> {
    const size = fs.statSync(file).size;
    const token = this.o.token();
    if (!token) throw new Error('Google is not connected');
    const f = this.o.fetch ?? fetch;
    const start = await f(`${DRIVE_UPLOAD}/files${replace ? `/${replace}` : ''}?uploadType=resumable&fields=id`, {
      method: replace ? 'PATCH' : 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(size) },
      body: JSON.stringify(replace ? {} : { name, parents: [parent] }),
    });
    const session = start.headers.get('location');
    if (!start.ok || !session) {
      if (start.status === 404 && replace) return this.upload(file, name, parent);
      throw new Error(`Google Drive refused the upload (${start.status})`);
    }
    const fd = fs.openSync(file, 'r');
    try {
      let sent = 0;
      do {
        const length = Math.min(CHUNK, size - sent);
        const buffer = Buffer.alloc(length);
        fs.readSync(fd, buffer, 0, length, sent);
        const res = await f(session, {
          method: 'PUT',
          headers: { 'content-length': String(length), ...(size ? { 'content-range': `bytes ${sent}-${sent + length - 1}/${size}` } : {}) },
          body: buffer,
        });
        sent += length;
        if (res.status === 200 || res.status === 201) return ((await res.json()) as { id: string }).id;
        if (res.status !== 308) throw new Error(`Google Drive stopped the upload (${res.status})`);
      } while (sent < size);
      throw new Error('Google Drive did not finish the upload');
    } finally {
      fs.closeSync(fd);
    }
  }

  private async list(parent: string): Promise<Array<{ id: string; name: string }>> {
    const q = encodeURIComponent(`'${parent}' in parents and trashed = false`);
    const r = await this.api<{ files: Array<{ id: string; name: string }> }>(`${DRIVE_API}/files?q=${q}&fields=files(id,name)&pageSize=1000`);
    return r.files ?? [];
  }

  private async remove(id: string): Promise<void> {
    await this.api<void>(`${DRIVE_API}/files/${id}`, { method: 'DELETE' }).catch(() => undefined);
  }

  /** A folder path under Legible, made as needed. */
  private async dirFor(rel: string, root: string): Promise<string> {
    if (!rel || rel === '.') return root;
    const dirs = this.meta().dirs;
    if (dirs[rel]) return dirs[rel];
    const parent = await this.dirFor(path.posix.dirname(rel), root);
    const id = await this.folder(path.posix.basename(rel), parent);
    this.save({ dirs: { ...this.meta().dirs, [rel]: id } });
    return id;
  }

  /** One packed copy to Drive: the sealed file, the old ones trimmed, the readable folder in step. */
  async send(dir: string): Promise<void> {
    const folders = await this.folders();
    const sealed = fs.readdirSync(dir).find((f) => f.endsWith('.faro'));
    if (!sealed) throw new Error('The packed copy is missing');
    await this.upload(path.join(dir, sealed), sealed, folders.sealed);
    for (const id of copiesToDelete(await this.list(folders.sealed), this.now())) await this.remove(id);

    const readable = path.join(dir, 'legible');
    const local = filesWithMd5(readable);
    const plan = mirrorPlan(local, this.meta().index);
    for (const rel of plan.send) {
      const parent = await this.dirFor(path.posix.dirname(rel), folders.readable);
      const known = this.meta().index[rel];
      const id = await this.upload(path.join(readable, rel), path.posix.basename(rel), parent, known?.id);
      this.save({ index: { ...this.meta().index, [rel]: { id, md5: local[rel]! } } });
    }
    for (const rel of plan.remove) {
      await this.remove(this.meta().index[rel]!.id);
      const index = { ...this.meta().index };
      delete index[rel];
      this.save({ index });
    }
  }
}
