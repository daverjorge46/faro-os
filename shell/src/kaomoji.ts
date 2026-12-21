import { KAOMOJI } from '../../core/src/kaomoji.ts';

export * from '../../core/src/kaomoji.ts';

/** The owner's kaomoji on this device: favourites, their own (pasted from the keyboard), and whether they pop up now and then. */
export interface KaomojiPrefs {
  fav: string[];
  own: Array<{ id: string; k: string }>;
  pop: boolean;
}

const KEY = 'faro.kaomoji';

export function kaomojiPrefs(): KaomojiPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<KaomojiPrefs>;
    return {
      fav: Array.isArray(saved.fav) ? saved.fav.filter((f) => typeof f === 'string').slice(0, 200) : [],
      own: Array.isArray(saved.own) ? saved.own.filter((o) => o && KAOMOJI[o.id] && typeof o.k === 'string').slice(0, 100) : [],
      pop: saved.pop !== false,
    };
  } catch {
    return { fav: [], own: [], pop: true };
  }
}

export function saveKaomojiPrefs(next: KaomojiPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage off: kept for this visit only */
  }
}

/** All the ways to draw one (its own and the owner's). */
export const kaomojiOf = (id: string, prefs = kaomojiPrefs()): string[] => [...(KAOMOJI[id]?.k ?? []), ...prefs.own.filter((o) => o.id === id).map((o) => o.k)];

let lastDrawn = '';
/** One to show now: the owner's favourites (and their own) first, not the one shown just before. */
export function pickKaomoji(id: string): string {
  const prefs = kaomojiPrefs();
  const all = kaomojiOf(id, prefs);
  if (!all.length) return '';
  const liked = all.filter((k) => prefs.fav.includes(k) || prefs.own.some((o) => o.k === k));
  const pool = (liked.length ? liked : all).filter((k) => k !== lastDrawn);
  const from = pool.length ? pool : all;
  lastDrawn = from[Math.floor(Math.random() * from.length)]!;
  return lastDrawn;
}
