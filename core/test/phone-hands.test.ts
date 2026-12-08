import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseHandsModels, parseAction, PhoneHands, screenText } from '../src/phone-hands.ts';

test('the hands models: the newest stable Flash recommended, previews after it, no voice or image models', () => {
  const g = ['generateContent'];
  const list = chooseHandsModels([
    { name: 'models/gemini-2.5-flash', supportedGenerationMethods: g },
    { name: 'models/gemini-3.5-flash', supportedGenerationMethods: g },
    { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: g },
    { name: 'models/gemini-3.6-flash-preview', supportedGenerationMethods: g },
    { name: 'models/gemini-2.5-flash-native-audio-latest', supportedGenerationMethods: ['bidiGenerateContent'] },
    { name: 'models/gemini-2.5-flash-preview-tts', supportedGenerationMethods: g },
    { name: 'models/gemini-3.5-pro', supportedGenerationMethods: g },
  ]);
  assert.deepEqual(
    list.map((m) => m.id),
    ['gemini-3.5-flash', 'gemini-3.6-flash-preview', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'],
  );
  assert.equal(list.filter((m) => m.recommended).length, 1);
});

test('the screen as text, and the model\'s answer as an action', () => {
  const text = screenText({ package: 'com.ubercab', nodes: [{ i: 0, label: 'Where to?', type: 'TextView', click: true, b: [0, 0, 10, 10] }, { i: 1, type: 'View', b: [0, 0, 1, 1] }, { i: 2, label: 'Search', edit: true, focused: true }] });
  assert.equal(text, 'app: com.ubercab\n#0 "Where to?" TextView [tap]\n#2 "Search" [edit,focused]');
  assert.deepEqual(parseAction('```json\n{"do":"tap","node":0}\n```'), { do: 'tap', node: 0 });
  assert.equal(parseAction('no idea'), null);
});

test('a task runs step by step: the model decides, the phone acts, until done', async () => {
  const commands: Array<[string, Record<string, unknown>]> = [];
  const phone = {
    command: async (_id: string | undefined, cmd: string, args: Record<string, unknown>) => {
      commands.push([cmd, args]);
      if (cmd === 'tree') return { package: 'com.app', screen: { w: 1080, h: 2400 }, nodes: [{ i: 3, label: 'Play', click: true, b: [100, 200, 300, 400] }] };
      return { ok: true };
    },
  };
  const answers = ['{"do":"open_app","name":"Music"}', '{"do":"tap","node":3}', '{"do":"done","summary":"Suena tu lista."}'];
  const prompts: string[] = [];
  const fetcher = (async (_url: string, init: { body: string }) => {
    prompts.push(JSON.parse(init.body).contents[0].parts[0].text);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: answers.shift() }] } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const hands = new PhoneHands(phone, () => 'key', fetcher);
  const result = await hands.run('pon mi lista', { provider: 'gemini', model: 'gemini-3.5-flash' });
  assert.deepEqual(result, { ok: true, summary: 'Suena tu lista.', steps: 3 });
  assert.deepEqual(
    commands.filter(([c]) => c !== 'tree'),
    [
      ['open', { name: 'Music' }],
      ['tap', { x: 200, y: 300 }],
    ],
  );
  assert.match(prompts[0]!, /Task: pon mi lista/);
  assert.match(prompts[1]!, /1\. \{"do":"open_app","name":"Music"\} → ok/);
  assert.equal(hands.recent[0]?.outcome, 'done');
});

test('the hands are off, or without a key, the task is refused with the reason', async () => {
  const hands = new PhoneHands({ command: async () => ({}) }, () => null);
  await assert.rejects(hands.run('x', { provider: 'agent', model: '' }), /hands are off/);
  await assert.rejects(hands.run('x', { provider: 'anthropic', model: 'claude-haiku-5-5' }), /Anthropic key/);
});
