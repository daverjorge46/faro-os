import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rolesFrom } from '../src/ai-roles.ts';

void test('AI models: an empty or partial reply is not taken as the roles (the screen shows an error, not a blank)', () => {
  assert.equal(rolesFrom({}), null, 'a 503 with {}');
  assert.equal(rolesFrom(null), null);
  assert.equal(rolesFrom({ voice: { model: 'x' }, media: { image: [], video: [] } }), null, 'voice without hasKey');
  assert.equal(rolesFrom({ voice: { model: '', voice: 'Kore', hasKey: false } }), null, 'no media');
  const good = { companion: '', voice: { model: '', voice: 'Kore', hasKey: true }, hands: { provider: 'agent', model: '' }, media: { image: [], video: [] } };
  assert.deepEqual(rolesFrom(good), good);
});
