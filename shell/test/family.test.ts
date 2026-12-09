import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyPatch, normalNumber, readFamily, whatsappPrompt } from '../src/family.ts';
import { withBlock } from '../src/setup-block.ts';

const before = {
  channels: {
    whatsapp: {
      allowFrom: ['17863321801', '17864233750', '15613063572'],
      direct: { '*': { systemPrompt: 'Este número es el personal de George (+17863321801), compartido con Norton.' } },
    },
  },
  bindings: [{ agentId: 'other', match: { channel: 'slack' } }],
};

test('numbers are written one way', () => {
  assert.equal(normalNumber('+1 (786) 423-3750'), '+17864233750');
  assert.equal(normalNumber('mamá'), '');
});

test('before Faro kept the family: the owner is the number the prompt names, the rest show unnamed', () => {
  const family = readFamily(before);
  assert.equal(family.owner, '+17863321801');
  assert.deepEqual(family.members.map((m) => [m.number, m.name]), [['+17864233750', ''], ['+15613063572', '']]);
});

test('the family becomes the allow list, a conversation of their own each, and the prompt; other bindings stay', () => {
  const family = { owner: '+17863321801', members: [{ number: '+17864233750', name: 'Ángeles', note: 'mi pareja' }] };
  const patch = familyPatch(before, family, 'norton', 'Norton') as { channels: { whatsapp: { allowFrom: string[]; direct: Record<string, { systemPrompt: string }> } }; bindings: Array<Record<string, unknown>> };
  assert.deepEqual(patch.channels.whatsapp.allowFrom, ['17863321801', '17864233750']);
  assert.equal(patch.bindings.length, 3);
  assert.equal(patch.bindings[0]!.agentId, 'other');
  assert.deepEqual(patch.bindings[1], { type: 'route', agentId: 'norton', comment: 'faro-owner', match: { channel: 'whatsapp', peer: { kind: 'direct', id: '+17863321801' } }, session: { dmScope: 'main' } });
  assert.deepEqual((patch.bindings[2]!.session as Record<string, unknown>).dmScope, 'per-channel-peer');
  const prompt = patch.channels.whatsapp.direct['*']!.systemPrompt;
  assert.match(prompt, /Ángeles \(\+17864233750\): mi pareja/);
  assert.match(prompt, /NO_REPLY, unless they call you by your name \(Norton\)/);
  assert.match(prompt, /Anyone else: answer exactly NO_REPLY/);
  // Read back from what was written: the same family.
  const after = { channels: { whatsapp: { allowFrom: patch.channels.whatsapp.allowFrom, direct: patch.channels.whatsapp.direct } }, bindings: patch.bindings };
  assert.deepEqual(readFamily(after), family);
});

test('nobody in the family: only the owner is answered', () => {
  assert.doesNotMatch(whatsappPrompt({ owner: '+1', members: [] }, 'Norton'), /family/);
});

test('a named block of its own, and an empty block takes it away', () => {
  const both = withBlock(withBlock('# User\n', 'Owner: George'), 'Family: Ángeles', 'family');
  assert.match(both, /faro:setup[\s\S]*faro:family/);
  assert.equal(withBlock(both, '', 'family').includes('faro:family'), false);
  assert.equal(withBlock(both, '', 'family').includes('Owner: George'), true);
});
