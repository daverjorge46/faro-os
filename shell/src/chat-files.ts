import { withoutEngineLinks } from './engine-links.ts';
/**
 * Files the agent made and names in an answer, so the chat can show them
 * instead of only naming them. Two ways to name one: a line `MEDIA: path`
 * (the engine's own convention for something to deliver), or a path in
 * backticks that ends like a picture, sound, film or document.
 */

export type FileKind = 'image' | 'audio' | 'video' | 'document';

const KINDS: Record<string, FileKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', opus: 'audio',
  mp4: 'video', webm: 'video', mov: 'video',
  pdf: 'document', docx: 'document', xlsx: 'document', pptx: 'document', csv: 'document', zip: 'document', glb: 'document', gltf: 'document',
};
/** Shown only when the agent asks for it with MEDIA:, since answers mention such files all the time. */
const ON_REQUEST = new Set(['md', 'txt', 'html', 'json']);

const MEDIA_LINE = /^[ \t]*MEDIA:[ \t]*(.+?)[ \t]*$/gm;
const TICKED = /`([^`\n]{1,300})`/g;

function extension(path: string): string {
  return /\.([a-z0-9]{2,5})$/i.exec(path)?.[1]?.toLowerCase() ?? '';
}

export function kindOf(path: string): FileKind {
  return KINDS[extension(path)] ?? 'document';
}

export function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function clean(path: string): string {
  return path.trim().replace(/^[`'"<]+|[`'">.,;]+$/g, '');
}

function isLocalPath(path: string): boolean {
  // Not a link, not something the owner attached, and nothing that climbs out of where it says it is.
  return !!path && !/^[a-z][a-z0-9+.-]*:/i.test(path) && !path.startsWith('/var/lib/faro-inbox/') && !path.split('/').includes('..') && !/\s{2,}/.test(path);
}

export function splitMedia(raw: string): { text: string; files: string[] } {
  // [[show …]], [[card …]] and [[screen …]] marks are for the Companion's screen, never shown as text.
  const text = withoutEngineLinks(raw).replace(/\[\[\s*show\s+[^\]]{1,60}\]\]/giu, '').replace(/\[\[\s*card\s+\{[\s\S]{0,3000}?\}\s*\]\]/giu, '').replace(/\[\[\s*screen\s+[^\]]{1,80}\]\]/giu, '');
  const files: string[] = [];
  const add = (raw: string, onRequest: boolean) => {
    const path = clean(raw);
    const ext = extension(path);
    if (!isLocalPath(path) || !(ext in KINDS || (onRequest && ON_REQUEST.has(ext)))) return false;
    if (!files.includes(path)) files.push(path);
    return true;
  };
  const body = text.replace(MEDIA_LINE, (line, path: string) => (add(path, true) ? '' : line));
  for (const match of body.matchAll(TICKED)) add(match[1]!, false);
  return { text: body.replace(/\n{3,}/g, '\n\n').trim(), files };
}

/** Picture, sound or film, by its name; null for anything else. */
export function mediaKind(path: string): Exclude<FileKind, 'document'> | null {
  const kind = KINDS[extension(path)];
  return kind && kind !== 'document' ? kind : null;
}

const TEXT = new Set(['md', 'txt', 'json', 'csv', 'log', 'yaml', 'yml', 'toml', 'conf', 'sh', 'py', 'js', 'ts', 'html', 'css', 'xml']);
/** Readable as it is, with no program of its own. */
export function isText(path: string): boolean {
  return TEXT.has(extension(path));
}
