import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withBlock } from '../src/setup-block.ts';

test('the setup block is added once and replaced, the rest of the file kept', () => {
  const first = withBlock('# Soul\n\nBe kind.\n', 'Tone: warm');
  assert.equal(first, '# Soul\n\nBe kind.\n\n<!-- faro:setup -->\nTone: warm\n<!-- /faro:setup -->\n');
  const again = withBlock(first + '\nLater notes.\n', 'Tone: calm');
  assert.equal(again, '# Soul\n\nBe kind.\n\n<!-- faro:setup -->\nTone: calm\n<!-- /faro:setup -->\n\nLater notes.\n');
  assert.equal(withBlock('', 'x'), '<!-- faro:setup -->\nx\n<!-- /faro:setup -->\n');
});
