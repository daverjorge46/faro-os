import { KAOMOJI } from '../../core/src/kaomoji.ts';

export * from '../../core/src/kaomoji.ts';

let lastDrawn = '';
/** One to show now, not the one shown just before. */
export function pickKaomoji(id: string): string {
  const all = KAOMOJI[id]?.k ?? [];
  if (!all.length) return '';
  const pool = all.filter((k) => k !== lastDrawn);
  const from = pool.length ? pool : all;
  lastDrawn = from[Math.floor(Math.random() * from.length)]!;
  return lastDrawn;
}
