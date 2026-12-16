import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backupModel } from '../src/model-backup.ts';

test('a backup model comes from the same account, lighter first', () => {
  const list = ['google/gemini-3.8-flash', 'google/gemini-3.8-pro', 'google/gemini-3.8-flash-lite', 'google/gemini-3.8-flash-preview', 'openai/gpt-5'];
  assert.equal(backupModel('google/gemini-3.8-flash', list), 'google/gemini-3.8-flash-lite');
  assert.equal(backupModel('google/gemini-3.8-pro', ['google/gemini-3.8-pro', 'google/gemini-3.8-flash']), 'google/gemini-3.8-flash');
  assert.equal(backupModel('openai/gpt-5', list), null);
});
