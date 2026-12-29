import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DraftBook, draftKey } from '../src/chat-drafts.ts';

void test('the same conversation has one draft name however its key is spelled', () => {
  assert.equal(draftKey(''), 'main');
  assert.equal(draftKey('main'), 'main');
  assert.equal(draftKey('agent:main:main'), 'main');
  assert.equal(draftKey('agent:main:dashboard:abc'), 'dashboard:abc');
});

void test('writing in A, switching to B, writing in B and back to A: each keeps its own text, quote and files', () => {
  const book = new DraftBook<string, string>();
  book.keep('agent:main:main', { text: 'texto de A', quote: 'cita', files: ['a.pdf'] });
  assert.deepEqual(book.take('dashboard:b'), { text: '', quote: null, files: [] }, 'B opens empty');
  book.keep('dashboard:b', { text: 'texto de B', quote: null, files: [] });
  assert.deepEqual(book.take('main'), { text: 'texto de A', quote: 'cita', files: ['a.pdf'] }, 'A comes back whole');
  book.keep('main', { text: '', quote: null, files: [] });
  assert.deepEqual(book.take('agent:main:dashboard:b'), { text: 'texto de B', quote: null, files: [] });
  book.clear();
  assert.equal(book.take('main').text, '');
});
