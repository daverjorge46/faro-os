import { randomBytes } from 'node:crypto';
import { isSilentReply, withoutVoiceTags } from './voice-tags.ts';
import { MODES, modeAskedFor, modeMemoryPath, modeOpening, modeSession, modeOfSession } from './modes.ts';
import type { Mode } from './modes.ts';
import { WebSocket } from 'ws';
import type { Config } from './config.ts';
import { identityHeaders } from './proxy.ts';
import type { PhoneChannel } from './phone.ts';

/**
 * Talking with the agent while it uses the phone.
 *
 * When the agent opens another app, Faro (a web page) goes to the background and the
 * phone cuts its microphone and connection. So the conversation moves to Faro Phone's
 * bubble: what the owner says there is sent to the agent as a chat message, and the
 * agent's replies are shown and read aloud on the phone, without relying on the agent
 * to remember to use `say`.
 */

const ACTIVE_MS = 5 * 60_000;
const MAX_SPOKEN = 700;

type Raw = Record<string, unknown>;

/** Plain words for the voice: no Markdown, code or links read out symbol by symbol. */
export function speakable(text: string): string {
  let out = withoutVoiceTags(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_~>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (out.length > MAX_SPOKEN) {
    const cut = out.slice(0, MAX_SPOKEN);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    out = end > MAX_SPOKEN / 2 ? cut.slice(0, end + 1) : `${cut}…`;
  }
  return out;
}

/** Spanish or English, so the phone reads with the right voice; '' when unsure. */
export function languageOf(text: string): string {
  const lower = ` ${text.toLowerCase()} `;
  const es = (lower.match(/[áéíóúñ¿¡]/g)?.length ?? 0) + (lower.match(/ (el|la|los|las|que|de|del|y|en|para|con|por|tu|está|ya|pero|una|un) /g)?.length ?? 0);
  const en = lower.match(/ (the|and|you|your|is|are|to|of|it|this|that|with|for|i) /g)?.length ?? 0;
  if (es >= 3 && es > en) return 'es-ES';
  if (en >= 3 && en > es) return 'en-US';
  return '';
}

export function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => (part && typeof part === 'object' && (part as Raw).type === 'text' && typeof (part as Raw).text === 'string' ? ((part as Raw).text as string) : '')).join('');
}

export class PhoneVoice {
  private ws: WebSocket | undefined;
  private seq = 0;
  private attempt = 0;
  private stopped = false;
  private retry: NodeJS.Timeout | undefined;
  private readonly pending = new Map<string, { resolve(v: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
  /** The conversation the owner last talked in from the phone, or saw the agent answer in. */
  private sessionKey = 'main';
  private askedAt = 0;
  private lastFinalAt = 0;
  /** For the owner's diagnostics: whether the agent's answers are being heard here. */
  readonly seen = { connected: false, chatEvents: 0, finals: 0, lastFinalAt: 0, lastError: '', lastSpeech: '', realtime: '', turns: [] as Turn[] };
  /** The turn of the call now running: when each step happened, to see where the seconds go. */
  private turn: Turn | null = null;
  private readonly config: Config;
  private readonly phones: PhoneChannel;
  private readonly agentName: () => string;

  constructor(config: Config, phones: PhoneChannel, agentName: () => string = () => 'Faro') {
    this.config = config;
    this.phones = phones;
    this.agentName = agentName;
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    this.ws?.close();
    this.ws = undefined;
  }

  /** What the owner said in the bubble, sent to the agent as their own chat message. */
  async ask(text: string, heardMs = 0): Promise<void> {
    let message = text.trim().slice(0, 4000);
    if (!message) throw new Error('nothing to send');
    // "Modo picante", "sal del modo": the call moves to that mode's conversation, or back.
    const asked = modeAskedFor(message);
    if (asked !== undefined) return this.switchMode(asked, message);
    const inCall = this.phones.inCall();
    // In a call the owner kept talking before the answer was over: the agent stops that answer
    // and gives one answer to everything said, instead of answering the old phrase first and
    // the new one after it (where the talk got out of step).
    if (inCall) message = await this.supersede(message);
    this.askedAt = Date.now();
    if (inCall) {
      this.turn = { at: this.askedAt, heard: heardMs, sent: 0, firstWords: 0, firstVoice: 0, done: 0 };
      this.seen.turns = [this.turn, ...this.seen.turns].slice(0, 12);
    }
    const turn = this.turn;
    const said = message;
    // Talking wants quick answers: light thinking for what the owner says on the phone.
    const sending = this.request('chat.send', { sessionKey: this.sessionKey, message, deliver: false, thinking: 'low', idempotencyKey: randomBytes(12).toString('hex') }) as Promise<{ runId?: string } | undefined>;
    if (inCall) this.running = { said, runId: '', sending, turn };
    const reply = await sending;
    if (this.running?.sending === sending && typeof reply?.runId === 'string') this.running.runId = reply.runId;
    if (turn) turn.sent = Date.now() - turn.at;
  }

  /** The answer of the call being written or spoken now (until it is over). */
  private running: { said: string; runId: string; sending: Promise<unknown>; turn: Turn | null } | null = null;
  /** Answers the owner talked over: what is left of them is not spoken. */
  private readonly dropped = new Set<string>();

  /**
   * The owner spoke again while the last answer was still coming. Unless the agent is busy
   * doing something on the phone for them (then "ok" must not stop it), that answer is stopped.
   * If none of it was heard yet, the new phrase goes with the one before it, so the agent
   * answers both at once.
   */
  private async supersede(message: string): Promise<string> {
    const previous = this.running;
    if (!previous || previous.turn?.done) return message;
    if (Date.now() - (previous.turn?.at ?? 0) > 90_000) return message;
    if (this.phones.lastActionAt > (previous.turn?.at ?? Date.now())) return message;
    await previous.sending.catch(() => undefined);
    if (previous.turn?.done) return message;
    this.running = null;
    if (previous.runId) this.dropped.add(previous.runId);
    if (this.stream.runId && (!previous.runId || this.stream.runId === previous.runId)) this.dropped.add(this.stream.runId);
    if (this.dropped.size > 20) this.dropped.delete(this.dropped.values().next().value as string);
    if (previous.turn) previous.turn.done = -1;
    await this.request('chat.abort', { sessionKey: this.sessionKey, ...(previous.runId ? { runId: previous.runId } : {}) }, 5000).catch(() => undefined);
    if (previous.turn?.firstVoice) return message;
    // Nothing heard yet: one question. The earlier phrase is already in the conversation as
    // the owner's message; it is repeated only if the conversation did not keep it.
    const kept = await this.lastOwnerMessage().catch(() => '');
    return kept.trim() === previous.said.trim() ? message : `${previous.said} ${message}`.slice(0, 4000);
  }

  private async lastOwnerMessage(): Promise<string> {
    const history = (await this.request('chat.history', { sessionKey: this.sessionKey, limit: 6 }, 4000)) as { messages?: Raw[] };
    const mine = (history.messages ?? []).filter((m) => m.role === 'user');
    return textOf(mine[mine.length - 1]?.content);
  }

  /** Whether replies should go to the phone: the owner is using it with the agent right now. */
  private active(): boolean {
    const now = Date.now();
    const used = Math.max(this.askedAt, ...this.phones.list().map((p) => p.lastCommandAt ?? 0));
    return this.phones.list().length > 0 && now - used < ACTIVE_MS;
  }

  private open(): void {
    if (this.stopped) return;
    const ws = new WebSocket(this.config.engineUrl, {
      // A loopback client address reads to the engine as a direct local connection, which trusted-proxy
      // mode refuses (403); this side of Faro speaks for the owner from a documentation address.
      headers: { origin: this.config.origin, ...identityHeaders(this.config, '192.0.2.1') },
    });
    this.ws = ws;
    ws.on('open', () => {
      this.request('connect', {
        minProtocol: 3,
        maxProtocol: 9,
        client: { id: 'openclaw-control-ui', version: '2.0.0', platform: 'node', mode: 'ui' },
        role: 'operator',
        // The owner's own scopes (as Faro's chat has): the voice itself (tts.speak) needs them.
        scopes: ['operator.read', 'operator.write', 'operator.admin'],
        caps: ['chat', 'messages', 'sessions'],
        userAgent: 'faro-os phone voice',
      })
        .then(() => {
          this.attempt = 0;
          this.seen.connected = true;
          return this.request('sessions.subscribe', {}).catch(() => undefined);
        })
        .catch((error: unknown) => {
          this.seen.lastError = `connect: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200);
          ws.close();
        });
    });
    ws.on('unexpected-response', (_req, res) => {
      this.seen.lastError = `http ${res.statusCode}`;
    });
    ws.on('message', (data) => {
      let frame: Raw;
      try {
        frame = JSON.parse(data.toString('utf8')) as Raw;
      } catch {
        return;
      }
      if (frame.type === 'res' && typeof frame.id === 'string') {
        const waiting = this.pending.get(frame.id);
        if (!waiting) return;
        this.pending.delete(frame.id);
        clearTimeout(waiting.timer);
        if (frame.ok) waiting.resolve(frame.payload);
        else waiting.reject(new Error(String((frame.error as Raw | undefined)?.message ?? 'request failed')));
        return;
      }
      if (frame.type === 'event' && frame.event === 'chat') this.onChat((frame.payload ?? {}) as Raw);
      if (frame.type === 'event' && frame.event === 'talk.event') this.onTalk((frame.payload ?? {}) as Raw);
      if (frame.type === 'event' && typeof frame.event === 'string' && /^(question|exec\.approval|plugin\.approval)\.requested$/.test(frame.event)) {
        this.phones.notify({ kind: 'approval', title: this.agentName(), body: frame.event.startsWith('question') ? 'question' : 'approval' });
      }
    });
    ws.on('close', (code, reason) => {
      if (this.ws !== ws) return;
      this.seen.connected = false;
      if (code !== 1000) this.seen.lastError ||= `closed ${code} ${reason.toString().slice(0, 120)}`;
      this.ws = undefined;
      for (const waiting of this.pending.values()) {
        clearTimeout(waiting.timer);
        waiting.reject(new Error('disconnected'));
      }
      this.pending.clear();
      if (this.stopped) return;
      this.retry = setTimeout(() => this.open(), Math.min(30_000, 1000 * 2 ** this.attempt++));
      this.retry.unref();
    });
    ws.on('error', (error) => {
      this.seen.lastError ||= `socket: ${error.message}`.slice(0, 200);
    });
  }

  /** Into a fun mode (its conversation goes on, or starts with the mode's own memory), or back to the main one. */
  private async switchMode(mode: Mode | null, said: string): Promise<void> {
    const lang = languageOf(said).startsWith('en') ? 'en' : 'es';
    if (!mode) {
      this.sessionKey = 'main';
      await this.speakInCall(lang === 'en' ? 'Back to normal.' : 'Vuelvo al modo normal.');
      return;
    }
    const key = modeSession(mode.id);
    const list = (await this.request('sessions.list', { limit: 200 }).catch(() => ({}))) as { sessions?: Array<{ key: string }> };
    const existing = list.sessions?.find((s) => sameSession(s.key, key));
    this.sessionKey = key;
    this.askedAt = Date.now();
    if (existing) {
      const name = lang === 'en' ? mode.name.en : mode.name.es;
      await this.speakInCall(lang === 'en' ? `${name} mode.` : `Modo ${name.toLowerCase()}.`);
      return;
    }
    await this.request('sessions.patch', { key, label: `${mode.icon} ${lang === 'en' ? mode.name.en : mode.name.es}` }).catch(() => undefined);
    const file = (await this.request('sessions.files.get', { sessionKey: 'main', path: modeMemoryPath(mode.id) }).catch(() => null)) as { file?: { content?: string } } | null;
    await this.request('chat.send', { sessionKey: key, message: modeOpening(mode, lang, file?.file?.content ?? ''), deliver: false, thinking: 'low', idempotencyKey: randomBytes(12).toString('hex') });
  }

  /** A call chosen on the car screen: a mode (opened as when asked for aloud) or a conversation. */
  private async useSession(key: string): Promise<void> {
    const mode = modeOfSession(key);
    if (mode) return this.switchMode(mode, '').catch(() => undefined);
    this.setSession(sameSession(key, 'main') ? 'main' : key);
  }

  /** What the car screen lists (Android Auto): the modes, and the latest conversations. */
  async carMenu(): Promise<Record<string, unknown>> {
    const modes = MODES.map((m) => ({ key: modeSession(m.id), icon: m.icon, es: m.name.es, en: m.name.en }));
    const list = (await this.request('sessions.list', { limit: 80 }, 8000).catch(() => ({}))) as { sessions?: Raw[] };
    const conversations = (list.sessions ?? [])
      .filter((s) => typeof s.key === 'string' && s.isMain !== true && s.isBackground !== true && s.classification !== 'cron' && s.classification !== 'subagent')
      .filter((s) => !/:(cron|subagent|hook|heartbeat|openai-user)(:|$)/.test(String(s.key)) && !modeOfSession(String(s.key)))
      .sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0))
      .slice(0, 8)
      .map((s) => {
        const named = [s.label, s.displayName, s.derivedTitle].find((v) => typeof v === 'string' && v.trim()) as string | undefined;
        const at = Number(s.createdAt ?? s.updatedAt ?? 0);
        return { key: String(s.key).replace(/^agent:[^:]+:/, ''), title: named?.trim().slice(0, 60) ?? '', at };
      });
    return { modes, conversations };
  }

  /** The conversation the phone talks to: the main one, or the one open in Faro when its call button was pressed (a mode's too). */
  setSession(key: string): void {
    this.sessionKey = key;
  }

  private onChat(payload: Raw): void {
    const key = typeof payload.sessionKey === 'string' ? payload.sessionKey : '';
    // Scheduled jobs and helpers run in conversations of their own: the call is not theirs.
    if (/:(cron|subagent|hook|heartbeat)(:|$)/.test(key)) return;
    // Another conversation than the one the phone talks to (a mode left open in another window...).
    if (key && !sameSession(key, this.sessionKey)) return;
    if (key) this.sessionKey = key;
    const finished = payload.state === 'final' || payload.state === 'error' || payload.state === 'aborted';
    // The agent finished: a notification on the phone (shown only when Faro is not on screen).
    if (payload.state === 'final' && !this.phones.inCall()) {
      const said = speakable(textOf((payload.message as Raw | undefined)?.content));
      if (said) this.phones.notify({ kind: 'done', title: this.agentName(), body: said.slice(0, 240) });
    }
    this.seen.chatEvents++;
    if (finished) {
      this.seen.finals++;
      this.seen.lastFinalAt = Date.now();
    }
    // The agent used the phone during this answer: when it is done, the owner goes back to
    // Faro, where the call and the conversation are, instead of being left in another app.
    const usedPhone = finished && this.phones.lastActionAt > this.lastFinalAt;
    if (finished) this.lastFinalAt = Date.now();
    // In a call the owner may be anywhere: they stay where they are and hear the answer.
    const inCall = this.phones.inCall();
    // A realtime call speaks through the provider: the agent's written answer is not read out too.
    if (inCall && this.rt?.streaming) return;
    const back = usedPhone && !inCall ? this.phones.command(undefined, 'done', {}).catch(() => undefined) : Promise.resolve();
    if (inCall) {
      this.streamToCall(payload);
      return;
    }
    if (!this.active()) return;
    let text = '';
    if (payload.state === 'final') text = speakable(textOf((payload.message as Raw | undefined)?.content));
    else if (payload.state === 'error') text = 'No pude terminar. / I could not finish.';
    if (!text) return;
    // After the trip back: Faro on screen reads its own answers; the phone speaks only elsewhere.
    void back.then(() => this.phones.command(undefined, 'say', { text, lang: languageOf(text), relay: true }).catch(() => undefined));
  }

  /** What of the answer being written has already gone to the call, so the rest follows in order. */
  private stream = { runId: '', text: '', said: 0, parts: 0 };
  private speaking: Promise<void> = Promise.resolve();

  /**
   * In a call, the answer is spoken while the agent writes it: each finished sentence goes to the
   * voice as soon as it is there, so the owner hears the start in a second or two instead of
   * waiting for the whole answer.
   */
  private streamToCall(payload: Raw): void {
    const runId = typeof payload.runId === 'string' ? payload.runId : '';
    // An answer the owner talked over: what is left of it is not said.
    if (runId && this.dropped.has(runId)) return;
    if (runId !== this.stream.runId) this.stream = { runId, text: '', said: 0, parts: 0 };
    if (runId && this.running && !this.running.runId) this.running.runId = runId;
    const raw = withoutVoiceTags(textOf((payload.message as Raw | undefined)?.content));
    // NO_REPLY (and while it is being written, its first letters): the agent stays quiet.
    const text = isSilentReply(raw) || /^\s*NO_?R?E?P?L?Y?\s*$/.test(raw) ? '' : raw;
    if (this.turn && !this.turn.firstWords && text) this.turn.firstWords = Date.now() - this.turn.at;
    const over = payload.state === 'final' || payload.state === 'error' || payload.state === 'aborted';
    if (this.turn && over && this.turn.done === 0) this.turn.done = Date.now() - this.turn.at;
    if (over && this.running && (!this.running.runId || this.running.runId === runId)) this.running = null;
    // A new message within the same answer (after the agent used a tool): start reading it from the top.
    if (!text.startsWith(this.stream.text.slice(0, this.stream.said))) this.stream.said = 0;
    this.stream.text = text;
    if (payload.state === 'delta') {
      const ready = sentencesReady(text.slice(this.stream.said), this.stream.parts === 0);
      if (ready) this.sayPart(ready);
      return;
    }
    if (payload.state === 'final') {
      const rest = text.slice(this.stream.said);
      if (rest.trim()) this.sayPart(rest);
      this.stream = { runId: '', text: '', said: 0, parts: 0 };
    }
  }

  private sayPart(chunk: string): void {
    this.stream.said += chunk.length;
    const text = speakable(chunk);
    if (!text) return;
    const append = this.stream.parts++ > 0;
    const runId = this.stream.runId;
    // Each part's voice is made at once (while the part before it still plays), and the parts
    // go to the phone in order, so there is no gap between them.
    const made = this.makeVoice(text);
    this.speaking = this.speaking
      .then(async () => {
        const voice = await made;
        if (runId && this.dropped.has(runId)) return;
        this.deliver(text, append, voice);
      })
      .catch(() => undefined);
  }

  /**
   * Words in the agent's own voice (the one chosen in Faro's voice settings), for the phone to play
   * instead of reading them with Android's voice. Null when it cannot be made (then the phone reads).
   */
  async voiceFor(text: string): Promise<{ data: string; mime: string } | null> {
    const words = speakable(text);
    if (!words) return null;
    try {
      const speech = (await this.request('tts.speak', { text: words.slice(0, 1500) }, 12_000)) as { audioBase64?: string; mimeType?: string };
      return speech.audioBase64 ? { data: speech.audioBase64, mime: speech.mimeType ?? 'audio/mpeg' } : null;
    } catch {
      return null;
    }
  }

  /** The agent's words in its own voice (the engine's), or null (then the phone reads them). */
  private async makeVoice(text: string): Promise<{ data: string; mime: string } | null> {
    try {
      const speech = (await this.request('tts.speak', { text: text.slice(0, 2500) }, 45_000)) as { audioBase64?: string; mimeType?: string };
      if (speech.audioBase64) return { data: speech.audioBase64, mime: speech.mimeType ?? 'audio/mpeg' };
      this.seen.lastSpeech = 'engine returned no audio';
    } catch (error) {
      this.seen.lastSpeech = `engine voice failed: ${error instanceof Error ? error.message : 'error'}`.slice(0, 200);
    }
    return null;
  }

  private deliver(text: string, append: boolean, voice: { data: string; mime: string } | null): void {
    const lang = languageOf(text);
    if (voice) {
      this.seen.lastSpeech = `agent voice ${new Date().toISOString()}`;
      if (this.turn && !this.turn.firstVoice) this.turn.firstVoice = Date.now() - this.turn.at;
      this.phones.toCall({ type: 'voice', text, lang, data: voice.data, mime: voice.mime, append });
      return;
    }
    this.phones.toCall({ type: 'voice', text, lang, data: '', append });
  }

  /** Words to the call in the agent's voice (mode changes and the like), as a new answer. */
  private async speakInCall(text: string, append = false): Promise<void> {
    if (!text) return;
    this.deliver(text, append, await this.makeVoice(text));
  }

  // ---- realtime calls -------------------------------------------------------------------------
  //
  // A call from Faro Phone goes, when it can, through the engine's realtime voice: the phone's
  // sound streams to the provider, which hears when the owner has finished, answers at once in
  // its voice, can be talked over, and asks the agent (its memory, tools, the phone) whenever the
  // conversation needs it ("agent-consult"). Turns take about a second instead of several. If
  // the provider cannot (no credential, an error), the call goes on as before: phrases turned
  // into text, the agent's written answer read out.

  private rt: Realtime | null = null;

  /** A phone's call started or ended. */
  callChanged(phoneId: string, on: boolean, lang: string, session?: string, ask?: string): void {
    // A conversation chosen on the car screen (a mode or one of the latest): the call goes there;
    // a quick action's question is asked as the call starts.
    if (on && (session || ask)) {
      void (async () => {
        if (session) await this.useSession(session);
        if (ask) await this.ask(ask).catch(() => undefined);
      })();
    }
    if (!on) {
      if (this.rt?.phoneId === phoneId) void this.closeRealtime();
      // The next call starts in the main conversation (Faro's call button points it again to
      // the conversation open there; the power button or the bubble do not).
      if (!this.phones.inCall()) this.setSession('main');
      return;
    }
    // Off unless asked for: with the engine's realtime voice every answer still waits for the
    // agent (slower than the usual way), and in a noisy room it took Spanish for Chinese.
    if (process.env.FARO_REALTIME_VOICE !== 'on') return;
    void this.openRealtime(phoneId, lang);
  }

  private async openRealtime(phoneId: string, lang: string): Promise<void> {
    if (this.rt) await this.closeRealtime();
    const language = (lang || 'es').slice(0, 2).toLowerCase();
    const rt: Realtime = { phoneId, sessionId: '', relayId: '', ready: false, streaming: false, inRate: 24_000, outRate: 24_000, turnId: '', language, timer: undefined, turn: null };
    this.rt = rt;
    try {
      const created = (await this.request(
        'talk.session.create',
        { sessionKey: this.sessionKey, mode: 'realtime', transport: 'gateway-relay', brain: 'agent-consult', language },
        15_000,
      )) as Raw;
      const sessionId = typeof created.sessionId === 'string' ? created.sessionId : '';
      if (!sessionId) throw new Error('no session');
      if (this.rt !== rt) {
        void this.request('talk.session.close', { sessionId }, 5000).catch(() => undefined);
        return;
      }
      const audio = (created.audio ?? {}) as Raw;
      rt.sessionId = sessionId;
      rt.relayId = typeof created.relaySessionId === 'string' ? created.relaySessionId : sessionId;
      rt.inRate = typeof audio.inputSampleRateHz === 'number' ? audio.inputSampleRateHz : 24_000;
      rt.outRate = typeof audio.outputSampleRateHz === 'number' ? audio.outputSampleRateHz : 24_000;
      rt.timer = setTimeout(() => {
        if (this.rt === rt && !rt.ready) this.fallBack('the realtime voice did not start');
      }, 12_000);
      rt.timer.unref();
    } catch (error) {
      if (this.rt === rt) this.rt = null;
      this.seen.realtime = `not available: ${error instanceof Error ? error.message : 'error'}`.slice(0, 200);
    }
  }

  private async closeRealtime(): Promise<void> {
    const rt = this.rt;
    if (!rt) return;
    this.rt = null;
    clearTimeout(rt.timer);
    if (rt.sessionId) await this.request('talk.session.close', { sessionId: rt.sessionId }, 5000).catch(() => undefined);
  }

  /** The realtime voice failed during a call: the phone goes on the usual way. */
  private fallBack(reason: string): void {
    const rt = this.rt;
    if (!rt) return;
    this.seen.realtime = `fell back: ${reason}`.slice(0, 200);
    this.phones.toPhone(rt.phoneId, { type: 'rt', on: false });
    void this.closeRealtime();
  }

  /** Sound from the phone in a realtime call. */
  audioFromPhone(phoneId: string, pcm: string): void {
    const rt = this.rt;
    if (!rt?.ready || rt.phoneId !== phoneId) return;
    rt.streaming = true;
    this.fire('talk.session.appendAudio', { sessionId: rt.sessionId, audioBase64: pcm });
  }

  /** The owner spoke over the agent: its voice stops now, not after the provider notices. */
  interrupted(phoneId: string): void {
    const rt = this.rt;
    if (!rt?.ready || rt.phoneId !== phoneId) return;
    this.fire('talk.session.cancelOutput', { sessionId: rt.sessionId, ...(rt.turnId ? { turnId: rt.turnId } : {}), reason: 'barge-in' });
  }

  private onTalk(payload: Raw): void {
    const rt = this.rt;
    if (!rt?.relayId) return;
    const envelope = (payload.talkEvent && typeof payload.talkEvent === 'object' ? payload.talkEvent : {}) as Raw;
    if (payload.relaySessionId !== rt.relayId && envelope.sessionId !== rt.relayId) return;
    const type = typeof payload.type === 'string' ? payload.type : typeof envelope.type === 'string' ? envelope.type : '';
    const turnId = typeof envelope.turnId === 'string' ? envelope.turnId : typeof payload.turnId === 'string' ? payload.turnId : '';
    const toPhone = (message: Record<string, unknown>) => this.phones.toPhone(rt.phoneId, message);
    switch (type) {
      case 'ready':
        rt.ready = true;
        clearTimeout(rt.timer);
        this.seen.realtime = `on ${new Date().toISOString()}`;
        toPhone({ type: 'rt', on: true, rate: rt.inRate, outRate: rt.outRate });
        // A phone that cannot stream (an older Faro Phone) never sends sound: the session closes.
        rt.timer = setTimeout(() => {
          if (this.rt === rt && !rt.streaming) {
            this.seen.realtime = 'the phone did not send sound (update Faro Phone)';
            void this.closeRealtime();
          }
        }, 8000);
        rt.timer.unref();
        return;
      case 'responseStarted':
        if (turnId) rt.turnId = turnId;
        toPhone({ type: 'state', state: 'thinking' });
        return;
      case 'audio':
        if (typeof payload.audioBase64 !== 'string') return;
        if (turnId) rt.turnId = turnId;
        if (rt.turn && !rt.turn.firstVoice) rt.turn.firstVoice = Date.now() - rt.turn.at;
        toPhone({ type: 'pcm', data: payload.audioBase64 });
        return;
      case 'clear':
        toPhone({ type: 'pcm-clear' });
        return;
      case 'transcript': {
        if (payload.final !== true) return;
        const text = typeof payload.text === 'string' ? payload.text : '';
        if (payload.role === 'assistant') {
          if (rt.turn && rt.turn.done === 0) rt.turn.done = Date.now() - rt.turn.at;
          return;
        }
        // The owner finished a phrase: a turn starts (for the diagnostics).
        rt.turn = { at: Date.now(), heard: 0, sent: 0, firstWords: 0, firstVoice: 0, done: 0 };
        this.seen.turns = [rt.turn, ...this.seen.turns].slice(0, 12);
        this.askedAt = Date.now();
        // "Modo picante", "sal del modo": the call moves to that conversation.
        const asked = modeAskedFor(text);
        if (asked !== undefined) void this.realtimeMode(asked, text);
        return;
      }
      case 'toolCall':
        toPhone({ type: 'state', state: 'working' });
        return;
      case 'error':
        this.fallBack(typeof payload.message === 'string' ? payload.message : 'error');
        return;
      default:
        if (envelope.type === 'session.closed' || envelope.type === 'session.error') this.fallBack(String(envelope.type));
    }
  }

  /** A mode asked for in a realtime call: the call reopens in that mode's conversation. */
  private async realtimeMode(mode: Mode | null, said: string): Promise<void> {
    const rt = this.rt;
    if (!rt) return;
    this.phones.toPhone(rt.phoneId, { type: 'pcm-clear' });
    this.phones.toPhone(rt.phoneId, { type: 'rt', on: false });
    await this.closeRealtime();
    await this.switchMode(mode, said).catch(() => undefined);
    if (this.phones.inCall()) await this.openRealtime(rt.phoneId, rt.language);
  }

  /** A request whose answer does not matter (sound frames, ten a second). */
  private fire(method: string, params: unknown): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'req', id: `pf${++this.seq}`, method, params }));
  }

  private request(method: string, params: unknown, timeoutMs = 20_000): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return reject(new Error('disconnected'));
      const id = `pv${++this.seq}`;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('timeout'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ type: 'req', id, method, params }));
    });
  }
}

/**
 * The finished sentences at the start of what has not been spoken yet, worth saying now
 * (empty while the sentence is still being written). The first part of an answer goes as soon
 * as one sentence of a few words is there; later parts take every finished sentence at once.
 */
export function sentencesReady(text: string, first = true): string {
  let end = -1;
  const re = /[.!?…:](?=\s)|\n/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    // A full stop between digits (3. 5) is not the end of a sentence.
    if (m[0] === '.' && /\d/.test(text[m.index - 1] ?? '') && /\d/.test(text[m.index + 2] ?? '')) continue;
    if (m.index + 1 < 20) continue;
    end = m.index + 1;
    if (first) break;
  }
  // A long first sentence: its first clause goes ahead, so the voice starts sooner.
  if (end < 0 && first) {
    const comma = text.lastIndexOf(', ', 120);
    if (comma >= 40 && text.length > comma + 2) end = comma + 1;
  }
  return end > 0 ? text.slice(0, end) : '';
}

/** "main" and "agent:norton:main" are the same conversation. */
/** One turn of a call, in milliseconds after the owner's words reached the server (already in text). */
interface Realtime {
  phoneId: string;
  sessionId: string;
  relayId: string;
  ready: boolean;
  /** The phone sends its sound (an older Faro Phone does not: the call stays the usual way). */
  streaming: boolean;
  inRate: number;
  outRate: number;
  turnId: string;
  language: string;
  timer: NodeJS.Timeout | undefined;
  turn: Turn | null;
}

export interface Turn {
  at: number;
  /** How long turning the phrase into text took, before `at`. */
  heard: number;
  sent: number;
  firstWords: number;
  firstVoice: number;
  /** When the answer was over; -1: the owner talked over it and it was stopped. */
  done: number;
}

export function sameSession(a: string, b: string): boolean {
  const short = (k: string) => k.replace(/^agent:[^:]+:/, '');
  return short(a) === short(b);
}
