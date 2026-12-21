/**
 * The animated screen's contract: everything the agent can ask for (by voice, by a written mark or
 * from the server) has something to draw on the screen. When a face, a thing, a card kind or an
 * extra is added on one side and forgotten on the other, these tests say which.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FACES as ASKABLE_FACES, SHOW_ALIASES, SHOW_THINGS } from '../../core/src/modes.ts';
import { FACES, POSES } from '../src/companion-poses.ts';
import { SHAPES, THINGS, parseShow, resolveThing } from '../src/companion-shows.ts';

const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
/** The states the director can put on the screen (companion-director.ts). */
const STATES = ['rest', 'sleeping', 'working', 'dance', 'muted', 'talking', 'listening', 'thinking'];
const SPECIAL = new Set(['letter', 'number', 'word', 'weather']);

void test('every face the agent can ask for, and every state, has a pose and a look', () => {
  for (const face of [...ASKABLE_FACES, ...STATES]) {
    assert.ok(POSES[face], `no pose for "${face}" (companion-poses.ts POSES)`);
    assert.ok(FACES[face], `no look for "${face}" (companion-poses.ts FACES)`);
  }
});

void test('every extra a pose uses is drawn', () => {
  const drawing = read('companion-face.tsx');
  const used = new Set(Object.values(POSES).flatMap((p) => p.extras));
  for (const extra of used) assert.ok(drawing.includes(`'${extra}'`), `the extra "${extra}" is never drawn (companion-face.tsx extrasOn)`);
});

void test('every thing the agent can show has a picture or a shape', () => {
  const faces = new Set<string>(ASKABLE_FACES);
  for (const thing of SHOW_THINGS) {
    if (faces.has(thing) || SPECIAL.has(thing)) continue;
    assert.ok(THINGS[thing] || SHAPES[thing], `"${thing}" can be asked for but has no picture (companion-shows.ts)`);
  }
  for (const [word, thing] of Object.entries(SHOW_ALIASES)) {
    assert.ok(faces.has(thing) || SPECIAL.has(thing) || THINGS[thing] || SHAPES[thing], `"${word}" means "${thing}", which has no picture`);
  }
});

void test('names in Spanish and English, with articles and plurals, draw the same picture', () => {
  const cases: Array<[string, string]> = [
    ['león', 'lion'], ['el león', 'lion'], ['tigre', 'tiger'], ['jirafa', 'giraffe'], ['cebra', 'zebra'], ['perro', 'dog'], ['un gato', 'cat'],
    ['oso', 'bear'], ['conejo', 'rabbit'], ['elefante', 'elephant'], ['the lion', 'lion'], ['dogs', 'dog'], ['estrella', 'star'], ['círculo', 'circle'],
  ];
  for (const [name, thing] of cases) assert.equal(resolveThing(name), thing, `"${name}"`);
  assert.equal(parseShow('jirafa')?.thing, 'giraffe');
  assert.deepEqual(parseShow('estrella roja 3'), { thing: 'star', color: 'red', count: 3 });
});

void test('every kind of card the server makes is drawn by the stage', () => {
  const kinds = read('../../core/src/cards.ts').match(/kind: ('[a-z]+'(?: \| '[a-z]+')*);/)?.[1]?.match(/[a-z]+/g) ?? [];
  assert.ok(kinds.length >= 5);
  const stage = read('companion-stage.tsx');
  const icons = stage.match(/const CARD_ICON[^;]*;/s)?.[0] ?? '';
  for (const kind of kinds) assert.ok(stage.includes(`card.kind === '${kind}'`) || icons.includes(`${kind}:`), `the card kind "${kind}" has no drawing or icon (companion-stage.tsx)`);
});

void test('anything the phone has an emoji for can be shown, big, and "another" is a different one', async () => {
  const { pickEmoji } = await import('../src/emoji.ts');
  assert.equal(parseShow('peine')?.thing, 'emoji');
  assert.equal(parseShow('peine')?.text, '🪮');
  assert.equal(parseShow('cepillo de dientes')?.text, '🪥');
  const first = pickEmoji('perro');
  assert.ok(first);
  assert.notEqual(pickEmoji('otro perro', [first!]), first);
  const { specSaid } = await import('../../core/src/modes.ts');
  assert.equal(specSaid('Vivía en un castillo muy alto.', true)?.thing, 'emoji');
});

void test('kaomoji are one more thing to show, by name, and never replace a face or a picture', async () => {
  const { kaomojiFor, KAOMOJI } = await import('../src/kaomoji.ts');
  assert.equal(kaomojiFor('kaomoji gato'), 'cat');
  assert.equal(kaomojiFor('kaomoji de risa'), 'laugh');
  assert.equal(kaomojiFor('kaomoji party'), 'party');
  assert.equal(parseShow('kaomoji oso')?.thing, 'kaomoji');
  assert.equal(parseShow('kaomoji oso')?.text, 'bear');
  // Without the word "kaomoji", the same names keep their own pictures and faces.
  assert.notEqual(parseShow('gato')?.thing, 'kaomoji');
  assert.notEqual(parseShow('oso')?.thing, 'kaomoji');
  for (const [id, set] of Object.entries(KAOMOJI)) {
    assert.ok(id.length <= 12, `${id}: Faro Phone passes at most 12 characters`);
    assert.ok(set.k.length >= 3, `${id}: at least three ways to draw it`);
  }
});
