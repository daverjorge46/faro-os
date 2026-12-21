import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fingerprint, firstTime } from '../src/companion-once.ts';

void test('an answer\'s card or drawing shows once on this device, never again when the screen reopens', () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  const key = `card:${fingerprint('Hoy en Miami: lluvia [[card weather …]]')}`;
  assert.equal(firstTime(key, store), true);
  assert.equal(firstTime(key, store), false, 'closed and reopened: not shown again');
  assert.equal(firstTime(`card:${fingerprint('another answer')}`, store), true);
  assert.notEqual(fingerprint('a'), fingerprint('b'));
});
