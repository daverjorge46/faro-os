/**
 * Animated pictures for the animated screen: Google's Noto Animated Emoji (CC BY 4.0, see
 * THIRD-PARTY-NOTICES.md), fetched by this server the first time one is shown and kept on disk,
 * so the phone never asks Google itself and each picture is downloaded once. Not every emoji has
 * an animated version: those answer "none" and the screen moves the still one.
 */
import fs from 'node:fs';
import path from 'node:path';

const SOURCE = 'https://fonts.gstatic.com/s/e/notoemoji/latest';
const NONE_FOR_MS = 7 * 24 * 3600_000;
const MAX_BYTES = 3_000_000;

/** The names Noto may use for an emoji: without the variation selector first, then as written. */
export function animatedCodes(emoji: string): string[] {
  const points = [...emoji].map((c) => c.codePointAt(0)!.toString(16));
  if (!points.length || points.length > 10) return [];
  const plain = points.filter((p) => p !== 'fe0f').join('_');
  const full = points.join('_');
  return [...new Set([plain, full])].filter((c) => /^[0-9a-f_]{2,80}$/.test(c));
}

/** A code from the address (only hex and underscores). */
export function cleanCode(raw: string): string | null {
  return /^[0-9a-f]{2,6}(?:_[0-9a-f]{2,6}){0,9}$/.test(raw) ? raw : null;
}

export async function animatedEmoji(code: string, dir: string, doFetch: typeof fetch = fetch): Promise<Buffer | null> {
  fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  const file = path.join(dir, `${code}.webp`);
  const none = path.join(dir, `${code}.none`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  try {
    if (Date.now() - fs.statSync(none).mtimeMs < NONE_FOR_MS) return null;
  } catch {
    // never asked, or asked long ago
  }
  // The emoji as written, then without its variation selector (Noto names differ).
  for (const name of [code, code.replace(/_fe0f/g, '')].filter((v, i, a) => a.indexOf(v) === i)) {
    try {
      const res = await doFetch(`${SOURCE}/${name}/512.webp`, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) continue;
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length < 64 || body.length > MAX_BYTES || body.subarray(8, 12).toString('ascii') !== 'WEBP') continue;
      fs.writeFileSync(`${file}.tmp`, body);
      fs.renameSync(`${file}.tmp`, file);
      return body;
    } catch {
      // offline or slow: the still picture moves instead, and it is tried again next time
      return null;
    }
  }
  fs.writeFileSync(none, '');
  return null;
}
