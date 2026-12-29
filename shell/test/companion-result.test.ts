import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatMessage } from '../src/chat-state.ts';
import { turnResult } from '../src/companion-result.ts';

const at = 1_700_000_000_000;
const user = (id: string, text: string): ChatMessage => ({ id, role: 'user', text, at, tools: [] });
const agent = (id: string, text: string, media?: ChatMessage['media']): ChatMessage => ({ id, role: 'assistant', text, at, tools: [], ...(media ? { media } : {}) });
const dogs = { url: '/api/media/abc/dogs.png', name: 'dogs.png', mime: 'image/png' };

void test('the picture in one message and the words in the next: both are the result (the case on the owner\'s screen)', () => {
  const result = turnResult([user('u1', 'hazme una imagen de los perros'), agent('h4', '', [dogs]), agent('h5', '¡Aquí tienes la segunda versión!')]);
  assert.ok(result);
  assert.deepEqual(result.media, [dogs]);
  assert.equal(result.text, '¡Aquí tienes la segunda versión!');
  assert.equal(result.pictures, 1);
});

void test('a MEDIA: line in the words is a file to show, and its line is not part of the text', () => {
  const result = turnResult([user('u1', 'una imagen'), agent('r1', 'Lista.\nMEDIA: out/perros.png')]);
  assert.ok(result);
  assert.deepEqual(result.files, ['out/perros.png']);
  assert.equal(result.text, 'Lista.');
  assert.equal(result.pictures, 1);
});

void test('words only: nothing to show (the Companion keeps its face and caption)', () => {
  assert.equal(turnResult([user('u1', 'hola'), agent('r1', 'Hola, George.')]), null);
  assert.equal(turnResult([user('u1', 'hola')]), null);
  assert.equal(turnResult([]), null);
});

void test('only the last turn: a picture from an earlier question is not shown again', () => {
  assert.equal(turnResult([user('u1', 'imagen'), agent('r1', '', [dogs]), user('u2', 'gracias'), agent('r2', 'De nada.')]), null);
});

void test('the same result read again from the history keeps its key (it is not news), a new file changes it', () => {
  const live = turnResult([user('u1', 'imagen'), agent('r-run1', 'Aquí está.', [dogs])]);
  const fromHistory = turnResult([user('h3', 'imagen'), agent('h4', '', [dogs]), agent('h5', 'Aquí está.')]);
  assert.ok(live && fromHistory);
  assert.equal(live.key, fromHistory.key);
  const more = turnResult([user('h3', 'imagen'), agent('h4', '', [dogs, { url: '/api/media/abc/cat.png', name: 'cat.png', mime: 'image/png' }])]);
  assert.notEqual(more?.key, live.key);
});

void test('a file named twice (attached and as a path) is shown once', () => {
  const result = turnResult([user('u1', 'imagen'), agent('r1', 'MEDIA: out/dogs.png', [dogs]), agent('r2', 'Te la mando: `out/dogs.png`')]);
  assert.ok(result);
  assert.deepEqual(result.files, []);
  assert.equal(result.media.length, 1);
});

void test('a slash command\'s answer is not a result to show', () => {
  assert.equal(turnResult([user('u1', '/status'), agent('r1', 'MEDIA: out/x.png')]), null);
});

void test('links, climbing paths and the owner\'s own attachments are never taken as files', () => {
  assert.equal(turnResult([user('u1', 'x'), agent('r1', 'MEDIA: https://evil.example/x.png\nMEDIA: ../../etc/passwd.png\nMEDIA: /var/lib/faro-inbox/a.png')]), null);
});

void test('several pictures keep their order', () => {
  const a = { url: '/m/1.png', name: '1.png', mime: 'image/png' };
  const b = { url: '/m/2.png', name: '2.png', mime: 'image/png' };
  const result = turnResult([user('u1', 'dos'), agent('r1', '', [a]), agent('r2', 'MEDIA: out/3.jpg', [b])]);
  assert.ok(result);
  assert.deepEqual(result.media.map((m) => m.name), ['1.png', '2.png']);
  assert.deepEqual(result.files, ['out/3.jpg']);
  assert.equal(result.pictures, 3);
});
