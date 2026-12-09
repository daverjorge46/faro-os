import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyChat, fromHistory, reduce, withSendFailure, withSent } from '../src/chat-state.ts';
import type { ChatState } from '../src/chat-state.ts';

const KEY = 'agent:norton:main';
const ev = (event: string, payload: Record<string, unknown>) => ({ event, payload: { sessionKey: KEY, ...payload } });
const play = (state: ChatState, events: Array<{ event: string; payload: Record<string, unknown> }>) => events.reduce((s, e) => reduce(s, e, KEY, 1000), state);

test('history: only what was said, without the engine\'s envelopes', () => {
  const messages = fromHistory([
    { role: 'user', content: [{ type: 'text', text: '[Sun 2026-11-29 18:17 UTC] Hola Norton' }], timestamp: 5 },
    { role: 'assistant', content: [{ type: 'text', text: 'Hola, ' }, { type: 'tool_use', id: 'x' }, { type: 'text', text: 'George.' }], timestamp: 6 },
    { role: 'toolResult', content: [{ type: 'text', text: 'raw output' }] },
    { role: 'assistant', content: [] },
    { role: 'user', content: 'texto plano [no es sobre]' },
  ]);
  assert.deepEqual(messages.map((m) => [m.role, m.text, m.at]), [['user', 'Hola Norton', 5], ['assistant', 'Hola, George.', 6], ['user', 'texto plano [no es sobre]', 0]]);
  assert.deepEqual(fromHistory(undefined), []);
});

// The shapes below are the engine's own, recorded from a live run (OpenClaw 2026.11.12).
test('a run: the answer grows as it is written, the work behind it is shown, and it ends once', () => {
  let state = withSent(emptyChat, 's1', 'qué hora es', 900);
  assert.equal(state.messages[0]!.pending, true);
  state = play(state, [
    ev('agent', { runId: 'r1', stream: 'lifecycle', data: { phase: 'start' } }),
    ev('chat', { runId: 'r1', state: 'status', phase: 'starting_model' }),
    ev('agent', { runId: 'r1', stream: 'item', data: { itemId: 'tool:1', name: 'exec', kind: 'tool', phase: 'start', title: 'Exec', status: 'running', meta: 'hora UTC' } }),
  ]);
  assert.deepEqual(state.run, { runId: 'r1', text: '', tools: [{ id: 'tool:1', title: 'Exec', detail: 'hora UTC', status: 'running' }] });
  state = play(state, [
    ev('agent', { runId: 'r1', stream: 'item', data: { itemId: 'tool:1', name: 'exec', kind: 'tool', phase: 'end', title: 'Exec', status: 'completed', meta: 'hora UTC' } }),
    ev('agent', { runId: 'r1', stream: 'assistant', data: { text: 'George', delta: 'George' } }),
    ev('agent', { runId: 'r1', stream: 'assistant', data: { text: 'George, son las 11.', delta: ', son las 11.' } }),
  ]);
  assert.equal(state.run!.text, 'George, son las 11.');
  assert.equal(state.run!.tools[0]!.status, 'done');

  state = play(state, [
    ev('agent', { runId: 'r1', stream: 'lifecycle', data: { phase: 'end' } }),
    ev('chat', { runId: 'r1', state: 'final', message: { role: 'assistant', content: [{ type: 'text', text: 'George, son las 11:26.' }] } }),
    // Late or repeated events for a run that already ended change nothing.
    ev('chat', { runId: 'r1', state: 'final', message: { role: 'assistant', content: [{ type: 'text', text: 'again' }] } }),
    ev('agent', { runId: 'r1', stream: 'assistant', data: { text: 'late' } }),
  ]);
  assert.equal(state.run, null);
  assert.deepEqual(state.messages.map((m) => [m.role, m.text, !!m.pending, m.tools.length]), [['user', 'qué hora es', false, 0], ['assistant', 'George, son las 11:26.', false, 1]]);
});

test('a run that is stopped or fails keeps what was written and says so', () => {
  let state = play(emptyChat, [ev('agent', { runId: 'r2', stream: 'assistant', data: { text: 'Estaba escribiendo' } }), ev('chat', { runId: 'r2', state: 'aborted' })]);
  assert.deepEqual([state.messages[0]!.text, state.messages[0]!.failed, state.run], ['Estaba escribiendo', 'aborted', null]);
  state = play(emptyChat, [ev('agent', { runId: 'r3', stream: 'lifecycle', data: { phase: 'start' } }), ev('chat', { runId: 'r3', state: 'error', errorMessage: 'No se pudo' })]);
  assert.deepEqual([state.messages[0]!.text, state.messages[0]!.failed], ['', 'No se pudo']);
});

test('other conversations are ignored; a message from elsewhere asks for a fresh read', () => {
  const other = reduce(emptyChat, { event: 'agent', payload: { sessionKey: 'agent:norton:other', runId: 'x', stream: 'assistant', data: { text: 'no' } } }, KEY, 1);
  assert.equal(other, emptyChat);
  assert.equal(reduce(emptyChat, ev('session.message', { messageId: 'm' }), KEY, 1).stale, true);
  // While this screen is waiting on its own message, that message is not "from elsewhere".
  assert.equal(reduce(withSent(emptyChat, 's', 'hola', 1), ev('session.message', { messageId: 'm' }), KEY, 1).stale, false);
  assert.equal(withSendFailure(withSent(emptyChat, 's', 'hola', 1), 's', 'timeout').messages[0]!.failed, 'timeout');
});

test('the short and the full name of a conversation are the same conversation', () => {
  // The engine answered the history with "main" and then reported the run as "agent:norton:main".
  const started = reduce(emptyChat, { event: 'agent', payload: { sessionKey: 'agent:norton:main', runId: 'r9', stream: 'assistant', data: { text: 'OK' } } }, 'main', 1);
  assert.equal(started.run?.text, 'OK');
  const done = reduce(started, { event: 'chat', payload: { sessionKey: 'agent:norton:main', runId: 'r9', state: 'final', message: { content: [{ type: 'text', text: 'OK' }] } } }, 'main', 2);
  assert.equal(done.messages.at(-1)?.text, 'OK');
  assert.equal(reduce(emptyChat, { event: 'agent', payload: { sessionKey: 'agent:norton:other', runId: 'x', stream: 'assistant', data: { text: 'no' } } }, 'main', 1).run, null);
});

test('files an answer names are found, and only those worth showing', async () => {
  const { splitMedia, kindOf } = await import('../src/chat-files.ts');
  const found = splitMedia('Listo.\n\nMEDIA: out/informe.pdf\n\nTambién la portada en `out/portada.png` y edité `MEMORY.md`.\nMira https://example.com/a.png y `../../etc/secret.pdf`.\nMEDIA: notas.md');
  assert.deepEqual(found.files, ['out/informe.pdf', 'notas.md', 'out/portada.png']);
  assert.equal(found.text.includes('MEDIA:'), false);
  assert.match(found.text, /`out\/portada\.png`/);
  assert.equal(kindOf('a/b.MP4'), 'video');
  assert.deepEqual(splitMedia('MEDIA: /var/lib/faro-inbox/2026-11-30/x.pdf').files, []);
});

test('what the engine delivers with an answer is kept, from its own links only', async () => {
  const { mediaOf } = await import('../src/chat-state.ts');
  const content = [
    { type: 'text', text: 'Listo.' },
    { type: 'image', url: '/api/chat/media/outgoing/a/1/full', alt: 'portada.png', mimeType: 'image/png' },
    { type: 'attachment', attachment: { url: '/api/chat/media/outgoing/a/2/full', kind: 'document', label: 'informe.pdf', mimeType: 'application/pdf' } },
    { type: 'image', url: 'https://elsewhere.example/x.png', alt: 'x' },
    { type: 'image', url: '//elsewhere.example/x.png', alt: 'x' },
  ];
  assert.deepEqual(mediaOf(content).map((m) => m.name), ['portada.png', 'informe.pdf']);
  const history = fromHistory([{ role: 'assistant', content: content.slice(1, 2), timestamp: 1 }]);
  assert.equal(history.length, 1, 'an answer that is only a picture is still an answer');
  const done = reduce(emptyChat, { event: 'chat', payload: { sessionKey: KEY, runId: 'm1', state: 'final', message: { content } } }, KEY, 2);
  assert.equal(done.messages.at(-1)?.media?.length, 2);
});

test("the engine's summary of older talk is not shown as the owner's message", () => {
  const messages = fromHistory([
    { role: 'user', content: [{ type: 'text', text: 'This session is being continued from a previous conversation that ran out of context. Summary: …' }], timestamp: 1 },
    { role: 'user', content: [{ type: 'text', text: 'Hola' }], timestamp: 2 },
  ]);
  assert.deepEqual(messages.map((m) => m.text), ['Hola']);
});

test("others' WhatsApp messages and the agent's answers to them, and call transcripts, are not shown as the owner's chat", () => {
  const other = { senderIsOwner: false, transport: { channel: 'whatsapp' } };
  const messages = fromHistory([
    { role: 'user', content: 'Hola Norton', __openclaw: { senderIsOwner: true } },
    { role: 'assistant', content: 'Hola George' },
    { role: 'user', content: 'Me quedé dormida', __openclaw: other },
    { role: 'assistant', content: 'NO_REPLY' },
    { role: 'user', content: 'Norton, ¿me ayudas?', __openclaw: other },
    { role: 'assistant', content: 'Claro, dime.' },
    { role: 'user', content: '📞 Voice call (transcript, for your memory; reply NO_REPLY unless something in it needs doing):\n\n- George: hola', __openclaw: { senderIsOwner: true } },
    { role: 'user', content: '📞 (Request from the owner in a live voice call. Do it fully now, then answer. Do not use the phone\'s say command for it.)\n\nRevisa mi correo', __openclaw: { senderIsOwner: true } },
    { role: 'assistant', content: 'Nada urgente.' },
  ]);
  assert.deepEqual(
    messages.map((m) => `${m.role}: ${m.text}`),
    ['user: Hola Norton', 'assistant: Hola George', 'user: 📞 Revisa mi correo', 'assistant: Nada urgente.'],
  );
});
