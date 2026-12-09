import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toneOf, toneShape } from '../src/voice-tone.ts';

test("the engine voice's tone is read back from its saved pitch and speed", () => {
  const calm = toneShape('calm', 'strong');
  assert.deepEqual(toneOf(calm.pitch, calm.rate), { tone: 'calm', level: 'strong' });
  assert.equal(toneOf(0, 0)?.tone, 'natural');
  assert.equal(toneOf(-14, -24), null, 'set by hand');
});
