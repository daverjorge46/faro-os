import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previousAnswers, withBlock } from '../src/setup-block.ts';

test('the setup block is added once and replaced, the rest of the file kept', () => {
  const first = withBlock('# Soul\n\nBe kind.\n', 'Tone: warm');
  assert.equal(first, '# Soul\n\nBe kind.\n\n<!-- faro:setup -->\nTone: warm\n<!-- /faro:setup -->\n');
  const again = withBlock(first + '\nLater notes.\n', 'Tone: calm');
  assert.equal(again, '# Soul\n\nBe kind.\n\n<!-- faro:setup -->\nTone: calm\n<!-- /faro:setup -->\n\nLater notes.\n');
  assert.equal(withBlock('', 'x'), '<!-- faro:setup -->\nx\n<!-- /faro:setup -->\n');
});

test('running the guide again starts from the answers it saved last time', () => {
  const tones = [{ warm: 'Be warm.', calm: 'Be calm.' }, { warm: 'Sé cálido.', calm: 'Sé tranquilo.' }];
  const soul = withBlock('# Soul\n', '## How the owner asked me to be (Faro setup)\n\nSé tranquilo.');
  const user = withBlock('# User\n', '## The owner (Faro setup)\n\n- Call them: George\n- Language: Spanish\n- In their words: Músico y creador.');
  assert.deepEqual(previousAnswers({ soul, user }, tones), { tone: 'calm', callMe: 'George', about: 'Músico y creador.' });
  assert.deepEqual(previousAnswers({ soul: '', user: '' }, tones), { tone: null, callMe: '', about: '' });
});
