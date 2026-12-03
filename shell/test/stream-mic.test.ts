import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toWav } from '../src/stream-mic.ts';

test('a phrase becomes 16 kHz mono WAV for the speech model', async () => {
  const second = new Float32Array(48_000).map((_, i) => Math.sin(i / 10) * 0.5);
  const wav = toWav([second.slice(0, 24_000), second.slice(24_000)], 48_000);
  const bytes = new DataView(await wav.arrayBuffer());
  assert.equal(wav.type, 'audio/wav');
  assert.equal(String.fromCharCode(bytes.getUint8(0), bytes.getUint8(1), bytes.getUint8(2), bytes.getUint8(3)), 'RIFF');
  assert.equal(bytes.getUint32(24, true), 16_000);
  assert.equal(bytes.getUint16(22, true), 1);
  assert.equal(wav.size, 44 + 16_000 * 2);
});
