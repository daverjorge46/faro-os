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
  const phones = { inCall: () => true, lastActionAt: 0, list: () => [], toCall: () => undefined, notify: () => undefined, toAll: () => undefined };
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

test('Gemini Live: the newest native-audio model, and the session settings', async () => {
  const { chooseLiveModel, setupMessage } = await import('../src/gemini-live.ts');
  const live = ['bidiGenerateContent'];
  assert.equal(
    chooseLiveModel([
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-live-2.5-flash-preview', supportedGenerationMethods: live },
      { name: 'models/gemini-2.5-flash-native-audio-preview-09-2025', supportedGenerationMethods: live },
      { name: 'models/gemini-2.5-flash-native-audio-preview-12-2025', supportedGenerationMethods: live },
    ]),
    'models/gemini-2.5-flash-native-audio-preview-12-2025',
  );
  assert.equal(chooseLiveModel([{ name: 'models/x', supportedGenerationMethods: ['generateContent'] }]), null);
  assert.equal(
    chooseLiveModel([
      { name: 'models/gemini-2.5-flash-native-audio-latest', supportedGenerationMethods: live },
      { name: 'models/gemini-3.8-live', supportedGenerationMethods: live },
      { name: 'models/gemini-4-live', supportedGenerationMethods: live },
      { name: 'models/gemini-4-live-translate', supportedGenerationMethods: live },
      { name: 'models/gemini-3.8-live-extended-thinking', supportedGenerationMethods: live },
    ]),
    'models/gemini-4-live',
  );
  const setup = setupMessage({ key: 'k', model: 'gemini-x', voice: 'Charon', instructions: 'Eres Norton.', inputRate: 24000, tools: [{ name: 'play_music', description: 'Plays music', parameters: { query: 'What' }, required: ['query'] }] }) as Record<string, any>;
  assert.equal(setup.model, 'models/gemini-x');
  assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Charon');
  assert.equal(setup.systemInstruction.parts[0].text, 'Eres Norton.');
  assert.deepEqual(setup.tools[0].functionDeclarations[0].parameters, { type: 'OBJECT', properties: { query: { type: 'STRING', description: 'What' } }, required: ['query'] });
  assert.ok('inputAudioTranscription' in setup && 'outputAudioTranscription' in setup);
});

test('Gemini Live: its messages become the call\'s events', async () => {
  const { GeminiLive } = await import('../src/gemini-live.ts');
  const got: string[] = [];
  const live = new GeminiLive({ key: 'k', model: 'm', voice: 'v', instructions: '', tools: [], inputRate: 24000 }, {
    ready: () => got.push('ready'),
    audio: (pcm) => got.push(`audio ${pcm}`),
    interrupted: () => got.push('interrupted'),
    heard: (t) => got.push(`heard ${t}`),
    said: (t) => got.push(`said ${t}`),
    turnDone: () => got.push('done'),
    tools: (calls) => got.push(`tools ${calls.map((c) => `${c.id}:${c.name}:${JSON.stringify(c.args)}`).join(',')}`),
    closed: (r) => got.push(`closed ${r}`),
  });
  const handle = (m: Record<string, unknown>) => (live as unknown as { handle: (m: Record<string, unknown>) => void }).handle(m);
  handle({ setupComplete: {} });
  handle({ serverContent: { inputTranscription: { text: 'pon música' } } });
  handle({ toolCall: { functionCalls: [{ id: 'c1', name: 'play_music', args: { query: 'salsa' } }] } });
  handle({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'QUJD' } }] }, outputTranscription: { text: 'Pongo salsa.' } } });
  handle({ serverContent: { interrupted: true } });
  handle({ serverContent: { turnComplete: true } });
  handle({ goAway: { timeLeft: '10s' } });
  assert.deepEqual(got, ['ready', 'heard pon música', 'tools c1:play_music:{"query":"salsa"}', 'said Pongo salsa.', 'audio QUJD', 'interrupted', 'done', 'closed the session reached its time limit']);
});

test('without a Gemini key a call goes the usual way, and a quick action is asked as text', async () => {
  const { PhoneVoice } = await import('../src/phone-voice.ts');
  const sent: Array<Record<string, unknown>> = [];
  const phones = { inCall: () => true, lastActionAt: 0, list: () => [], toCall: () => undefined, notify: () => undefined, toPhone: (_id: string, m: Record<string, unknown>) => sent.push(m), toAll: () => undefined };
  const voice = new PhoneVoice({} as never, phones as never);
  const calls: Array<[string, Record<string, unknown>]> = [];
  (voice as unknown as { request: (m: string, p: Record<string, unknown>) => Promise<unknown> }).request = async (method, params) => {
    calls.push([method, params]);
    return method === 'chat.send' ? { runId: 'r1' } : {};
  };
  voice.callChanged('p1', true, 'es-ES', undefined, '¿Qué tengo hoy en el calendario?');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.find(([m]) => m === 'chat.send')?.[1].message, '¿Qué tengo hoy en el calendario?');
  assert.ok(!sent.some((m) => m.type === 'rt'));
});

test('in a realtime call a request goes to the agent at once, and its answer reaches the voice model later', async () => {
  const { PhoneVoice } = await import('../src/phone-voice.ts');
  const phones = { inCall: () => true, lastActionAt: 0, list: () => [], toCall: () => undefined, notify: () => undefined, toPhone: () => undefined, toAll: () => undefined };
  const voice = new PhoneVoice({} as never, phones as never);
  const calls: Array<[string, Record<string, unknown>]> = [];
  const told: string[] = [];
  const fake = voice as unknown as {
    request: (m: string, p: Record<string, unknown>) => Promise<unknown>;
    rt: unknown;
    runLiveTool: (name: string, args: Record<string, unknown>) => Promise<string>;
    onChat: (p: Record<string, unknown>) => void;
  };
  let history: unknown[] = [{ role: 'user', content: 'Otra cosa', __openclaw: { senderIsOwner: true } }];
  fake.request = async (method, params) => {
    calls.push([method, params]);
    if (method === 'chat.history') return { messages: history };
    return method === 'chat.send' ? { runId: 'r1' } : {};
  };
  fake.rt = { phoneId: 'p1', ready: true, streaming: true, sessionKey: 'main', transcript: [], heard: '', said: '', live: { sendText: (t: string) => told.push(t) } };
  const answer = await fake.runLiveTool('do_task', { request: 'recuérdame llamar a Ángeles a las 5' });
  assert.match(answer, /then WAIT/);
  assert.match(String(calls.find(([m]) => m === 'chat.send')?.[1].message), /recuérdame llamar a Ángeles a las 5/);
  // Something the owner asked in the chat meanwhile: the voice is told what was done, not asked to answer it.
  fake.onChat({ sessionKey: 'main', runId: 'other', state: 'final', message: { content: [{ type: 'text', text: 'Otra cosa.' }] } });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(told, ['[done meanwhile] Otra cosa.']);
  // An answer to someone else on the shared WhatsApp is not the call's business.
  told.length = 0;
  history = [{ role: 'user', content: 'Norton, ¿me ayudas?', __openclaw: { senderIsOwner: false } }];
  fake.onChat({ sessionKey: 'main', runId: 'other2', state: 'final', message: { content: [{ type: 'text', text: 'Claro, dime.' }] } });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(told, []);
  told.length = 0;
  fake.onChat({ sessionKey: 'main', runId: 'r1', state: 'final', message: { content: [{ type: 'text', text: 'Hecho: recordatorio a las **5 PM**.' }] } });
  assert.equal(told.length, 1);
  assert.match(told[0]!, /^\[result\] \(recuérdame llamar a Ángeles a las 5\) Hecho: recordatorio a las 5 PM\.\n\(This was the last thing under way/);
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

test('a message "to me" in a call goes through the agent, never to a contact with their name or from the phone', async () => {
  const { PhoneVoice } = await import('../src/phone-voice.ts');
  const sent: Array<Record<string, unknown>> = [];
  const phones = { inCall: () => true, lastActionAt: 0, command: async (_id: unknown, _cmd: string, params: Record<string, unknown>) => (sent.push(params), { ok: true }) };
  const voice = new PhoneVoice({} as never, phones as never);
  const fake = voice as unknown as { rt: unknown; ownerNotes: string; runLiveTool: (name: string, args: Record<string, unknown>) => Promise<string> };
  fake.rt = { phoneId: 'p1' };
  fake.ownerNotes = '- Name: Daver (George at home)\n- WhatsApp / teléfono: +1 (555) 010-2030\n';
  assert.match(await fake.runLiveTool('send_message', { to: 'a mí', text: 'Hola' }), /do_task/);
  assert.match(await fake.runLiveTool('send_message', { to: '+1 555 010 2030', text: 'Hola' }), /do_task/);
  assert.equal(sent.length, 0);
  await fake.runLiveTool('send_message', { to: 'Ángeles', text: 'Hola' });
  assert.equal(sent[0]!.to, 'Ángeles');
});

test('asked to hang up, the call ends after the goodbye', async () => {
  const { PhoneVoice } = await import('../src/phone-voice.ts');
  const cmds: string[] = [];
  const phones = { inCall: () => true, lastActionAt: 0, command: async (_id: unknown, cmd: string) => (cmds.push(cmd), { ok: true }) };
  const voice = new PhoneVoice({} as never, phones as never);
  const fake = voice as unknown as { rt: Record<string, unknown>; runLiveTool: (name: string, args: Record<string, unknown>) => Promise<string>; hangUp: (rt: unknown) => void };
  fake.rt = { phoneId: 'p1' };
  assert.match(await fake.runLiveTool('end_call', {}), /goodbye/);
  assert.equal(fake.rt.endAfterTurn, true);
  fake.hangUp(fake.rt);
  fake.hangUp(fake.rt);
  assert.deepEqual(cmds, ['hangup']);
  assert.match(await fake.runLiveTool('mute_mic', {}), /Muted/);
  assert.deepEqual(cmds, ['hangup', 'mute']);
});

test('the phone ringing: in a call the voice asks; otherwise the agent says who out loud', async () => {
  const { PhoneVoice } = await import('../src/phone-voice.ts');
  const cmds: Array<[string, Record<string, unknown>]> = [];
  const phones = { inCall: () => true, lastActionAt: 0, command: async (_id: unknown, cmd: string, params: Record<string, unknown>) => (cmds.push([cmd, params]), { ok: true }) };
  const voice = new PhoneVoice({} as never, phones as never);
  const told: string[] = [];
  const fake = voice as unknown as { rt: Record<string, unknown> | null; request: () => Promise<unknown>; ringing: (id: string, s: string, n: string, name: string) => void; runLiveTool: (name: string, args: Record<string, unknown>) => Promise<string> };
  fake.request = async () => ({});
  fake.rt = { phoneId: 'p1', ready: true, live: { sendText: (t: string) => told.push(t) } };
  fake.ringing('p1', 'ringing', '+17864233750', 'Ángeles');
  assert.match(told[0]!, /^\[phone\] Ángeles is calling/);
  assert.match(await fake.runLiveTool('answer_call', {}), /Answered/);
  assert.deepEqual(cmds.map(([c]) => c), ['answer']);
  fake.rt = null;
  fake.ringing('p1', 'ringing', '+13055550000', '');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(cmds[1]![0], 'say');
  assert.equal(cmds[1]![1].text, 'Te está llamando un número que no tienes guardado.');
});

test('an answer with a picture, a file, a link or a table has something to see; words alone do not', async () => {
  const { somethingToSee } = await import('../src/phone-voice.ts');
  assert.equal(somethingToSee('MEDIA:/tmp/cat.png'), true);
  assert.equal(somethingToSee('Aquí tienes: ![gato](x.png)'), true);
  assert.equal(somethingToSee('Mira https://example.com/a'), true);
  assert.equal(somethingToSee('| a | b |\n|---|---|'), true);
  assert.equal(somethingToSee('Mañana llueve por la tarde, 18 grados.'), false);
});

test('the show tool is offered in every call (the Companion screen may be open in any conversation)', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/phone-voice.ts', import.meta.url), 'utf8');
  assert.match(source, /tools: LIVE_TOOLS,/);
  assert.match(source, /1007\|not supported/);
});

test('taskKind names what a request is about', async () => {
  const { taskKind } = await import('../src/phone-voice.ts');
  assert.equal(taskKind('revisar y resumir los correos recientes'), 'mail');
  assert.equal(taskKind('Buscar el estado del tiempo de hoy en Clewiston'), 'weather');
  assert.equal(taskKind('qué tengo en el calendario mañana'), 'calendar');
  assert.equal(taskKind('busca las noticias de hoy'), 'web');
  assert.equal(taskKind('haz algo raro'), 'work');
});

test('cards: marks are read, cleaned and hidden from the voice', async () => {
  const { cardMarkIn, guessCard, withoutScreenMarks } = await import('../src/cards.ts');
  const text = 'Tienes dos correos. [[card {"kind":"mail","title":"Correos","items":[{"title":"Carrington","sub":"Estado"},"CanadaVet"],"evil":"x"}]]';
  const card = cardMarkIn(text);
  assert.equal(card?.kind, 'mail');
  assert.equal(card?.items?.length, 2);
  assert.equal((card as unknown as Record<string, unknown>).evil, undefined);
  assert.equal(withoutScreenMarks(text), 'Tienes dos correos.');
  assert.equal(speakable('Mira [[show cat]] un gato'), 'Mira un gato');
  assert.equal(cardMarkIn('[[card {not json}]]'), null);
  const weather = guessCard('Buscar el tiempo de hoy en Clewiston, Florida', 'weather', 'Hoy en Clewiston hace sol con 27 grados y poco viento por la tarde.');
  assert.equal(weather?.kind, 'weather');
  assert.equal(weather?.temp, 27);
  assert.equal(weather?.sky, 'sun');
  assert.equal(guessCard('hola', 'work', 'Vale.'), null);
  const list = guessCard('noticias de hoy', 'web', 'Primera noticia importante. Segunda noticia del día. Tercera noticia final.');
  assert.equal(list?.kind, 'list');
});

test('video cards: YouTube links become an id that plays on the screen', async () => {
  const { cardMarkIn, guessCard, youtubeId } = await import('../src/cards.ts');
  assert.equal(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'), 'dQw4w9WgXcQ');
  assert.equal(youtubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youtubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(youtubeId('https://example.com/watch?v=dQw4w9WgXcQ'), '');
  assert.equal(cardMarkIn('[[card {"kind":"video","title":"Gatos","url":"https://youtu.be/dQw4w9WgXcQ"}]]')?.video, 'dQw4w9WgXcQ');
  assert.equal(cardMarkIn('[[card {"kind":"video","url":"https://evil.example/x"}]]'), null);
  assert.equal(guessCard('pon un vídeo de gatos', 'web', 'Aquí tienes uno muy divertido: https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.kind, 'video');
});

test('chat cards: messages from WhatsApp', async () => {
  const { cardMarkIn, guessCard } = await import('../src/cards.ts');
  assert.equal(cardMarkIn('[[card {"kind":"chat","title":"WhatsApp","items":[{"title":"Ángeles","sub":"¿Vienes a cenar?"}]}]]')?.kind, 'chat');
  assert.equal(guessCard('lee mis mensajes de WhatsApp', 'message', 'Ángeles te pregunta si vienes a cenar. Davito mandó una foto. Victor dice que llega tarde.')?.kind, 'chat');
});

test('game cards: options cleaned, answer kept', async () => {
  const { cleanCard } = await import('../src/cards.ts');
  const card = cleanCard({ kind: 'game', title: '¿Dónde está el gato?', options: ['cat', 'dog', ' lion ', 7], answer: 'cat' });
  assert.deepEqual(card?.options, ['cat', 'dog', 'lion']);
  assert.equal(card?.answer, 'cat');
  assert.equal(cleanCard({ kind: 'game', options: ['cat'] }), null);
});

test('child safe: games and stories yes, the owner\'s things no', async () => {
  const { childSafe } = await import('../src/phone-voice.ts');
  assert.equal(childSafe('cuéntame un cuento de dinosaurios'), true);
  assert.equal(childSafe('busca fotos de gatitos'), true);
  assert.equal(childSafe('lee mis correos'), false);
  assert.equal(childSafe('compra un juguete en Amazon'), false);
  assert.equal(childSafe('mira mis mensajes de WhatsApp'), false);
});

test('screen marks: clear and background, cleaned, and hidden from speech', async () => {
  const { screenMarksIn, withoutScreenMarks } = await import('../src/cards.ts');
  const text = 'Listo. [[screen clear]] Y ahora [[screen background stars purple <b>pink</b>]] [[screen rm -rf]]';
  assert.deepEqual(screenMarksIn(text), ['clear', 'background stars purple b pink b']);
  assert.equal(withoutScreenMarks(text), 'Listo. Y ahora');
});

test('a call stuck on listening: told the owner finished, then the voice session is renewed', async () => {
  const { PhoneVoice } = await import('../src/phone-voice.ts');
  const phones = { inCall: () => true, lastActionAt: 0, list: () => [], toCall: () => undefined, notify: () => undefined, toPhone: () => undefined, toAll: () => undefined };
  const voice = new PhoneVoice({} as never, phones as never);
  const t0 = 1_000_000;
  const rt = { phoneId: 'p1', ready: true, streaming: true, sessionKey: 'main', transcript: [], heard: 'oye, ¿qué tiempo hace?', said: '', lastHeardAt: t0, modelAt: t0 - 5_000, live: {} } as never;
  const step = (now: number) => voice.stallStep(rt, now);
  assert.equal(step(t0 + 1_000), '');
  assert.equal(step(t0 + 3_000), 'nudge');
  assert.equal(step(t0 + 6_000), '');
  assert.equal(step(t0 + 10_500), 'renew');
  // It answered: all is well again.
  const fine = { ...(rt as object), nudgedAt: 0, modelAt: t0 + 500 } as never;
  assert.equal(voice.stallStep(fine, t0 + 20_000), '');
  // A tool still at work is not a hang.
  const working = { ...(rt as object), nudgedAt: 0, toolsOut: 1 } as never;
  assert.equal(voice.stallStep(working, t0 + 20_000), '');
});

test('notes wait for the end of the owner\'s sentence (who is in front too)', async () => {
  const { PhoneVoice } = await import('../src/phone-voice.ts');
  const phones = { inCall: () => true, lastActionAt: 0, list: () => [], toCall: () => undefined, notify: () => undefined, toPhone: () => undefined, toAll: () => undefined };
  const voice = new PhoneVoice({} as never, phones as never);
  const told: string[] = [];
  const rt = { phoneId: 'p1', ready: true, streaming: true, sessionKey: 'main', transcript: [], heard: 'pon la música de', said: '', lastHeardAt: Date.now(), live: { sendText: (t: string) => told.push(t) } };
  (voice as unknown as { rt: unknown }).rt = rt;
  voice.whoChanged('George', false);
  assert.deepEqual(told, []);
  // Their turn ends: the note goes then.
  rt.heard = '';
  (voice as unknown as { flushTold: (r: unknown) => void }).flushTold(rt);
  assert.equal(told.length, 1);
  assert.match(told[0]!, /George is in front of the phone now/);
  // Someone stepping away is not told at all.
  voice.whoChanged('', false);
  assert.equal(told.length, 1);
});

test('"press play" with nothing named is the phone\'s own play, never a task for the agent', async () => {
  const { JUST_PLAY } = await import('../src/phone-voice.ts');
  for (const said of ['reproduce lo que está', 'Reproduce lo que está.', 'dale play', 'press play', 'play what is there', 'reproduce la música', 'reproduce lo que está en YouTube Music', 'reproduce el vídeo']) assert.ok(JUST_PLAY.test(said), said);
  for (const said of ['reproduce a Juan Luis Guerra', 'play salsa', 'busca un vídeo de gatos', 'sigue buscando el correo', 'sigue']) assert.ok(!JUST_PLAY.test(said), said);
});

void test('a turn that only says again what it just said is caught; a new one is not', async () => {
  const { repeatOf } = await import('../src/phone-voice.ts');
  const before = '¡Mira, aquí tienes un perro muy simpático! ¿Quieres ver otro animal?';
  assert.equal(repeatOf('¡Mira, aquí tienes', before), 'unsure');
  assert.equal(repeatOf('Mira, aquí tienes un perro', before), 'repeat');
  assert.equal(repeatOf('Ahora te enseño un gato', before), 'new');
  assert.equal(repeatOf('Mira', before, true), 'repeat');
  assert.equal(repeatOf('Vale', before, true), 'new');
  assert.equal(repeatOf('', before), 'unsure');
});

void test('a promise to do something is caught, so it is never left undone', async () => {
  const { promisedToDo } = await import('../src/phone-voice.ts');
  assert.ok(promisedToDo('Entendido, George. Comenzaré ahora mismo con Dharma número uno.'));
  assert.ok(promisedToDo("Sure, I'll schedule it for 4:30."));
  assert.ok(!promisedToDo('Hoy es lunes y hace sol.'));
});
