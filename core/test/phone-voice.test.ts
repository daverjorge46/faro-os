import assert from 'node:assert/strict';
import { test } from 'node:test';
import { languageOf, speakable, textOf } from '../src/phone-voice.ts';

test('the phone reads the reply as plain words, in the right language', () => {
  assert.equal(speakable('**Listo.** Abrí `YouTube` y vi [tu canal](https://youtube.com/x).\n\n- Tres vídeos nuevos'), 'Listo. Abrí YouTube y vi tu canal. Tres vídeos nuevos');
  assert.equal(speakable('```\ncode\n```Done.'), 'Done.');
  const long = 'Una frase corta. '.repeat(80);
  assert.ok(speakable(long).length <= 700);
  assert.ok(speakable(long).endsWith('.'));
  assert.equal(languageOf('Abrí YouTube y ya está en la pantalla de inicio, con tus vídeos'), 'es-ES');
  assert.equal(languageOf('I opened YouTube and this is your home screen with the latest videos'), 'en-US');
  assert.equal(languageOf('OK'), '');
  assert.equal(textOf([{ type: 'text', text: 'Hola' }, { type: 'image' }, { type: 'text', text: ' George' }]), 'Hola George');
});

test('a call hears each finished sentence while the agent writes', async () => {
  const { sentencesReady } = await import('../src/phone-voice.ts');
  assert.equal(sentencesReady('Vale, George'), '');
  assert.equal(sentencesReady('Vale, ahora abro los ajustes. Luego busco'), 'Vale, ahora abro los ajustes.');
  assert.equal(sentencesReady('Sí. Ahora abro los ajustes de Bluetooth. Luego'), 'Sí. Ahora abro los ajustes de Bluetooth.');
  assert.equal(sentencesReady('Cuesta 3.5 dólares en total hoy', true), '');
  assert.equal(sentencesReady('Primero esto está listo. Después lo otro también. Y', false), 'Primero esto está listo. Después lo otro también.');
});

test('a long first sentence starts with its first clause', async () => {
  const { sentencesReady } = await import('../src/phone-voice.ts');
  assert.equal(sentencesReady('Claro, he mirado el correo de esta mañana con calma, y te cuento lo que'), 'Claro, he mirado el correo de esta mañana con calma,');
  assert.equal(sentencesReady('Claro, he mirado el correo de esta mañana con calma, y te cuento lo que', false), '');
});

test('in a call, speaking again before the answer stops it and gets one answer to both', async () => {
  const { PhoneVoice } = await import('../src/phone-voice.ts');
  const phones = { inCall: () => true, lastActionAt: 0, list: () => [], toCall: () => undefined, notify: () => undefined };
  const run = async (kept: string, heardFirst: boolean) => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    const voice = new PhoneVoice({} as never, phones as never);
    const fake = voice as unknown as { request: (m: string, p: Record<string, unknown>) => Promise<unknown>; running: { turn: { firstVoice: number } } | null };
    fake.request = async (method, params) => {
      calls.push([method, params]);
      if (method === 'chat.send') return { runId: `run${calls.length}` };
      if (method === 'chat.history') return { messages: kept ? [{ role: 'user', content: [{ type: 'text', text: kept }] }] : [] };
      return {};
    };
    await voice.ask('quiero ver el correo');
    if (heardFirst) fake.running!.turn.firstVoice = 900;
    await voice.ask('el de trabajo, no el personal');
    return calls;
  };
  // The first phrase is in the conversation: it is stopped, and the new phrase goes on its own.
  let calls = await run('quiero ver el correo', false);
  assert.deepEqual(calls.find(([m]) => m === 'chat.abort')?.[1], { sessionKey: 'main', runId: 'run1' });
  assert.equal(calls.filter(([m]) => m === 'chat.send')[1]![1].message, 'el de trabajo, no el personal');
  // The conversation did not keep it: both phrases go together.
  calls = await run('', false);
  assert.equal(calls.filter(([m]) => m === 'chat.send')[1]![1].message, 'quiero ver el correo el de trabajo, no el personal');
  // Part of the answer was heard: it stops, and the new phrase is a new question.
  calls = await run('', true);
  assert.ok(calls.some(([m]) => m === 'chat.abort'));
  assert.ok(!calls.some(([m]) => m === 'chat.history'));
  assert.equal(calls.filter(([m]) => m === 'chat.send')[1]![1].message, 'el de trabajo, no el personal');
});

test('a call goes through the realtime voice, and back to the usual way if it fails', async () => {
  const { PhoneVoice } = await import('../src/phone-voice.ts');
  const sent: Array<Record<string, unknown>> = [];
  const phones = { inCall: () => true, lastActionAt: 0, list: () => [], toCall: () => undefined, notify: () => undefined, toPhone: (_id: string, m: Record<string, unknown>) => sent.push(m) };
  process.env.FARO_REALTIME_VOICE = 'on';
  const voice = new PhoneVoice({} as never, phones as never);
  const calls: Array<[string, Record<string, unknown>]> = [];
  const fake = voice as unknown as { request: (m: string, p: Record<string, unknown>) => Promise<unknown>; fire: (m: string, p: Record<string, unknown>) => void; onTalk: (p: Record<string, unknown>) => void };
  fake.request = async (method, params) => {
    calls.push([method, params]);
    if (method === 'talk.session.create') return { sessionId: 's1', relaySessionId: 'r1', audio: { inputSampleRateHz: 24000, outputSampleRateHz: 24000 } };
    return {};
  };
  fake.fire = (method, params) => calls.push([method, params]);
  voice.callChanged('p1', true, 'es-ES');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls[0], ['talk.session.create', { sessionKey: 'main', mode: 'realtime', transport: 'gateway-relay', brain: 'agent-consult', language: 'es' }]);
  // Sound is not sent before the provider is ready.
  voice.audioFromPhone('p1', 'AAAA');
  assert.equal(calls.length, 1);
  fake.onTalk({ relaySessionId: 'r1', type: 'ready' });
  assert.deepEqual(sent.at(-1), { type: 'rt', on: true, rate: 24000, outRate: 24000 });
  voice.audioFromPhone('p1', 'AAAA');
  assert.deepEqual(calls.at(-1), ['talk.session.appendAudio', { sessionId: 's1', audioBase64: 'AAAA' }]);
  // Another session's frames are not this call's.
  fake.onTalk({ relaySessionId: 'other', type: 'audio', audioBase64: 'Zm9v' });
  fake.onTalk({ relaySessionId: 'r1', type: 'audio', audioBase64: 'YmFy' });
  assert.deepEqual(sent.at(-1), { type: 'pcm', data: 'YmFy' });
  fake.onTalk({ relaySessionId: 'r1', type: 'clear' });
  assert.deepEqual(sent.at(-1), { type: 'pcm-clear' });
  fake.onTalk({ relaySessionId: 'r1', type: 'error', message: 'quota' });
  assert.deepEqual(sent.at(-1), { type: 'rt', on: false });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.at(-1), ['talk.session.close', { sessionId: 's1' }]);
  assert.match(voice.seen.realtime, /fell back: quota/);
  delete process.env.FARO_REALTIME_VOICE;
});

test("the engine's voice tags are neither shown nor read aloud", async () => {
  const { withoutVoiceTags } = await import('../src/voice-tags.ts');
  const { speakable } = await import('../src/phone-voice.ts');
  const both = '[[tts:text]]¡Qué bueno! Me alegra que me oigas.[[/tts:text]]\n\n¡Qué bueno, George! Dime en qué te ayudo.';
  assert.equal(withoutVoiceTags(both), '¡Qué bueno, George! Dime en qué te ayudo.');
  // The voice block is all there is: its words stay, the tags go.
  assert.equal(withoutVoiceTags('[[tts:text]]Te leo muy bien, George.[[/tts:text]]'), 'Te leo muy bien, George.');
  assert.equal(withoutVoiceTags('[[tts:text]]¡Qué bueno! Me ale'), '¡Qué bueno! Me ale');
  assert.equal(speakable('[[tts]]Hola, George.'), 'Hola, George.');
  assert.equal(withoutVoiceTags('Sin etiquetas [[enlace]]'), 'Sin etiquetas [[enlace]]');
});

test('an answer of NO_REPLY is a silence', async () => {
  const { isSilentReply } = await import('../src/voice-tags.ts');
  assert.equal(isSilentReply(' NO_REPLY\n'), true);
  assert.equal(isSilentReply('No'), false);
  assert.equal(isSilentReply('NO_REPLY, pero…'), false);
});
