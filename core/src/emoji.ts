/**
 * Every emoji of the phone (about 1,900, no skin tones) found by name in Spanish or English: what the
 * animated screen can draw beyond its own pictures (a comb, scissors, another dog). Built from
 * emojibase-data (MIT) by scripts/build-emoji-words.mjs. Shared by the server (the voice's show
 * tool, stories) and the screen (games, written marks).
 */
import data from './emoji-words.json' with { type: 'json' };

const WORDS = (data as { words: Record<string, string> }).words;
const LABELS = (data as { labels: Record<string, string> }).labels;
const plain = (w: string) => w.normalize('NFD').replace(/\p{M}/gu, '');
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas', 'otro', 'otra', 'otros', 'otras', 'diferente', 'distinto', 'distinta', 'nuevo', 'nueva', 'another', 'different', 'new', 'the', 'a', 'an', 'con', 'with', 'muy', 'grande', 'pequeño', 'big', 'small']);

/** Emoji a name means, best first ("perro" → 🐕 🦮 🐕‍🦺 🐶 🐩); [] when none. */
export function emojiFor(name: string): string[] {
  const asked = name.toLowerCase().trim().replace(/\s+/g, ' ');
  if (!asked) return [];
  const exact = WORDS[asked] ?? WORDS[plain(asked)];
  if (exact) return exact.split(' ');
  // Word by word: the first word that names something ("un peine azul" → peine).
  for (const word of asked.split(/[^\p{L}\p{N}]+/u)) {
    if (word.length < 3 || STOP.has(word)) continue;
    const found = WORDS[word] ?? WORDS[plain(word)] ?? WORDS[word.replace(/(es|s)$/, '')] ?? WORDS[plain(word).replace(/(es|s)$/, '')];
    if (found) return found.split(' ');
  }
  return [];
}

/** One emoji for a name, avoiding the ones just shown ("otro perro" gets a different dog). */
export function pickEmoji(name: string, avoid: readonly string[] = []): string | null {
  // Short ones only: Faro Phone passes at most 12 characters (long ones are people with skin tones).
  const all = emojiFor(name).filter((e) => e.length <= 12);
  return all.find((e) => !avoid.includes(e)) ?? all[0] ?? null;
}

/** The emoji's name in Spanish ("peineta"). */
export const emojiLabel = (emoji: string): string => LABELS[emoji] ?? '';

/** Names that are things in themselves (the emoji's own name, or its first word): drawn in stories. */
const NOUNS = new Set(Object.values(LABELS).flatMap((label) => [label, label.split(/[^\p{L}]+/u)[0] ?? '']).filter((w) => w.length >= 4).flatMap((w) => [w, plain(w)]));

/** A word of a story that names something the screen can draw as an emoji (castillo, corona…). */
export function storyEmoji(word: string): string | null {
  const w = word.toLowerCase();
  const single = w.replace(/(es|s)$/, '');
  const noun = NOUNS.has(w) ? w : NOUNS.has(single) ? single : NOUNS.has(plain(w)) ? plain(w) : null;
  return noun ? (emojiFor(noun)[0] ?? null) : null;
}
