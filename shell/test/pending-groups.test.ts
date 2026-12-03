import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupPending } from '../src/pending-groups.ts';

test('one phone asking as device and as node is one approval', () => {
  const groups = groupPending([
    { kind: 'device', requestId: 'a', nodeId: 'dev-1', displayName: 'Pixel 10a', platform: 'android', modelIdentifier: 'Pixel 10a' },
    { kind: 'node', requestId: 'b', nodeId: 'node-1', displayName: 'Pixel 10a', platform: 'android', modelIdentifier: 'Pixel 10a' },
    { kind: 'node', requestId: 'c', nodeId: 'node-2', displayName: 'Tablet', platform: 'android' },
  ]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].map((r) => r.requestId), ['a', 'b']);
});

test('the same id is the same phone even without a name', () => {
  assert.equal(groupPending([
    { kind: 'device', requestId: 'a', nodeId: 'x' },
    { kind: 'node', requestId: 'b', nodeId: 'x' },
  ]).length, 1);
});

test('two phones without names stay apart', () => {
  assert.equal(groupPending([
    { kind: 'node', requestId: 'a', nodeId: 'x' },
    { kind: 'node', requestId: 'b', nodeId: 'y' },
  ]).length, 2);
});
