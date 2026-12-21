// Builds core/src/emoji-words.json: every emoji of the phone (no skin tones) by its names and tags
// in Spanish and English, from emojibase-data (MIT). Run: npm pack emojibase-data@18, unpack it,
// then: node scripts/build-emoji-words.mjs <unpacked>/package
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const from = process.argv[2];
if (!from) throw new Error('usage: build-emoji-words.mjs <emojibase-data package folder>');
const read = (lang) => JSON.parse(readFileSync(join(from, lang, 'data.json'), 'utf8'));
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'con', 'en', 'y', 'o', 'a', 'al', 'por', 'para', 'sin', 'the', 'of', 'with', 'and', 'or', 'in', 'on', 'for', 'face', 'cara', 'símbolo', 'symbol', 'signo', 'sign', 'button', 'botón', 'tono', 'piel']);
const plain = (w) => w.normalize('NFD').replace(/\p{M}/gu, '');
const words = new Map();
const add = (word, emoji, rank) => {
  for (const w of new Set([word, plain(word)])) {
    if (w.length < 2 || STOP.has(w)) continue;
    const list = words.get(w) ?? [];
    if (!list.some(([e]) => e === emoji)) list.push([emoji, rank]);
    words.set(w, list);
  }
};
const labels = {};
for (const lang of ['es', 'en']) {
  for (const e of read(lang)) {
    if (!e.emoji || e.group === 2 || e.group === undefined) continue; // components, regional letters
    const label = e.label.toLowerCase().replace(/[“”"«»]/g, '');
    if (lang === 'es') labels[e.emoji] = label;
    // The whole name ("cara de perro"), each word of it, then its tags.
    add(label, e.emoji, 0);
    label.split(/[^\p{L}\p{N}]+/u).forEach((w, i) => w && add(w, e.emoji, 1 + i));
    for (const tag of e.tags ?? []) add(tag.toLowerCase(), e.emoji, 10);
  }
}
const out = {};
for (const [w, list] of [...words].sort()) out[w] = list.sort((a, b) => a[1] - b[1]).slice(0, 8).map(([e]) => e).join(' ');
writeFileSync(new URL('../src/emoji-words.json', import.meta.url), JSON.stringify({ words: out, labels }));
console.log(Object.keys(out).length, 'words,', Object.keys(labels).length, 'emoji');
