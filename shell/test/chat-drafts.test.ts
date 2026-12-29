import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DraftBook, draftKey, withoutSentFiles } from '../src/chat-drafts.ts';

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

void test('a delayed file stays with the conversation that picked it and respects the attachment limit', () => {
  const book = new DraftBook<string, string>();
  book.keep('dashboard:a', { text: 'A', quote: 'reply', files: ['old'] });
  book.addFiles('agent:main:dashboard:a', Array.from({ length: 12 }, (_, i) => String(i)));
  assert.deepEqual(book.take('main').files, []);
  assert.deepEqual(book.take('dashboard:a'), { text: 'A', quote: 'reply', files: ['old', '0', '1', '2', '3', '4', '5', '6', '7', '8'] });
});

void test('a completed upload removes only its own files and leaves later edits intact', () => {
  const sent = { name: 'file' };
  const next = { name: 'file' };
  const edited = { text: 'new', quote: 'reply', files: [sent, next] };
  assert.deepEqual(withoutSentFiles(edited, 'old', [sent], 'previous'), { ...edited, files: [next] });
  assert.deepEqual(withoutSentFiles({ text: 'old', files: [sent], quote: 'previous' }, 'old', [sent], 'previous'), { text: '', quote: null, files: [] });
});
