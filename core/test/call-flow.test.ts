/**
 * Whole calls, simulated: a fake realtime voice (Gemini Live), a fake phone and a fake engine
 * drive the real PhoneVoice through what the owner does on the animated screen. Each test is one
 * thing that went wrong in a real call; together they keep the call's flow in step: one call, one
 * voice, one conversation, nothing lost and nothing said twice.
 */
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { PhoneVoice } from '../src/phone-voice.ts';

type Raw = Record<string, unknown>;

class FakeLive {
  readonly sent: string[] = [];
  readonly answers: Array<{ id: string; name: string; result: string }> = [];
  closed = false;
  readonly options: { instructions: string; resume?: string };
  readonly on: {
    ready(): void;
    closed(reason: string): void;
    tools(calls: Array<{ id: string; name: string; args: Raw }>): void;
    heard(text: string): void;
    said(text: string): void;
    turnDone(): void;
  };
  constructor(options: FakeLive['options'], on: FakeLive['on']) {
    this.options = options;
    this.on = on;
  }
  open(): void {}
  close(): void {
    this.closed = true;
  }
  sendText(text: string): void {
    this.sent.push(text);
  }
  sendAudio(): void {}
  endOfSpeech(): void {}
  answerTools(responses: Array<{ id: string; name: string; result: string }>): void {
    this.answers.push(...responses);
  }
}

/** Lets every pending promise (and the work they start) run. */
async function settle(): Promise<void> {
  // setImmediate is never mocked here: each round lets all promise chains started so far run.
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
}

function simulate() {
  const lives: FakeLive[] = [];
  const toPhone: Raw[] = [];
  const toCall: Raw[] = [];
  const notes: Raw[] = [];
  const commands: Array<[string, Raw]> = [];
  const requests: Array<[string, Raw]> = [];
  let callOn = false;
  let runs = 0;
  let voice!: PhoneVoice;
  const phones = {
    inCall: () => callOn,
    lastActionAt: 0,
    list: () => [],
    toCall: (m: Raw) => toCall.push(m),
    notify: (m: Raw) => notes.push(m),
    toPhone: (_id: string, m: Raw) => toPhone.push(m),
    toAll: (m: Raw) => toPhone.push(m),
    command: async (_id: string | undefined, cmd: string, args: Raw = {}) => {
      commands.push([cmd, args]);
      // The phone hangs up as asked, and says so.
      if (cmd === 'hangup' && callOn) {
        callOn = false;
        voice.callChanged('p1', false, 'es-ES');
      }
      return { ok: true };
    },
  };
  voice = new PhoneVoice({} as never, phones as never, () => 'Norton');
  voice.liveKey = () => 'test-key';
  voice.liveModel = async () => 'models/test';
  voice.openLive = ((options: FakeLive['options'], on: FakeLive['on']) => {
    const live = new FakeLive(options, on);
    lives.push(live);
    return live;
  }) as never;
  (voice as unknown as { request: (m: string, p: Raw) => Promise<unknown> }).request = async (method, params) => {
    requests.push([method, params]);
    if (method === 'chat.send') return { runId: `run${++runs}` };
    if (method === 'chat.history') return { messages: [{ role: 'user', content: 'hola', __openclaw: { senderIsOwner: true } }] };
    if (method === 'sessions.list') return { sessions: [] };
    return {};
  };
  const live = () => lives[lives.length - 1]!;
  return {
    voice,
    lives,
    live,
    toPhone,
    toCall,
    notes,
    commands,
    requests,
    get callOn() {
      return callOn;
    },
    /** The owner starts a call from the phone (a conversation and a first request, as the screen sends them). */
    async call(session?: string, ask?: string) {
      callOn = true;
      voice.callChanged('p1', true, 'es-ES', session, ask);
      await settle();
      live().on.ready();
      voice.audioFromPhone('p1', 'AAAA');
      await settle();
    },
    /** The voice model asks for a tool and gets its answer. */
    async tool(name: string, args: Raw) {
      const at = live();
      at.on.tools([{ id: `t${at.answers.length + 1}`, name, args }]);
      await settle();
      return at.answers[at.answers.length - 1]?.result ?? '';
    },
  };
}

test('call flow: on the animated screen, what the voice shows reaches the phone, and its buttons reach the voice', async () => {
  const s = simulate();
  s.voice.viewChanged('companion');
  await s.call('faro-mode-companion');
  assert.equal(s.lives.length, 1);
  // Told it may draw on the screen, and how stories and games use it.
  assert.match(s.live().options.instructions, /animated screen open/);
  assert.match(await s.tool('show', { thing: 'gato' }), /shown/);
  assert.deepEqual(s.toPhone.find((m) => m.type === 'show'), { type: 'show', thing: 'cat', color: '', text: '', count: 1 });
  // A big button: the same voice gets it as the owner's words (never the written chat).
  assert.equal(s.voice.said("Let's play with animals"), true);
  assert.equal(s.live().sent.at(-1), "Let's play with animals");
  assert.ok(!s.requests.some(([m, p]) => m === 'chat.send' && p.message === "Let's play with animals"));
});

test('call flow: a game card touched gets a spoken answer (the voice is never told to ignore it)', async () => {
  const s = simulate();
  s.voice.viewChanged('companion');
  await s.call('faro-mode-companion');
  await s.tool('game', { question: '¿Cuál es el gato?', options: 'cat, dog, rabbit', answer: 'cat' });
  assert.equal(s.voice.tapped('cat (right)'), true);
  assert.equal(s.live().sent.at(-1), '[tapped] cat (right)');
  assert.match(s.live().options.instructions, /\[tapped\][^.]*always gets your spoken answer/);
  assert.doesNotMatch(s.live().options.instructions, /never answer them\./);
});

test('call flow: the phone asking for a call during the call keeps the same voice (no fresh one that forgot the game)', async () => {
  const s = simulate();
  await s.call('faro-mode-companion');
  s.voice.callChanged('p1', true, 'es-ES', 'faro-mode-companion', 'Juguemos a los animales');
  await settle();
  assert.equal(s.lives.length, 1);
  assert.equal(s.live().closed, false);
  assert.equal(s.live().sent.at(-1), 'Juguemos a los animales');
  // The phone's line coming back (no conversation, no request) changes nothing either.
  s.voice.callChanged('p1', true, 'es-ES');
  await settle();
  assert.equal(s.lives.length, 1);
});

test('call flow: Faro pointing the call elsewhere during a call does not restart it; a mode the owner picks does', async () => {
  const s = simulate();
  await s.call('faro-mode-companion');
  // The call button or a screen opening says "main": the call stays where it is.
  s.voice.chooseSession('main');
  await settle();
  assert.equal(s.lives.length, 1);
  assert.equal(s.live().closed, false);
  // The owner picks the therapist mode: the call moves there, with that role at the top.
  s.voice.chooseSession('faro-mode-therapist', true);
  await settle();
  assert.equal(s.lives.length, 2);
  assert.equal(s.lives[0]!.closed, true);
  const role = /# Your role in this call: the mode (.+)/.exec(s.live().options.instructions);
  assert.ok(role, s.live().options.instructions.slice(0, 600));
  assert.match(role[1]!, /terap|therap/i);
});

test('call flow: Google renewing the session keeps one voice, and answers meanwhile wait for it', async () => {
  const s = simulate();
  const clock = mock.timers;
  clock.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 });
  try {
    await s.call();
    // Long calls: Google closes every several minutes; spaced renewals never give up, even when the
    // phone sends no sound for a while after one (its microphone resting during work, or muted).
    for (let i = 0; i < 6; i++) {
      // The owner and the voice keep talking (a real long call), so it never goes quiet.
      for (let k = 0; k < 4; k++) {
        clock.tick(25_000);
        s.live().on.heard('y luego qué pasó');
        s.live().on.said('Pues entonces…');
        s.live().on.turnDone();
      }
      s.live().on.closed('closed 1011 Internal error occurred.');
      await settle();
      s.live().on.ready();
      await settle();
    }
    assert.equal(s.lives.length, 7, s.voice.seen.callLog.join('\n'));
    assert.equal(s.callOn, true);
    assert.ok(!s.notes.length);
    // An answer from the agent between two sessions: never read out by the server's voice.
    await (s.voice as unknown as { closeRealtime(reopen: boolean): Promise<string[]> }).closeRealtime(true);
    (s.voice as unknown as { onChat(p: Raw): void }).onChat({ sessionKey: 'main', runId: 'x', state: 'final', message: { content: [{ type: 'text', text: 'Ya está el recordatorio.' }] } });
    await settle();
    assert.equal(s.toCall.length, 0);
  } finally {
    clock.reset();
  }
});

test('call flow: a voice that keeps failing ends the call with a notice, never a second voice', async () => {
  const s = simulate();
  await s.call();
  for (let i = 0; i < 4; i++) {
    s.live().on.closed('closed 1011 Internal error occurred.');
    await settle();
    if (s.callOn) s.live().on.ready();
    await settle();
  }
  assert.equal(s.callOn, false);
  assert.ok(s.commands.some(([cmd]) => cmd === 'hangup'));
  assert.match(String(s.notes[0]?.body), /Se cortó la voz/);
  assert.equal(s.toCall.length, 0);
  assert.ok(!s.toPhone.some((m) => m.type === 'rt' && m.on === false && s.callOn));
});

test('call flow: a button pressed while the voice reconnects is said by the next session', async () => {
  const s = simulate();
  await s.call();
  s.live().on.heard('vamos a jugar');
  s.live().on.said('¡Vale! ¿A qué jugamos?');
  s.live().on.turnDone();
  s.live().on.closed('closed 1011 Internal error occurred.');
  // Pressed right then: kept, not sent to the written chat.
  assert.equal(s.voice.said('Cuéntame un cuento'), true);
  await settle();
  s.live().on.ready();
  await settle();
  // The new session hears the call so far first, then the button: the thread is not lost.
  const opening = s.live().sent[0] ?? '';
  assert.match(opening, /^\[call so far\][\s\S]*A qué jugamos[\s\S]*Cuéntame un cuento/);
  assert.ok(!s.requests.some(([m, p]) => m === 'chat.send' && String(p.message).includes('cuento')));
});

test('call flow: quiet on the animated screen does not hang up a game; on the road it steps aside', async () => {
  const clock = mock.timers;
  clock.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 5_000_000 });
  try {
    const s = simulate();
    s.voice.viewChanged('companion');
    await s.call('faro-mode-companion');
    clock.tick(70_000);
    await settle();
    assert.ok(!s.commands.some(([cmd]) => cmd === 'hangup'));
    const road = simulate();
    road.voice.viewChanged('car');
    await road.call();
    clock.tick(70_000);
    await settle();
    // Standby: the voice says nothing more and the call ends by itself after its turn.
    assert.ok(road.live().sent.length >= 1);
  } finally {
    clock.reset();
  }
});

test('call flow: "stop" really stops, and the late answer is never told', async () => {
  const s = simulate();
  await s.call();
  assert.match(await s.tool('do_task', { request: 'mira mi correo' }), /WAIT/);
  assert.match(await s.tool('stop_task', {}), /stopped/);
  assert.ok(s.requests.some(([m]) => m === 'chat.abort'));
  const told = s.live().sent.length;
  (s.voice as unknown as { onChat(p: Raw): void }).onChat({ sessionKey: 'main', runId: 'run1', state: 'final', message: { content: [{ type: 'text', text: 'Tienes 3 correos.' }] } });
  await settle();
  assert.equal(s.live().sent.length, told);
});

test('call flow: calling again a few minutes later picks up the thread (the story, the game)', async () => {
  const s = simulate();
  s.voice.viewChanged('companion');
  await s.call('faro-mode-companion');
  s.live().on.heard('cuéntame un cuento de un dragón');
  s.live().on.said('Había una vez un dragón llamado Lúa…');
  s.live().on.turnDone();
  // Quiet for a while: the call stepped aside; the owner calls again.
  await s.tool('end_call', {});
  s.live().on.said('Hasta luego');
  s.live().on.turnDone();
  await settle();
  assert.equal(s.callOn, false);
  await s.call('faro-mode-companion');
  assert.equal(s.lives.length, 2);
  const opening = s.live().sent[0] ?? '';
  assert.match(opening, /called you again/);
  assert.match(opening, /dragón llamado Lúa/);
  // A different conversation (another mode) starts fresh.
  await s.tool('end_call', {});
  s.live().on.said('Adiós');
  s.live().on.turnDone();
  await settle();
  await s.call('faro-mode-therapist');
  assert.doesNotMatch(s.live().sent[0] ?? '', /called you again/);
});

test('call flow: a renewed session that never opens ends the call; it never goes on in another voice', async () => {
  const clock = mock.timers;
  clock.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 9_000_000 });
  try {
    const s = simulate();
    await s.call();
    s.live().on.closed('closed 1011 Internal error occurred.');
    await settle();
    // The new session never says it is ready.
    clock.tick(13_000);
    await settle();
    assert.equal(s.callOn, false);
    assert.match(String(s.notes[0]?.body), /Se cortó la voz/);
    assert.equal(s.toCall.length, 0);
  } finally {
    clock.reset();
  }
});

test('call flow: the phone asking again while the voice is still connecting does not open a second session', async () => {
  const s = simulate();
  s.voice.callChanged('p1', true, 'es-ES', 'faro-mode-companion');
  await settle();
  // Not ready yet, and the phone says "call" again with a button's request.
  s.voice.callChanged('p1', true, 'es-ES', 'faro-mode-companion', 'Cuéntame un cuento');
  await settle();
  assert.equal(s.lives.length, 1);
  s.live().on.ready();
  await settle();
  assert.ok(s.live().sent.some((t) => t.includes('Cuéntame un cuento')));
});
