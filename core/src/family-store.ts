import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The family the animated screen recognises, kept on this Faro too (sealed), so a reinstalled app,
 * a phone whose data was cleared or a new phone gets them back. Before, they lived only in the
 * phone's app and were lost with it.
 *
 * What is kept is what the phone keeps: each person's name, whether a child, a note, and a few face
 * fingerprints (lists of numbers, never photos), plus the owner's consent. Sealed with AES-256-GCM
 * under its own key file next to the database (readable only by faro-core's account), in the data
 * folder: it survives updates and recreated containers, and goes into the encrypted copies.
 */

export interface FamilyPerson {
  id: string;
  name: string;
  minor: boolean;
  note: string;
  prints: number[][];
}

export interface FamilyCopy {
  faces: FamilyPerson[];
  consent: boolean;
  updatedAt: number;
}

const MAX_PEOPLE = 30;
const MAX_PRINTS = 12;
const MAX_PRINT_LENGTH = 4096;
export const MAX_FAMILY_BYTES = 4 * 1024 * 1024;

/** Only well-formed people: anything else (a wrong shape, huge lists, numbers that are not numbers) is refused whole. */
export function cleanFamily(raw: unknown): { faces: FamilyPerson[]; consent: boolean } | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as { faces?: unknown; consent?: unknown };
  if (!Array.isArray(body.faces) || body.faces.length > MAX_PEOPLE) return null;
  const faces: FamilyPerson[] = [];
  for (const item of body.faces) {
    if (!item || typeof item !== 'object') return null;
    const p = item as Record<string, unknown>;
    if (typeof p.id !== 'string' || !/^[\w-]{1,64}$/.test(p.id)) return null;
    if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 60) return null;
    if (!Array.isArray(p.prints) || p.prints.length === 0 || p.prints.length > MAX_PRINTS) return null;
    const prints: number[][] = [];
    for (const print of p.prints) {
      if (!Array.isArray(print) || print.length === 0 || print.length > MAX_PRINT_LENGTH || !print.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
      prints.push(print as number[]);
    }
    faces.push({ id: p.id, name: p.name.trim(), minor: p.minor === true, note: typeof p.note === 'string' ? p.note.slice(0, 500) : '', prints });
  }
  return { faces, consent: body.consent === true };
}

export class FamilyStore {
  private readonly file: string;
  private readonly key: Buffer;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'family-faces.sealed');
    const keyFile = path.join(dataDir, 'family.key');
    try {
      // "wx": two processes cannot each mint a key.
      fs.writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    this.key = fs.readFileSync(keyFile);
    if (this.key.length !== 32) throw new Error('family.key is damaged: expected 32 bytes');
  }

  /** The copy kept here, or null when there is none (or it cannot be opened). */
  read(): FamilyCopy | null {
    let sealed: Buffer;
    try {
      sealed = fs.readFileSync(this.file);
    } catch {
      return null;
    }
    try {
      const nonce = sealed.subarray(0, 12);
      const tag = sealed.subarray(sealed.length - 16);
      const decipher = createDecipheriv('aes-256-gcm', this.key, nonce);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(sealed.subarray(12, sealed.length - 16)), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(plain) as FamilyCopy;
      const clean = cleanFamily(parsed);
      return clean ? { ...clean, updatedAt: Number(parsed.updatedAt) || 0 } : null;
    } catch {
      return null;
    }
  }

  /** Replaces the copy (an empty list too: someone removed everyone, which must not come back). */
  write(faces: FamilyPerson[], consent: boolean, now = Date.now()): FamilyCopy {
    const copy: FamilyCopy = { faces, consent, updatedAt: now };
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    const body = Buffer.concat([cipher.update(JSON.stringify(copy), 'utf8'), cipher.final()]);
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, Buffer.concat([nonce, body, cipher.getAuthTag()]), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    return copy;
  }
}
