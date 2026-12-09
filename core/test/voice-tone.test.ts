import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readLiveTone, toneInstruction } from '../src/voice-tone.ts';

test('the call voice tone: saved or the default, said as an instruction', () => {
  assert.deepEqual(readLiveTone(null), { tone: 'warm', level: 'medium' });
  assert.deepEqual(readLiveTone('{"tone":"very-kind","level":"strong"}'), { tone: 'very-kind', level: 'strong' });
  assert.deepEqual(readLiveTone('{"tone":"angry","level":"strong"}'), { tone: 'warm', level: 'medium' });
  assert.equal(toneInstruction({ tone: 'natural', level: 'strong' }), '');
  assert.match(toneInstruction({ tone: 'very-kind', level: 'soft' }), /very kind.*a little/);
});
