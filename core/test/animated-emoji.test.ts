import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { animatedCodes, animatedEmoji, cleanCode } from '../src/animated-emoji.ts';

test('the names Noto uses for an emoji', () => {
  assert.deepEqual(animatedCodes('🦆'), ['1f986']);
  assert.deepEqual(animatedCodes('☀️'), ['2600', '2600_fe0f']);
  assert.equal(cleanCode('1f986'), '1f986');
  assert.equal(cleanCode('../x'), null);
});

test('an animated picture is fetched once and kept; a missing one is remembered', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anim-'));
  const webp = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8X'), Buffer.alloc(80)]);
  let calls = 0;
  const ok = (async () => { calls++; return new Response(webp, { status: 200 }); }) as unknown as typeof fetch;
  assert.ok(await animatedEmoji('1f986', dir, ok));
  assert.ok(await animatedEmoji('1f986', dir, ok));
  assert.equal(calls, 1);
  const missing = (async () => { calls++; return new Response('no', { status: 404 }); }) as unknown as typeof fetch;
  assert.equal(await animatedEmoji('1f9a9', dir, missing), null);
  const before = calls;
  assert.equal(await animatedEmoji('1f9a9', dir, missing), null);
  assert.equal(calls, before);
});
