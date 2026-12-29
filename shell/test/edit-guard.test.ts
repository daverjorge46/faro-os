import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteChanged, settle, trapTab } from '../src/edit-guard.ts';

void test('a failed save reports false and keeps the editor open; a good one applies and reports true', async () => {
  const applied: string[] = [];
  const errors: unknown[] = [];
  assert.equal(await settle(Promise.reject(new Error('offline')), (v: string) => applied.push(v), (e) => errors.push(e)), false);
  assert.deepEqual(applied, [], 'nothing applied when the save failed');
  assert.equal(errors.length, 1, 'the error is shown');
  assert.equal(await settle(Promise.resolve('saved'), (v: string) => applied.push(v), (e) => errors.push(e)), true);
  assert.deepEqual(applied, ['saved']);
});

void test('closing a note asks first only when something written would be lost', () => {
  assert.equal(noteChanged(undefined, { title: '', body: '  ' }), false, 'empty new note closes quietly');
  assert.equal(noteChanged(undefined, { title: '', body: 'idea' }), true);
  assert.equal(noteChanged({ title: 'A', body: 'x' }, { title: 'A', body: 'x' }), false);
  assert.equal(noteChanged({ title: 'A', body: 'x' }, { title: 'A', body: 'xy' }), true);
  assert.equal(noteChanged({ title: 'A' }, { title: 'B' }), true);
});

void test('Tab wraps inside a dialog and never reaches the screen behind', () => {
  assert.equal(trapTab(3, 2, false), 0, 'last → first');
  assert.equal(trapTab(3, 0, true), 2, 'Shift+Tab on first → last');
  assert.equal(trapTab(3, 1, false), -1, 'middle: the browser moves normally');
  assert.equal(trapTab(3, -1, false), 0, 'focus outside: brought back in');
  assert.equal(trapTab(3, -1, true), 2);
  assert.equal(trapTab(0, -1, false), -1);
});

void test('Escape is for the newest layer only', async () => {
  const { topLayer } = await import('../src/layers.ts');
  assert.equal(topLayer([{ at: 1, n: 'panel' }, { at: 3, n: 'approval' }, { at: 2, n: 'viewer' }])?.n, 'approval');
  assert.equal(topLayer([]), undefined);
});
