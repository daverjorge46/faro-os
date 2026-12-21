/**
 * What the animated screen already showed from a written answer (a card, a drawing, a background):
 * remembered on this device, so reopening the screen (or the conversation loading again) never
 * brings back a card that was already seen and closed.
 */
const KEY = 'faro.companion.seen';
const KEEP = 80;

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A short fingerprint of a text (the same text, the same fingerprint). */
export function fingerprint(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(36)}.${text.length}`;
}

/** True the first time this key is asked about on this device (and it is remembered); false after. */
export function firstTime(key: string, store: Store | undefined = globalThis.localStorage): boolean {
  let seen: string[] = [];
  try {
    seen = JSON.parse(store?.getItem(KEY) ?? '[]') as string[];
    if (!Array.isArray(seen)) seen = [];
  } catch {
    seen = [];
  }
  if (seen.includes(key)) return false;
  try {
    store?.setItem(KEY, JSON.stringify([...seen, key].slice(-KEEP)));
  } catch {
    /* private mode: shown, not remembered */
  }
  return true;
}
