import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CallTurns, type TurnEvents, type TurnStream } from '../src/turns.ts';

/** A detector driven by the test, and a clock. */
function setup() {
  let events: TurnEvents | null = null;
  const agent: boolean[] = [];
  const stream: TurnStream = { feed: () => undefined, agent: (on) => agent.push(on), close: () => undefined };
  const service = { open: (on: TurnEvents) => ((events = on), stream) };
  let now = 1_000;
  const out = { voice: [] as string[], phone: [] as string[], ends: 0, log: [] as string[] };
  const turns = new CallTurns(
    { toVoice: (p) => out.voice.push(p), endOfSpeech: () => out.ends++, toPhone: (p) => out.phone.push(p), log: (l) => out.log.push(l), now: () => now },
    service,
  );
  return { turns, out, agent, detector: () => events!, tick: (ms: number) => (now += ms) };
}

/** `ms` of 24 kHz sound, filled with `value`. */
const pcm = (ms: number, value = 1) => Buffer.alloc(ms * 48, value).toString('base64');

void test('a finished phrase closes the turn at once; when the voice answers first nothing is sent', () => {
  const { turns, out, detector, tick } = setup();
  detector().start(400);
  tick(1500);
  detector().end({ why: 'model', p: 0.9, silence: 220 });
  assert.equal(out.ends, 0, 'the voice decides the end itself');
  tick(500);
  turns.fromVoice(pcm(100));
  assert.ok(out.log.some((l) => l.includes('answered 500 ms later')));
  // Next turn: the voice answers before the detector decides; then the end is not sent.
  turns.voiceTurnDone();
  tick(3000);
  detector().start(400);
  tick(800);
  turns.fromVoice(pcm(100));
  detector().end({ why: 'silence', silence: 2000 });
  assert.equal(out.ends, 0, 'it already answered');
  // A long silence with no answer: the voice is nudged.
  turns.voiceTurnDone();
  tick(3000);
  detector().start(300);
  tick(1000);
  detector().end({ why: 'silence', silence: 1600 });
  assert.equal(out.ends, 1);
});

void test('a cough over the agent: the voice never hears it and the phone plays the rest of the answer', () => {
  const { turns, out, agent, detector, tick } = setup();
  turns.fromVoice(pcm(2000, 7)); // two seconds of answer sent to the phone
  tick(500); // half a second played
  turns.phoneCut();
  assert.deepEqual(agent, [true]);
  turns.fromPhone(pcm(100, 9));
  assert.equal(Buffer.from(out.voice.at(-1)!, 'base64')[0], 0, 'the voice hears silence while held');
  turns.fromVoice(pcm(100, 5)); // more answer arrives meanwhile: held too
  const before = out.phone.length;
  detector().short(250);
  const replay = out.phone.slice(before).map((p) => Buffer.from(p, 'base64'));
  const ms = replay.reduce((n, b) => n + b.length / 48, 0);
  assert.equal(Math.round(ms), 1500 + 400 + 100, 'what was left, a little before it, and what came meanwhile');
  assert.equal(replay.at(-1)![0], 5);
  assert.deepEqual(agent, [true, false]);
  assert.equal(turns.stats.resumed, 1);
});

void test('a real interruption: what was held reaches the voice, and the old answer is not played', () => {
  const { turns, out, detector, tick } = setup();
  turns.fromVoice(pcm(2000));
  tick(300);
  turns.phoneCut();
  turns.fromPhone(pcm(100, 9));
  turns.fromPhone(pcm(100, 9));
  detector().start(500);
  const sent = out.voice.slice(-2).map((p) => Buffer.from(p, 'base64')[0]);
  assert.deepEqual(sent, [9, 9]);
  const played = out.phone.length;
  turns.fromVoice(pcm(100)); // the rest of the old answer, before the voice stops
  assert.equal(out.phone.length, played);
  turns.voiceInterrupted();
  turns.fromVoice(pcm(100)); // its new answer is played
  assert.equal(out.phone.length, played + 1);
  assert.equal(turns.stats.interrupted, 1);
});

void test('without a detector everything passes straight through', () => {
  const out: string[] = [];
  const turns = new CallTurns({ toVoice: (p) => out.push(`v${p}`), endOfSpeech: () => undefined, toPhone: (p) => out.push(`p${p}`), log: () => undefined }, null);
  assert.equal(turns.active, false);
  turns.fromVoice('AAAA');
  turns.phoneCut();
  turns.fromPhone('BBBB');
  assert.deepEqual(out, ['pAAAA', 'vBBBB']);
});

void test('the animated screen draws the things a story names, not loose words', async () => {
  const { thingsSaid } = await import('../src/modes.ts');
  assert.deepEqual(thingsSaid('Había una vez un gato y un perrito, y todo el mundo llegó a tiempo.'), ['cat', 'dog']);
  assert.deepEqual(thingsSaid('Two dolphins met a fox. I am happy!'), ['dolphin', 'fox']);
});

void test('the screen draws a sentence only when it names one thing, and with its colour and number', async () => {
  const { specSaid } = await import('../src/modes.ts');
  assert.deepEqual(specSaid('¡Mira, tres estrellas rojas!'), { thing: 'star', color: 'red', count: 3 });
  assert.deepEqual(specSaid('Look, two blue fish!'), { thing: 'fish', color: 'blue', count: 2 });
  assert.deepEqual(specSaid('Había una vez un gato.'), { thing: 'cat', color: '', count: 1 });
  assert.equal(specSaid('¿Es un gato o un perro?'), null, 'a question draws nothing');
  assert.equal(specSaid('Un perro y un gato jugaban.'), null, 'two things: nothing (a list of options)');
  assert.equal(specSaid('Aquí tienes un círculo.'), null, 'a shape without its colour: nothing (it could be quizzing the colour)');
  assert.equal(specSaid('Vamos a jugar con colores y formas.'), null);
});

void test('it notices when the voice promises to check something', async () => {
  const { promisedToCheck } = await import('../src/phone-voice.ts');
  for (const s of ['Dame un momento, lo reviso.', 'Vale, voy a revisar tus pendientes.', 'Let me check that for you.', 'Un momento.']) assert.equal(promisedToCheck(s), true, s);
  for (const s of ['Hoy tienes dos reuniones.', 'Claro, aquí tienes un gato.']) assert.equal(promisedToCheck(s), false, s);
});

void test('in a story a sentence naming several things draws the first', async () => {
  const { specSaid } = await import('../src/modes.ts');
  assert.deepEqual(specSaid('Un perro y un gato jugaban en el jardín.', true), { thing: 'dog', color: '', count: 1 });
  assert.equal(specSaid('¿Es un gato o un perro?', true), null);
});
