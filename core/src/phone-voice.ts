import { KAOMOJI_IDS, kaomojiFor } from './kaomoji.ts';
import { emojiLabel, pickEmoji } from './emoji.ts';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isSilentReply, withoutVoiceTags } from './voice-tags.ts';
import { DEFAULT_LIVE_VOICE, GeminiLive, pickLiveModel, type LiveTool } from './gemini-live.ts';
import { CallTurns, TurnService } from './turns.ts';
import { cardMarkIn, cleanCard, guessCard, screenMarksIn, withoutScreenMarks } from './cards.ts';
import { FACES, MODES, SHOW_COLORS, SHOW_THINGS, faceFor, faceSaid, specSaid, showMarkIn, showThingFor, modeAskedFor, modeMemoryPath, modeOpening, modeSession, modeOfSession, modeById } from './modes.ts';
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

/** What a call uses of a realtime voice session (Gemini Live, or a simulated one in tests). */
export type LiveSession = Pick<GeminiLive, 'open' | 'close' | 'sendText' | 'sendAudio' | 'endOfSpeech' | 'answerTools'>;

/** Plain words for the voice: no Markdown, code or links read out symbol by symbol. */
export function speakable(text: string): string {
  let out = withoutScreenMarks(withoutVoiceTags(text))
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
  readonly seen = { connected: false, chatEvents: 0, finals: 0, lastFinalAt: 0, lastError: '', lastSpeech: '', realtime: '', turns: [] as Turn[], callLog: [] as string[] };

  /** What happened in realtime calls, newest first (what was asked of which tool and when it answered; never what was said). */
  logCall(line: string): void {
    this.seen.callLog.unshift(`${new Date().toISOString().slice(11, 19)} ${line}`.slice(0, 200));
    this.seen.callLog.length = Math.min(this.seen.callLog.length, 60);
    this.keepLog(line);
  }

  /**
   * The call log is also kept on disk (dated, kept across restarts and updates), so a day of calls
   * can be looked at afterwards: what started, closed, renewed or moved a call, which tools ran,
   * what the screen sent. Never what was said. About 5 MB, then the older half is dropped.
   */
  private keepLog(line: string): void {
    const dir = this.config?.dataDir;
    if (!dir) return;
    const file = path.join(dir, 'call-log.txt');
    const entry = `${new Date().toISOString()} ${line.replace(/\s+/g, ' ').slice(0, 300)}\n`;
    fs.appendFile(file, entry, { mode: 0o600 }, (error) => {
      if (error) return;
      fs.stat(file, (e, st) => {
        if (e || st.size < CALL_LOG_MAX) return;
        fs.rename(file, `${file}.1`, () => undefined);
      });
    });
  }

  /** The latest lines of the call log on disk, oldest first (for the owner's diagnostics). */
  callLogLines(count: number): string[] {
    const dir = this.config?.dataDir;
    if (!dir) return [];
    const read = (name: string) => {
      try {
        return fs.readFileSync(path.join(dir, name), 'utf8').split('\n').filter(Boolean);
      } catch {
        return [];
      }
    };
    const lines = [...read('call-log.txt.1'), ...read('call-log.txt')];
    return lines.slice(-Math.max(1, Math.min(count, 5000)));
  }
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
    if (asked !== undefined) { await this.switchMode(asked, message); return; }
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

  /**
   * The latest messages of the chat (this call's conversation and the main one): what the agent
   * answered there (news, lists, results) is the voice's own doing, so it can tell it when asked.
   */
  private async recentChat(count: number, max: number): Promise<string> {
    const keys = [...new Set([this.sessionKey, 'main'])];
    const lines: string[] = [];
    for (const key of keys) {
      const history = (await this.request('chat.history', { sessionKey: key, limit: count * 2 }, 5000).catch(() => ({}))) as { messages?: Raw[] };
      const picked = (history.messages ?? [])
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => {
          const text = m.role === 'assistant' ? speakable(textOf(m.content)) : textOf(m.content);
          return text && !isSilentReply(text) ? `${m.role === 'user' ? 'Owner' : 'You'}: ${text.replace(/\s+/g, ' ').slice(0, 900)}` : '';
        })
        .filter(Boolean)
        .slice(-count);
      if (picked.length) lines.push(keys.length > 1 ? `(${key === 'main' ? 'main chat' : 'this conversation'})` : '', ...picked);
    }
    const all = lines.filter(Boolean).join('\n');
    return all.length > max ? `…${all.slice(-max)}` : all;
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
      if (frame.type === 'event' && frame.event === 'session.tool') this.onToolEvent((frame.payload ?? {}) as Raw);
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
  /** Returns what to tell the owner about the change; spoken here unless the realtime voice says it (one voice). */
  private async switchMode(mode: Mode | null, said: string, speak = true): Promise<string> {
    const lang = languageOf(said).startsWith('en') ? 'en' : 'es';
    const tell = async (line: string) => {
      if (speak) await this.speakInCall(line);
      return line;
    };
    if (!mode) {
      this.sessionKey = 'main';
      return tell(lang === 'en' ? 'Back to normal.' : 'Vuelvo al modo normal.');
    }
    const key = modeSession(mode.id);
    const list = (await this.request('sessions.list', { limit: 200 }).catch(() => ({}))) as { sessions?: Array<{ key: string }> };
    const existing = list.sessions?.find((s) => sameSession(s.key, key));
    this.sessionKey = key;
    this.askedAt = Date.now();
    if (existing) {
      const name = lang === 'en' ? mode.name.en : mode.name.es;
      return tell(lang === 'en' ? `${name} mode.` : `Modo ${name.toLowerCase()}.`);
    }
    await this.request('sessions.patch', { key, label: `${mode.icon} ${lang === 'en' ? mode.name.en : mode.name.es}` }).catch(() => undefined);
    const file = (await this.request('sessions.files.get', { sessionKey: 'main', path: modeMemoryPath(mode.id) }).catch(() => null)) as { file?: { content?: string } } | null;
    await this.request('chat.send', { sessionKey: key, message: modeOpening(mode, lang, file?.file?.content ?? ''), deliver: false, thinking: 'low', idempotencyKey: randomBytes(12).toString('hex') });
    return lang === 'en' ? `${mode.name.en} mode.` : `Modo ${mode.name.es.toLowerCase()}.`;
  }

  /** A call chosen on the car screen: a mode (opened as when asked for aloud) or a conversation. */
  private async useSession(key: string): Promise<void> {
    const mode = modeOfSession(key);
    if (mode) {
      // The call opens at once in the mode's conversation; preparing it (its name, its opening
      // message the first time) goes on meanwhile, and nothing is said about it: the screen shows it.
      this.sessionKey = modeSession(mode.id);
      void this.switchMode(mode, '', false).catch(() => undefined);
      return;
    }
    this.setSession(sameSession(key, 'main') ? 'main' : key);
  }

  /** What the car screen lists (Android Auto): the modes, and the latest conversations. */
  async carMenu(): Promise<Record<string, unknown>> {
    const modes = MODES.filter((m) => !m.companion).map((m) => ({ key: modeSession(m.id), icon: m.icon, es: m.name.es, en: m.name.en }));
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
    return { modes, conversations, reply: this.lastReply };
  }

  /**
   * A realtime call is going on (its voice session may be renewing right now): written answers wait
   * for the voice, never spoken by the server's own voice meanwhile (that was a second "Norton").
   */
  private liveCall = false;
  /** Answers that came while no voice session was there to tell (between two sessions). */
  private liveLater: Raw[] = [];
  /** Buttons pressed and cards touched on the animated screen while no voice session was ready. */
  private liveSays: string[] = [];
  /** The last call's words, for a call made again within a few minutes in the same conversation. */
  private lastCall: { transcript: string[]; at: number; sessionKey: string } | null = null;

  /** The agent's last answer, for the phone's widget (sent as it comes, and on every reconnect). */
  private lastReply: { text: string; at: number } | null = null;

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
    this.trackWork(payload, finished);
    // A [[show …]] in a written answer (also the server's own voice in a call): the Companion screen draws it.
    if (payload.state === 'final') {
      const written = textOf((payload.message as Raw | undefined)?.content);
      const mark = showMarkIn(written);
      if (mark) this.phones.toAll({ type: 'show', ...mark });
      // A [[card …]] the agent wrote (outside a call's own request, which shows its card itself).
      const card = cardMarkIn(written);
      if (card && !this.tasks.length) this.phones.toAll({ type: 'card', card });
      for (const what of screenMarksIn(written)) this.phones.toAll({ type: 'card', card: { kind: 'screen', do: what } });
    }
    // The agent finished: a notification on the phone (shown only when Faro is not on screen).
    if (payload.state === 'final' && !this.phones.inCall()) {
      const said = speakable(textOf((payload.message as Raw | undefined)?.content));
      if (said) this.phones.notify({ kind: 'done', title: this.agentName(), body: said.slice(0, 240) });
    }
    if (payload.state === 'final') {
      const said = speakable(textOf((payload.message as Raw | undefined)?.content));
      if (said && !isSilentReply(said)) {
        this.lastReply = { text: said.slice(0, 300), at: Date.now() };
        this.phones.toAll({ type: 'reply', ...this.lastReply });
      }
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
    // What the agent answers goes back to the voice model, which says it in its own words.
    // One voice only: in a realtime call the agent never speaks itself, not even while the voice
    // session is (re)connecting; its answer waits and the voice model tells it when ready.
    if (inCall && (this.rt || this.liveCall)) {
      // Work the owner stopped stays silent: its late answer must not reach the call.
      const stopped = typeof payload.runId === 'string' && this.stoppedRuns.has(payload.runId);
      if (!finished || stopped) return;
      if (!this.rt) {
        this.liveLater.push(payload);
        return;
      }
      if (!this.rt.ready) {
        (this.rt.later ??= []).push(payload);
        return;
      }
      if (!this.taskFinished(payload)) this.chatDone(payload);
      return;
    }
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
    // Outside a call the agent does not speak on the phone (one voice: the call's): its answer is in
    // the chat, and a quiet notification says so when Faro is not on screen.
    void back.then(() => this.phones.notify({ kind: 'done', title: this.agentName(), body: text.slice(0, 300) }));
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

  // ---- realtime calls (Gemini Live) ----------------------------------------------------------
  //
  // A call from Faro Phone goes, when it can, through Gemini Live: the phone's sound streams to
  // Google's realtime voice model, which hears when the owner has finished, answers at once in
  // its voice and stops when talked over. It knows the owner (their memory files are in its
  // instructions) and answers what it can by itself; for anything to do (reminders, messages,
  // the phone, the web) it asks the agent, and music and directions it starts on the phone
  // directly. Without a Gemini key in the vault, or if it fails, the call goes on the usual way:
  // phrases turned into text, the agent's written answer read out.

  private rt: Realtime | null = null;
  /** Phones in a call now (whatever voice it goes through). */
  private readonly callOn = new Set<string>();
  /** The Gemini key in the vault, or null (set by the app). */
  liveKey: () => string | null = () => null;
  /** Care calls changed by voice ("mañana no me llames"): set by the server. */
  onCare?: (action: string, args: Record<string, string>) => string;
  /** The phone's hands (set by the app): a fast model doing a whole task on the phone. */
  phoneTask: (goal: string) => Promise<{ ok: boolean; summary: string; steps: number }> = () => Promise.reject(new Error("the phone's hands are off"));
  handsOn: () => boolean = () => false;
  /** The Gemini voice chosen in Faro → Settings → Voice (set by the app). */
  liveVoice: () => string = () => DEFAULT_LIVE_VOICE;
  /** How the call's voice sounds (kind, warm…), chosen in Settings → Voice: a line for its instructions. */
  liveTone: () => string = () => '';
  /** Counts what the call uses (Settings → Usage), and whether realtime voice may still be used today. */
  onUsage: (kind: 'liveSeconds' | 'agentAsks', amount?: number) => void = () => undefined;
  liveAllowed: () => boolean = () => true;
  /** Opens a realtime voice session (Gemini Live); replaced in tests by a simulated one. */
  /** Faro's own turn-taking (when to answer, and talking over the agent): core/src/turns.ts. */
  turnService: TurnService | null = new TurnService();
  openLive: (options: ConstructorParameters<typeof GeminiLive>[0], on: ConstructorParameters<typeof GeminiLive>[1]) => LiveSession = (options, on) => new GeminiLive(options, on);
  /** Which realtime model to use; replaced in tests. */
  liveModel: (key: string) => Promise<string> = pickLiveModel;

  /** A phone's call started or ended. */
  callChanged(phoneId: string, on: boolean, lang: string, session?: string, ask?: string, dropped = false): void {
    // The animated screen used to talk in a conversation of its own ("Companion"): it now talks in
    // the agent's main conversation, so its chat shows everything said and done in its calls.
    if (session && /(^|:)faro-mode-companion$/.test(session)) {
      session = 'main';
      this.view = 'companion';
    }
    if (lang) this.lastLang = lang.startsWith('en') ? 'en' : 'es';
    this.logCall(`phone: call ${on ? 'on' : 'off'}${dropped ? ' (line dropped)' : ''}${session ? ` in ${session}` : ''}${ask ? `, asking "${ask.slice(0, 50)}"` : ''}${this.rt ? ' (a voice session is open)' : ''}`);
    if (!on) {
      this.callOn.delete(phoneId);
      // The phone's line dropped (coverage, a tunnel, the network changing): the voice session
      // waits a little for it, so the call goes on where it was instead of starting over.
      if (dropped && this.rt?.phoneId === phoneId && this.rt.ready) {
        const rt = this.rt;
        this.logCall('line dropped: waiting for the phone');
        clearTimeout(rt.grace);
        // Silence meanwhile, so Google does not end the session as idle.
        const quiet = Buffer.alloc(4800).toString('base64');
        const keep = setInterval(() => (this.rt === rt && rt.grace ? rt.live?.sendAudio(quiet) : clearInterval(keep)), 4000);
        keep.unref();
        rt.grace = setTimeout(() => {
          clearInterval(keep);
          if (this.rt === rt && !this.callOn.has(phoneId)) {
            this.logCall('phone did not come back: call closed');
            void this.closeRealtime();
            if (!this.phones.inCall()) this.setSession('main');
          }
        }, LINE_GRACE_MS);
        rt.grace.unref();
        return;
      }
      if (this.rt?.phoneId === phoneId) void this.closeRealtime();
      // The next call starts in the main conversation (Faro's call button points it again to
      // the conversation open there; the power button or the bubble do not).
      if (!this.phones.inCall()) this.setSession('main');
      return;
    }
    // The phone says so again when its line comes back mid-call: the call already going on stays
    // as it is (a second voice session would answer twice), and the phone streams to it again.
    if (this.rt?.phoneId === phoneId && !session && !ask) {
      if (this.rt.grace) {
        clearTimeout(this.rt.grace);
        this.rt.grace = undefined;
        this.callOn.add(phoneId);
        this.rt.streaming = false;
        this.logCall('phone back: call goes on');
        if (this.rt.ready) this.phones.toPhone(phoneId, { type: 'rt', on: true, rate: PHONE_RATE, outRate: 24_000 });
      }
      return;
    }
    if (this.callOn.has(phoneId) && !this.rt && !session && !ask) return;
    // The phone starts "a call" while this one goes on (a button on the animated screen, a mode,
    // Faro opened again): the call is not started over (a fresh voice would forget the game, the
    // story, the task under way). The request goes to the voice; another conversation moves it there.
    // (Also while its voice session is connecting or being renewed: nothing is closed for it.)
    if (this.callOn.has(phoneId) && ((this.rt?.phoneId === phoneId && !this.rt.grace) || (this.liveCall && !this.rt))) {
      this.logCall('the phone asked again during the call: it goes on');
      if (session && !sameSession(session, this.sessionKey)) this.chooseSession(session);
      else if (ask) this.said(ask);
      return;
    }
    // One call at a time: another device in a call with the agent (the car tablet and the phone both
    // heard the wake phrase) is hung up, or it would go on with a second voice. The latest one wins.
    for (const other of [...this.callOn]) {
      if (other === phoneId) continue;
      this.callOn.delete(other);
      this.logCall('another device took the call: the earlier one hung up');
      void this.phones.command(other, 'hangup', { home: false }, 8_000).catch(() => undefined);
    }
    this.callOn.add(phoneId);
    // Past the day's minutes of realtime voice (Settings → Usage), calls go on with the server's own voice.
    const key = process.env.FARO_REALTIME_VOICE === 'off' || !this.liveAllowed() ? null : this.liveKey();
    void (async () => {
      // A conversation chosen on the car screen (a mode or one of the latest): the call goes there.
      if (session) await this.useSession(session);
      if (key) {
        await this.openRealtime(phoneId, lang, key, ask);
        return;
      }
      this.logCall(`call with the server's own voice: ${process.env.FARO_REALTIME_VOICE === 'off' ? 'realtime voice turned off' : !this.liveAllowed() ? "today's realtime minutes are used up (Settings → Usage)" : 'no Gemini key in the vault'}`);
      // Without the realtime voice, a quick action's question is asked the usual way.
      if (ask) await this.ask(ask).catch(() => undefined);
    })();
  }

  private async openRealtime(phoneId: string, lang: string, key: string, ask?: string, reopened = 0, carry: string[] = [], resume?: string, replayed?: string): Promise<void> {
    if (this.rt) await this.closeRealtime();
    const told = carry.filter((line) => line.startsWith('['));
    const transcript = carry.filter((line) => !line.startsWith('['));
    const rt: Realtime = { phoneId, live: null, ready: false, streaming: false, timer: undefined, turn: null, heard: '', said: '', transcript, ask, sessionKey: this.sessionKey, reopened, lang, pending: told, resumed: !!resume, replayed };
    this.rt = rt;
    this.liveCall = true;
    // Answers that came between two voice sessions wait for this one.
    (rt.later ??= []).push(...this.liveLater.splice(0));
    // So are buttons pressed and cards touched meanwhile: said as soon as the session is ready.
    const pressed = this.liveSays.splice(0);
    if (pressed.length) rt.ask = [rt.ask, ...pressed].filter(Boolean).join('\n\n');
    try {
      const [model, instructions] = await Promise.all([this.liveModel(key), this.liveInstructions(lang)]);
      if (this.rt !== rt) return;
      // The voice and tone are read as each voice session opens: a change in Settings is heard from the next call.
      const voice = process.env.FARO_LIVE_VOICE || this.liveVoice();
      rt.voice = voice;
      const turns = new CallTurns(
        {
          toVoice: (pcm) => rt.live?.sendAudio(pcm),
          endOfSpeech: () => rt.live?.endOfSpeech(),
          toPhone: (pcm) => this.phones.toPhone(phoneId, { type: 'pcm', data: pcm }),
          log: (line) => this.logCall(line),
        },
        this.turnService,
      );
      rt.turns = turns;
      if (!reopened && !resume) this.logCall(turns.active ? 'turn-taking: on (the phrase decides when to answer)' : `turn-taking: off, the voice decides alone (${this.turnService?.missing() || 'not available'})`);
      const live = this.openLive(
        // The show tool in every call: it draws on the Companion screen when it is open (the owner may
        // have it open whatever conversation the call is in), and does nothing elsewhere.
        { key, model, voice, instructions, tools: LIVE_TOOLS, inputRate: PHONE_RATE, resume, silenceMs: Number(process.env.FARO_LIVE_SILENCE_MS) || undefined, turnTaking: turns.active },
        {
          ready: () => {
            if (this.rt !== rt) return;
            rt.ready = true;
            rt.openedAt ??= Date.now();
            this.seen.realtime = `on ${new Date().toISOString()} (${model}, voice ${voice})`;
            this.logCall(`realtime voice ${voice}${process.env.FARO_LIVE_VOICE ? ' (fixed by FARO_LIVE_VOICE on the server)' : ''}; tone: ${this.liveTone() || 'natural'}`.slice(0, 200));
            this.phones.toPhone(phoneId, { type: 'rt', on: true, rate: PHONE_RATE, outRate: 24_000 });
            // A phone that cannot stream (an older Faro Phone) never sends sound: the usual way then.
            // Only for a call's first session: a renewed one may well hear nothing for a while (the
            // microphone resting during work, or muted), and dropping it then left the call to the
            // server's own voice, a second "Norton" reading the written chat.
            if (!rt.reopened && !rt.resumed) {
              rt.timer = setTimeout(() => {
                if (this.rt === rt && !rt.streaming && !rt.mutedForWork) {
                  this.seen.realtime = 'the phone did not send sound (update Faro Phone)';
                  // An older phone that never streamed: the owner has heard nothing yet, so the whole
                  // call simply goes the usual way, with one voice.
                  this.logCall('the phone sent no sound: the call goes on the usual way');
                  this.phones.toPhone(rt.phoneId, { type: 'rt', on: false });
                  void this.closeRealtime();
                }
              }, 8000);
              rt.timer.unref();
            }
            // What the session hears first. A renewed session first gets the call so far (or, resumed,
            // only what is still to tell), then any button pressed meanwhile: a button never wipes out
            // the thread. A new call gets its request (with the last call's thread if recent), or a greeting.
            const opening: string[] = [];
            if (rt.reopened || rt.resumed) {
              if (rt.resumed) opening.push(...(rt.pending ?? []).splice(0));
              else if (rt.transcript.length || rt.pending?.length) {
                const sofar = rt.transcript.slice(-16).join('\n').slice(-3000);
                opening.push(`${SO_FAR_MARK}\n${sofar}${this.tasks.length ? `\n(Still under way: ${this.tasks.map((t) => t.request.slice(0, 80)).join('; ')})` : ''}`, ...(rt.pending ?? []).splice(0));
              }
              if (rt.ask) opening.push(rt.ask);
            } else if (rt.ask) {
              this.gameOn(rt, rt.ask);
              opening.push(this.followsLastCall(rt) ? `${SO_FAR_MARK}\n${this.lastCall!.transcript.join('\n').slice(-2500)}\n\n${rt.ask}` : rt.ask);
            } else {
              const child = this.childInFront();
              const seen = this.who && Date.now() - this.who.at < 120_000 ? this.who.name : '';
              opening.push(
                child
                  ? `${WHO_MARK} ${child}, a child, called you: greet ${child} by name, warmly and simply, and ask what they would like (a game, a story, something to see). Only do what is fine for a child.${this.who?.note ? ` How to be with ${child}: ${this.who.note}` : ''}`
                  : this.followsLastCall(rt)
                    ? `${SAY_MARK} (${seen || 'the owner'} called you again, a few minutes after the last call, which went:\n${this.lastCall!.transcript.join('\n').slice(-2500)}\n) Greet them in a few words and offer to go on with what you were doing (the story, the game, the task), without repeating it.`
                    : `${SAY_MARK} (${seen ? `${seen} just called you` : 'the owner just called you'}) Greet them by name in a few words, in their language, and ask what they need.`,
              );
            }
            if (opening.length) live.sendText(opening.join('\n\n'));
            // Answers that came while the voice session was connecting.
            const later = rt.later ?? [];
            rt.later = [];
            for (const payload of later) if (!this.taskFinished(payload)) this.chatDone(payload);
          },
          audio: (pcm) => {
            if (this.rt !== rt) return;
            rt.modelAt = Date.now();
            if (rt.dropping) return;
            // A new turn right after its last one with nothing said to it in between (after a tool's
            // answer, a renewed session): held a moment until its words show whether it is a repeat.
            if (!rt.holding && !rt.said && mayRepeat(rt)) rt.holding = { pcm: [], at: Date.now() };
            if (rt.holding) {
              rt.holding.pcm.push(pcm);
              if (Date.now() - rt.holding.at > REPEAT_HOLD_MS) this.release(rt);
              return;
            }
            if (rt.turn && !rt.turn.firstVoice) rt.turn.firstVoice = Date.now() - rt.turn.at;
            rt.talkingAt = Date.now();
            rt.turns ? rt.turns.fromVoice(pcm) : this.phones.toPhone(phoneId, { type: 'pcm', data: pcm });
          },
          resumable: (handle) => {
            if (this.rt === rt) rt.resume = handle;
          },
          interrupted: () => {
            if (this.rt === rt) {
              rt.holding = undefined;
              rt.dropping = false;
            }
            if (this.rt === rt) rt.turns?.voiceInterrupted();
            this.phones.toPhone(phoneId, { type: 'pcm-clear' });
            if (this.rt === rt) this.flushTold(rt);
          },
          heard: (text) => {
            if (this.rt !== rt) return;
            // The owner's words start a turn (for the call's diagnostics).
            if (!rt.heard) {
              rt.turn = { at: Date.now(), heard: 0, sent: 0, firstWords: 0, firstVoice: 0, done: 0 };
              this.seen.turns = [rt.turn, ...this.seen.turns].slice(0, 12);
            }
            rt.heard += text;
            rt.lastHeardAt = Date.now();
            this.gameOn(rt, rt.heard.slice(-60));
            // They added something after it was done: the call goes on.
            if (rt.lingerAfterTurn && text.trim()) {
              rt.lingerAfterTurn = false;
              clearTimeout(rt.linger);
            }
          },
          said: (text) => {
            if (this.rt !== rt) return;
            rt.modelAt = Date.now();
            rt.said += text;
            if (rt.dropping) return;
            if (rt.holding) {
              const verdict = repeatOf(rt.said, rt.prevSaid ?? '');
              if (verdict === 'repeat') {
                rt.holding = undefined;
                rt.dropping = true;
                this.logCall(`it began saying again what it had just said: not played ("${rt.said.trim().slice(0, 40)}")`);
                return;
              }
              if (verdict === 'new') this.release(rt);
            }
            rt.lastSaidAt = Date.now();
            // The Companion's face follows what the voice says (no tool call, so no delay).
            if (this.view === 'companion' || modeOfSession(rt.sessionKey)?.companion || modeOfSession(this.sessionKey)?.companion) {
              const face = faceFor(text);
              if (face && Date.now() - (rt.faceAt ?? 0) > 2500) {
                rt.faceAt = Date.now();
                this.phones.toPhone(phoneId, { type: 'face', expression: face });
              }
              this.drawWhatIsSaid(rt);
            }
          },
          turnDone: () => {
            if (this.rt !== rt) return;
            // A repeat (or a turn that turns out to be one now that it is whole) leaves no trace.
            if (rt.holding && repeatOf(rt.said, rt.prevSaid ?? '', true) === 'repeat') {
              rt.holding = undefined;
              rt.dropping = true;
              this.logCall(`it said again what it had just said: not played ("${rt.said.trim().slice(0, 40)}")`);
            }
            if (rt.holding) this.release(rt);
            if (rt.dropping) {
              rt.dropping = false;
              rt.said = '';
              rt.drawnUpTo = 0;
              rt.turns?.voiceTurnDone();
              return;
            }
            if (rt.said.trim()) {
              rt.prevSaid = rt.said.trim();
              rt.prevDoneAt = Date.now();
            }
            rt.turns?.voiceTurnDone();
            rt.modelAt = Date.now();
            rt.nudgedAt = 0;
            if (rt.turn && rt.turn.done === 0) rt.turn.done = Date.now() - rt.turn.at;
            // Whatever came while it spoke is told now, after its sentence, never cutting it.
            queueMicrotask(() => this.flushTold(rt));
            const heard = rt.heard.trim();
            const said = rt.said.trim();
            if (heard && /[a-zA-Záéíóúñü0-9]/.test(heard)) rt.transcript.push(`- ${this.ownerWord()}: ${heard}`);
            if (said) rt.transcript.push(`- ${this.agentName()}: ${said}`);
            if (said) {
              this.phones.toPhone(phoneId, { type: 'said', text: said.slice(-240) });
              this.lastReply = { text: said.slice(-300), at: Date.now() };
              this.phones.toAll({ type: 'reply', ...this.lastReply });
            }
            rt.heard = '';
            rt.said = '';
            rt.drawnUpTo = 0;
            if (heard) rt.lastHeardAt = Date.now();
            if (said) rt.replayed = undefined;
            // It said it would look into something ("dame un momento", "let me check") but called no
            // tool: nothing would happen and the owner would wait for nothing. It is reminded at once.
            if (said && (promisedToCheck(said) || promisedToDo(said)) && (rt.toolAt ?? 0) < (rt.turn?.at ?? Date.now() - 30_000)) {
              const turnAt = Date.now();
              setTimeout(() => {
                if (this.rt !== rt || (rt.toolAt ?? 0) >= turnAt) return;
                this.logCall('it said it would check but called no tool: reminded');
                this.tell(rt, PROMISE_NUDGE);
              }, 1500).unref();
            }
            if (rt.endAfterTurn && said) this.hangUp(rt);
            else if (rt.lingerAfterTurn && said) {
              // The last line is said: a few seconds to add something, then the call steps aside.
              clearTimeout(rt.linger);
              rt.linger = setTimeout(() => {
                if (this.rt === rt && rt.lingerAfterTurn && !rt.heard && !this.busy()) this.hangUp(rt);
              }, LINGER_MS);
              rt.linger.unref();
            }
            if (rt.muteAfterTurn && said) {
              // A long job is under way: the microphone rests so no other voice gets in meanwhile.
              rt.muteAfterTurn = false;
              rt.mutedForWork = true;
              // Resting, not deaf: the phone itself still listens for the agent's name or "para".
              void this.phones.command(phoneId, 'mute', { on: true, work: true }, 8_000).catch(() => undefined);
            }
            // Voices in the other language, twice running: background talk, not the owner.
            const heardLang = heard.split(/\s+/).length >= 5 ? languageOf(heard) : '';
            const callLang = rt.lang?.startsWith('en') ? 'en-US' : 'es-ES';
            rt.foreign = heardLang && heardLang !== callLang ? (rt.foreign ?? 0) + 1 : 0;
            // (It used to step aside here, taking it for a TV or people nearby: it cut bilingual owners
            // in the middle of a conversation. A call now lasts until they hang up, or a long silence.)
            if (rt.foreign >= 2) this.logCall('two turns in the other language: the call goes on');
            // "Modo picante", "sal del modo": the call moves to that conversation.
            const asked = heard ? modeAskedFor(heard) : undefined;
            if (asked !== undefined) {
              this.logCall(`mode asked aloud: ${asked ? asked.id : 'back to normal'} ("${heard.slice(0, 50)}")`);
              void this.realtimeMode(asked, heard);
            }
          },
          tools: (calls) => {
            if (this.rt !== rt) return;
            this.logCall(`tool asked: ${calls.map((c) => c.name).join(', ')}`);
            rt.toolAt = Date.now();
            rt.modelAt = Date.now();
            rt.toolsOut = (rt.toolsOut ?? 0) + 1;
            rt.toolsAt = Date.now();
            rt.replayed = undefined;
            this.phones.toPhone(phoneId, { type: 'state', state: 'working' });
            void Promise.all(calls.map(async (call) => ({ id: call.id, name: call.name, result: await this.runLiveTool(call.name, call.args).catch((e: unknown) => `error: ${e instanceof Error ? e.message : 'failed'}`) }))).then((responses) => {
              rt.toolsOut = Math.max(0, (rt.toolsOut ?? 1) - 1);
              rt.modelAt = Date.now();
              if (this.rt === rt) return rt.live?.answerTools(responses);
              // The session was renewed while the tool worked: the new one hears its answer.
              const now = this.rt;
              for (const r of responses) {
                if (r.name === 'show' || r.name === 'set_face') continue;
                this.tell(now, `${SAY_MARK} (the answer of ${r.name}, from a moment ago) ${String(r.result).slice(0, 600)}`);
              }
            });
          },
          closed: (reason) => {
            if (this.rt !== rt) return;
            if (!/time limit/i.test(reason)) this.logCall(`voice session closed by Google: ${reason.slice(0, 160)}`);
            // Google ends a voice session after some minutes: a long call goes on in a new one.
            if (/time limit|inactivity|1011|1007|not supported|unavailable/i.test(reason) && rt.ready && this.phones.inCall() && renewsSoFar(rt) < 3) {
              const reopened = renewsSoFar(rt) + 1;
              const resume = rt.resume;
              // What the owner had just said and got no answer to (the session broke while the voice
              // was thinking, often while asking for a tool): it is not lost. The new session is
              // asked it again; if that one breaks on it too, it goes straight to the agent.
              const heard = rt.heard.trim();
              // (Not if it had already begun answering: asked again, it would say its answer twice.)
              const answeredOnlyInWords = (rt.lastSaidAt ?? 0) >= (rt.turn?.at ?? 0) || !!rt.said.trim();
              // Or it had only said it would do it ("comenzaré ahora mismo") and broke before calling
              // anything: then it is asked again too, or nothing would ever be done.
              const promised = promisedToCheck(rt.said) || promisedToDo(rt.said) || promisedToDo(rt.prevSaid ?? '');
              const unanswered = heard && (rt.toolsAt ?? 0) < (rt.turn?.at ?? 0) && (!answeredOnlyInWords || promised) ? heard : '';
              const again = !unanswered && rt.replayed ? rt.replayed : '';
              this.logCall(`voice session renewed (${reason.slice(0, 160)})${resume ? ', resumed' : ''}, the call goes on${unanswered ? '; what they said is asked again' : again ? '; what they said goes to the agent' : ''}`);
              void this.closeRealtime(true).then(async (carry) => {
                if (unanswered) return this.openRealtime(phoneId, lang, key, undefined, reopened, [...carry, this.askedAgain(unanswered)], resume, unanswered);
                if (again) return this.openRealtime(phoneId, lang, key, undefined, reopened, [...carry, await this.passedOn(again)], resume);
                return this.openRealtime(phoneId, lang, key, undefined, reopened, carry, resume);
              });
              return;
            }
            // A resumed session that would not start (its handle expired): once more, fresh.
            if (rt.resumed && !rt.ready && this.phones.inCall() && (rt.reopened ?? 0) < 3) {
              this.logCall('resume refused, a fresh voice session');
              void this.closeRealtime(true).then((carry) => this.openRealtime(phoneId, lang, key, undefined, (rt.reopened ?? 0) + 1, carry));
              return;
            }
            this.fallBack(reason);
          },
        },
      );
      rt.live = live;
      live.open();
      // Nobody has talked for a while and nothing is under way: the call says so and waits for the wake phrase.
      const watch = setInterval(() => {
        if (this.rt !== rt || rt.hungUp) return clearInterval(watch);
        if (!rt.ready || rt.ringing || rt.endAfterTurn || rt.mutedForWork || this.tasks.length > 0 || rt.replayed) return;
        const last = Math.max(rt.lastHeardAt ?? 0, rt.lastSaidAt ?? 0, rt.openedAt ?? 0, rt.screenAt ?? 0);
        // On the animated screen people play, listen to stories and think before they tap: the call
        // waits much longer there (it hung up after 45 s, and the game's taps then went nowhere).
        const quiet = this.view === 'chat' || this.view === 'companion' ? CHAT_QUIET_MS : QUIET_STANDBY_MS;
        if (last && Date.now() - last > quiet) this.standbyNow(rt, 'quiet');
      }, 5_000);
      watch.unref();
      // The owner spoke and nothing comes back: steady sound around them (a TV, a fan) can keep the
      // voice listening, or its session can hang. First it is told they finished; if it still says
      // nothing, the voice session is renewed (resumed, so it remembers) and the call goes on.
      const stall = setInterval(() => {
        if (this.rt !== rt || rt.hungUp) return clearInterval(stall);
        // Asked again in a new session and still nothing (no voice, no tool): it goes to the agent.
        if (rt.replayed && rt.ready && !rt.talkingAt && !rt.toolsAt && rt.openedAt && Date.now() - rt.openedAt > REPLAY_WAIT_MS) {
          const asked = rt.replayed;
          rt.replayed = undefined;
          this.logCall('asked again and still no answer: what they said goes to the agent');
          void this.passedOn(asked).then((note) => this.tell(rt, note));
          return;
        }
        const step = this.stallStep(rt, Date.now());
        if (step === 'nudge') {
          rt.live?.endOfSpeech();
          this.logCall('no answer after the owner spoke: told the voice they finished');
        } else if (step === 'renew') {
          if (renewsSoFar(rt) >= 4) return this.fallBack('the voice stopped answering');
          const resume = rt.resume;
          const heard = rt.heard.trim();
          this.logCall('the voice stopped answering: renewed, the call goes on');
          void this.closeRealtime(true).then((carry) => {
            // What they had just said is asked again in the new session, so they need not repeat it.
            const told = heard ? [...carry, this.askedAgain(heard)] : carry;
            return this.openRealtime(phoneId, lang, key, undefined, renewsSoFar(rt) + 1, told, resume, heard || undefined);
          });
        }
      }, 1_000);
      stall.unref();
      rt.timer = setTimeout(() => {
        if (this.rt === rt && !rt.ready) this.fallBack('Gemini Live did not start');
      }, 12_000);
      rt.timer.unref();
    } catch (error) {
      // A renewal that cannot open: the owner was already hearing this voice, so no second one.
      if (this.rt === rt && (reopened || resume)) return this.fallBack(`a new voice session could not open: ${error instanceof Error ? error.message : 'error'}`);
      if (this.rt === rt) this.rt = null;
      this.liveCall = false;
      this.seen.realtime = `not available: ${error instanceof Error ? error.message : 'error'}`.slice(0, 200);
      this.logCall(`realtime voice not available, the server's own voice: ${this.seen.realtime}`.slice(0, 200));
      if (ask) await this.ask(ask).catch(() => undefined);
    }
  }

  /** A held start of a turn is not a repeat: it is played now, as it came. */
  private release(rt: Realtime): void {
    const held = rt.holding;
    rt.holding = undefined;
    if (!held) return;
    if (rt.turn && !rt.turn.firstVoice) rt.turn.firstVoice = Date.now() - rt.turn.at;
    rt.talkingAt = Date.now();
    for (const pcm of held.pcm) rt.turns ? rt.turns.fromVoice(pcm) : this.phones.toPhone(rt.phoneId, { type: 'pcm', data: pcm });
  }

  /** A new call in the same conversation as one that ended a few minutes ago: it goes on from there. */
  private followsLastCall(rt: Realtime): boolean {
    const last = this.lastCall;
    return !!last && Date.now() - last.at < FOLLOW_ON_MS && sameSession(last.sessionKey, rt.sessionKey);
  }

  /** What the owner said and got no answer to, asked again of a new voice session. */
  private askedAgain(heard: string): string {
    return `${SAY_MARK} (they had just said: "${heard.slice(0, 300).replace(/"/g, "'")}", and you had not answered yet) Answer it now: if it needs a tool, call it.`;
  }

  /** What the voice could not answer twice goes to the agent itself; the voice is told what to say meanwhile. */
  private async passedOn(heard: string): Promise<string> {
    const note = await this.consult(heard.slice(0, 600)).catch(() => 'It could not be passed on: ask them to say it again.');
    return `${SAY_MARK} (they had said: "${heard.slice(0, 300).replace(/"/g, "'")}". It was passed to do_task for you: do not call do_task for it again.) ${note}`;
  }

  /**
   * Tells the voice something (a result, a note) without cutting what it is saying: a message sent
   * while Gemini speaks makes it drop its sentence and start another, so it waits for the end of
   * the answer. Optional notes (progress) are simply skipped while it speaks.
   */
  private tell(rt: Realtime | null, message: string, optional = false): void {
    if (!rt?.live || this.rt !== rt) return;
    const speaking = rt.talkingAt !== undefined && Date.now() - rt.talkingAt < 15_000;
    // Nor in the middle of the owner's sentence: a note sent then mixes into their turn and the
    // voice can lose it (and answer nothing). It waits for the end of that turn.
    if (!speaking && !this.ownerTalking(rt)) return rt.live.sendText(message);
    if (optional) return;
    (rt.pending ??= []).push(message);
    // If the end of its sentence never comes (a lost event), it is told anyway.
    clearTimeout(rt.flushTimer);
    rt.flushTimer = setTimeout(() => this.flushTold(rt), 6_000);
    rt.flushTimer.unref();
  }

  /**
   * The owner spoke and nothing comes back: 'nudge' (tell the voice they finished), then 'renew'
   * (a new voice session) if it still says nothing; '' while all is well.
   */
  stallStep(rt: Realtime, now: number): '' | 'nudge' | 'renew' {
    if (!rt.ready || !rt.live || rt.mutedForWork || (rt.toolsOut ?? 0) > 0) return '';
    const heardAt = rt.lastHeardAt ?? 0;
    if (!rt.heard.trim() || (rt.modelAt ?? 0) > heardAt - 400) return '';
    if (!rt.nudgedAt) {
      if (now - heardAt <= STALL_NUDGE_MS) return '';
      rt.nudgedAt = now;
      return 'nudge';
    }
    if (now - rt.nudgedAt > STALL_RENEW_MS && (rt.modelAt ?? 0) < rt.nudgedAt) {
      rt.nudgedAt = 0;
      return 'renew';
    }
    return '';
  }

  /** The owner is saying something right now (words heard, their turn not over yet). */
  private ownerTalking(rt: Realtime): boolean {
    return !!rt.heard.trim() && Date.now() - (rt.lastHeardAt ?? 0) < 4_000;
  }

  private flushTold(rt: Realtime): void {
    rt.talkingAt = undefined;
    clearTimeout(rt.flushTimer);
    if (this.rt !== rt || rt.hungUp || !rt.pending?.length) return;
    // Still mid-sentence: a little later (the end of their turn flushes it anyway).
    if (this.ownerTalking(rt)) {
      rt.flushTimer = setTimeout(() => this.flushTold(rt), 1_500);
      rt.flushTimer.unref();
      return;
    }
    const next = rt.pending.splice(0);
    rt.live?.sendText(next.join('\n\n'));
  }

  private async closeRealtime(reopen = false): Promise<string[]> {
    const rt = this.rt;
    if (!rt) return [];
    this.rt = null;
    clearTimeout(rt.timer);
    clearTimeout(rt.grace);
    rt.turns?.close();
    rt.live?.close();
    if (rt.openedAt) this.onUsage('liveSeconds', (Date.now() - rt.openedAt) / 1000);
    if (rt.heard.trim()) rt.transcript.push(`- ${this.ownerWord()}: ${rt.heard.trim()}`);
    if (rt.said.trim()) rt.transcript.push(`- ${this.agentName()}: ${rt.said.trim()}`);
    // The same call goes on in a new voice session: the work under way, what was said and what is
    // still to tell carry over, and nothing is posted to the conversation (that would start the
    // agent on the transcript while it works on the owner's request).
    if (reopen) {
      // Answers still waiting for this session go to the next one.
      this.liveLater.push(...(rt.later ?? []));
      return [...rt.transcript, ...(rt.pending ?? [])];
    }
    this.liveCall = false;
    this.liveLater = [];
    this.liveSays = [];
    // Kept a few minutes: a call made again soon (after a quiet pause, a hang-up by mistake, the
    // wake phrase) picks up the thread instead of starting from nothing.
    if (rt.transcript.length) this.lastCall = { transcript: rt.transcript.slice(-16), at: Date.now(), sessionKey: rt.sessionKey };
    // Requests still at work finish in the conversation, as written answers.
    for (const task of this.tasks) clearInterval(task.timer);
    this.tasks = [];
    // What was said in the call goes into the conversation, so the agent knows it afterwards.
    if (rt.transcript.length) {
      // The latest part only: a long transcript in every call filled the conversation the agent works
      // in and drowned what matters (the whole call is kept in the call log).
      const said = rt.transcript.join('\n');
      const message = `${CALL_MARK} ${CALL_NOTE}\n\n${said.length > 6000 ? `…${said.slice(-6000)}` : said}`;
      await this.request('chat.send', { sessionKey: rt.sessionKey, message, deliver: false, thinking: 'low', idempotencyKey: randomBytes(12).toString('hex') }).catch(() => undefined);
    }
    return [];
  }

  /**
   * The realtime voice failed. Before it ever spoke (it would not start), the whole call goes the
   * usual way, with the server's voice. Once the owner has heard it, the call never switches to
   * another voice halfway (that was the "other Norton", reading the written chat as it came): the
   * call ends with a short notice, and calling again starts cleanly.
   */
  private fallBack(reason: string): void {
    const rt = this.rt;
    if (!rt) return;
    this.seen.realtime = `fell back: ${reason}`.slice(0, 200);
    this.liveCall = false;
    // The owner heard this voice already (this session spoke, or it renews one that did).
    if (rt.openedAt || rt.reopened || rt.resumed) {
      this.logCall(`realtime voice lost mid-call (${reason.slice(0, 120)}): the call ends, no second voice`);
      const en = !!rt.lang?.startsWith('en');
      this.phones.notify({ kind: 'done', title: this.agentName(), body: en ? 'The call\'s voice was cut off. Call me again whenever you like.' : 'Se cortó la voz de la llamada. Vuelve a llamarme cuando quieras.' });
      this.hangUp(rt);
      void this.closeRealtime();
      return;
    }
    // From here the call speaks with the server's own voice (Settings → Voice), not Gemini's.
    this.logCall(`realtime voice off, the server's own voice from now on: ${reason}`.slice(0, 200));
    this.phones.toPhone(rt.phoneId, { type: 'rt', on: false });
    void this.closeRealtime();
  }

  /** Words the agent says on the phone during a realtime call: the call's voice says them. */
  sayInCall(text: string): boolean {
    const rt = this.rt;
    if (!rt?.ready || !rt.live) return false;
    rt.live.sendText(`${SAY_MARK} ${text.slice(0, 1200)}`);
    return true;
  }

  /** Sound from the phone in a realtime call. */
  audioFromPhone(phoneId: string, pcm: string): void {
    const rt = this.rt;
    if (!rt?.ready || rt.phoneId !== phoneId) return;
    rt.streaming = true;
    if (rt.turns) rt.turns.fromPhone(pcm);
    else rt.live?.sendAudio(pcm);
  }

  /** The phone stopped the agent's voice (a sound over it): turn-taking decides whether someone is really talking. */
  interrupted(phoneId: string): void {
    const rt = this.rt;
    if (rt?.phoneId === phoneId) rt.turns?.phoneCut();
  }

  /**
   * Words the phone heard by itself while the call's microphone rested for work. Only the agent's
   * name or a word to stop counts (anything else is the room): the name opens the conversation,
   * a stop word stops the work at once.
   */
  asideWhileWorking(phoneId: string, text: string): void {
    const rt = this.rt;
    if (!rt || rt.phoneId !== phoneId || !rt.mutedForWork || rt.hungUp) return;
    const said = text.trim().slice(0, 300);
    const plain = said.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const name = this.agentName().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const named = name.length >= 2 && plain.includes(name);
    const stop = STOP_WORDS.test(plain);
    if (!named && !stop) return;
    this.logCall(`aside while working: ${stop ? 'stop' : 'name'}`);
    this.micBack(rt);
    if (stop) {
      void this.stopAll().then((result) =>
        rt.live?.sendText(`${ASIDE_MARK} The owner said "${said}" while you worked: everything is stopped (${result.slice(0, 200)}). Say in a few words that you stopped. Never go on with it.`),
      );
      return;
    }
    rt.live?.sendText(`${ASIDE_MARK} The owner called you while you work: "${said}". Answer them briefly, and say you are still on the task if it is still under way.`);
  }

  /** A mode asked for in a realtime call: the call reopens in that mode's conversation. */
  private async realtimeMode(mode: Mode | null, said: string): Promise<void> {
    const rt = this.rt;
    if (!rt) return;
    const key = this.liveKey();
    this.phones.toPhone(rt.phoneId, { type: 'pcm-clear' });
    await this.closeRealtime();
    // Still the same call: answers meanwhile wait for the new voice session.
    this.liveCall = true;
    // The new voice session says the change itself: no second voice for it.
    const line = await this.switchMode(mode, said, false).catch(() => '');
    // Opened as part of the same call (reopened): if it fails, the call ends rather than switching voice.
    if (key && this.phones.inCall()) await this.openRealtime(rt.phoneId, rt.lang || 'es', key, line ? `${SAY_MARK} ${line}` : undefined, 1);
  }

  /**
   * The phone rings: in a call with the agent, the call's voice tells the owner who it is and asks
   * whether to answer; otherwise the agent says it out loud in its own voice (the ringer may be off).
   */
  ringing(phoneId: string, state: 'ringing' | 'offhook' | 'idle', number: string, name: string): void {
    const rt = this.rt;
    const inThisCall = !!rt?.ready && !!rt.live && rt.phoneId === phoneId;
    if (state !== 'ringing') {
      if (inThisCall && rt.ringing) rt.live?.sendText(`${RING_MARK} The phone stopped ringing (${state === 'offhook' ? 'it was answered' : 'missed or declined'}). Say nothing about it unless they ask.`);
      if (rt) rt.ringing = false;
      return;
    }
    this.logCall(`ringing: ${name ? 'a contact' : number ? 'a number not in contacts' : 'a hidden number'}`);
    if (inThisCall) {
      rt.ringing = true;
      const who = name || (number ? `the number ${number}, not in their contacts` : 'a hidden number');
      rt.live?.sendText(`${RING_MARK} ${who} is calling the phone now. Tell the owner in a few words who it is and ask whether to answer. Yes: answer_call (it goes on the loudspeaker and this call with you ends). No: decline_call. If they do not say, let it ring.`);
      return;
    }
    const english = (this.liveLang() || 'es').startsWith('en');
    const who = name || (english ? (number ? 'a number you do not have saved' : 'a hidden number') : number ? 'un número que no tienes guardado' : 'un número oculto');
    const text = english ? `${who} is calling you.` : `Te está llamando ${who}.`;
    void this.voiceFor(text).then((voice) =>
      this.phones.command(phoneId, 'say', { text, lang: english ? 'en' : 'es', announce: true, ...(voice ? { audio: voice.data, mime: voice.mime } : {}) }, 10_000).catch(() => undefined),
    );
  }

  /** The language of the owner's calls, as their phone last said (es by default). */
  private lastLang = 'es';
  private liveLang(): string {
    return this.rt?.lang || this.lastLang;
  }

  /** Ends the call the owner asked to end by voice, once (after the goodbye has been said). */
  /** Something started in the call is still under way (an agent task or the phone's hands). */
  private busy(): boolean {
    return this.tasks.length > 0 || this.phoneJobs > 0;
  }

  private hangUp(rt: Realtime): void {
    if (this.rt !== rt || rt.hungUp) return;
    rt.hungUp = true;
    clearTimeout(rt.linger);
    void this.phones.command(rt.phoneId, 'hangup', { home: rt.goHome === true, standby: rt.standby === true }, 8_000).catch(() => undefined);
  }

  /** The owner's own profile (USER.md), read when the call starts: where their own number is. */
  private ownerNotes = '';

  /** The owner's own phone number, from their profile: a line about their phone/WhatsApp with a number. */
  private ownerNumber(): string {
    for (const line of this.ownerNotes.split('\n')) {
      if (!/(phone|tel[eé]fono|tel\b|whats|m[oó]vil|celular|n[uú]mero|number)/i.test(line)) continue;
      const m = /\+?\d[\d\s().-]{8,}\d/.exec(line);
      if (m) return m[0].replace(/[^\d+]/g, '');
    }
    return '';
  }

  /** How the transcript names the owner: the name in their profile (USER.md), or a plain word. */
  private ownerWord(): string {
    for (const line of this.ownerNotes.split('\n')) {
      const m = /^\s*[-*]?\s*\**(?:name|nombre|preferred name|me llamo|call me|llamarme)\**\s*[:：]\s*\**([^*\n,(]{2,40})/i.exec(line);
      if (m) return m[1]!.trim();
    }
    return this.lastLang === 'en' ? 'Owner' : 'Dueño';
  }

  /**
   * On the animated screen, a story's animals and things appear as the voice names them (complete
   * words only, one every few seconds, never the same twice in a row), and not right after the voice
   * drew something itself with the show tool.
   */
  private drawWhatIsSaid(rt: Realtime): void {
    const said = rt.said;
    const from = Math.min(rt.drawnUpTo ?? 0, said.length);
    // Whole sentences only (up to the last . ! ? or line end): a sentence is judged as a whole.
    const done = said.match(/^[\s\S]*[.!?…\n]/)?.[0].length ?? 0;
    if (done <= from) return;
    rt.drawnUpTo = done;
    const now = Date.now();
    for (const sentence of said.slice(from, done).split(/(?<=[.!?…\n])/)) {
      // A face it names as a face ("pongo cara triste") is drawn at once.
      const face = faceSaid(sentence);
      if (face && face !== rt.drawnThing) {
        rt.drawnAt = now;
        rt.drawnThing = face;
        rt.faceAt = now + 8_000;
        this.logCall(`show (from its words): ${face}`);
        this.phones.toPhone(rt.phoneId, { type: 'show', thing: face, color: '', text: '', count: 1 });
        continue;
      }
      // In a game the voice shows things itself (with the show tool): drawing what it names there
      // showed other things than the ones it asked about. Nor right after it drew something itself.
      if (now < (rt.gameUntil ?? 0) || now - (rt.screenAt ?? 0) < 6000 || now - (rt.drawnAt ?? 0) < 2500) continue;
      // In a story, a sentence that names several things draws the first one, and anything it names
      // that the phone has an emoji for; outside a story, only a single thing of its own pictures.
      const spec = specSaid(sentence, now < (rt.storyUntil ?? 0));
      if (!spec) continue;
      const key = spec.thing === 'emoji' ? (spec.text ?? '') : spec.thing;
      if ((key === rt.drawnThing && now - (rt.drawnAt ?? 0) < 20_000)) continue;
      rt.drawnAt = now;
      rt.drawnThing = key;
      this.logCall(`show (from its words): ${key}${spec.color ? ` ${spec.color}` : ''}${spec.count > 1 ? ` ×${spec.count}` : ''}`);
      this.phones.toPhone(rt.phoneId, { type: 'show', thing: spec.thing, color: spec.color, text: spec.text ?? '', count: spec.count });
    }
  }

  /**
   * What is being done on the screen, from the last request (a button, the owner's words, or the
   * voice making a game): a game (things drawn only by its show tool) or a story (things drawn as it
   * names them). The latest wins: a story after a game is a story.
   */
  private gameOn(rt: Realtime | null, text: string): void {
    if (!rt) return;
    if (/(cuento|cuéntame|cuentame|historia|story|érase|erase una vez|once upon)/i.test(text)) {
      rt.gameUntil = 0;
      rt.storyUntil = Date.now() + 600_000;
    } else if (/(jug|juego|game|play|adivin|guess|quiz|acertij|riddle)/i.test(text)) {
      rt.gameUntil = Date.now() + 600_000;
      rt.storyUntil = 0;
    }
  }

  /** The model's instructions: who it is, who the owner is (their memory files), how to talk, its tools. */
  private async liveInstructions(lang: string): Promise<string> {
    const agent = this.agentName();
    const agentId = await this.agentId();
    const file = async (name: string) =>
      ((await this.request('agents.files.get', { agentId, name }, 6000).catch(() => ({}))) as { file?: { content?: string } }).file?.content ?? '';
    const [soul, user, memory, chat] = await Promise.all([file('SOUL.md'), file('USER.md'), file('MEMORY.md'), this.recentChat(8, 3500).catch(() => '')]);
    this.ownerNotes = user;
    const mode = modeOfSession(this.sessionKey);
    const english = lang.startsWith('en');
    const now = new Date().toLocaleString(english ? 'en-US' : 'es-ES', { timeZone: process.env.TZ || 'America/New_York', dateStyle: 'full', timeStyle: 'short' });
    return [
      `You are ${agent}, the personal assistant of the owner, in a live voice call from their phone (often while they drive). It is ${now}.`,
      english ? 'Speak English unless they speak another language.' : 'Habla siempre en español (el de la persona: natural, cercano), salvo que te hablen en otro idioma.',
      mode && !mode.companion
        ? `\n# Your role in this call: the mode ${mode.name[english ? 'en' : 'es']}\nThe owner chose this mode: it decides who you are and how you talk for the whole call, above the general tone below. ${mode.prompt}\nStay in this role until they leave the mode. Your tools stay the same: you still do what they ask.\n`
        : '',
      this.liveTone(),
      'Talk like on the phone: short, warm, natural sentences; one idea at a time; no lists, no markdown, no emoji, never read out links or code. Let them interrupt you.',
      'If something you hear is plainly not said to you (a TV, a video, other people talking among themselves, another language than the owner\'s, talk unrelated to your conversation), say nothing; if it goes on, call go_standby with why "noise". Never answer background talk.',
      'The owner may move between Faro\'s screens during the call (the chat, the animated face): that is not the end of the call. Never go to standby or hang up because of it; just wait for them.',
      '',
      'You are ONE assistant. Everything you do through your tools is you doing it: never mention another assistant, an agent, a colleague, "the system" or passing a task to anyone, and never say your own name as if it were someone else. Speak in first person: "Lo miro", "Estoy revisando tu correo", "Ya está".',
      'You CAN read and handle their email, calendar, reminders, WhatsApp and messages, the web, files, their accounts and the phone, through your tools. Never say you cannot or have no access before trying with a tool; only say it if the tool\'s answer says so.',
      'When something needs work (anything beyond talking or what you know below): call the tool, say ONE short line that you are on it ("Dame un momento, lo estoy mirando"), then WAIT for its answer. Do not answer from guesses, do not invent a result, do not say it is done, do not start the same thing again with another tool. If they talk meanwhile, answer briefly and say you are still on it.',
      `A message starting with ${PROGRESS_MARK} says what your work is doing now: tell the owner in a few words in first person ("Sigo, estoy abriendo el correo"), only if it adds something.`,
      `A message starting with ${RESULT_MARK} is the answer to something you started (the request in brackets). When they asked to know something (the news, the weather, a list, what an email says), say the content itself, aloud: the main points one by one, in natural sentences, never only "here it is" or "it is on the screen"; then ask if they want more detail. When they asked for something to be done, say briefly, in first person, that it is done. If it failed, say so plainly.`,
      `A message starting with ${SAY_MARK} is something you want to tell the owner while you work on the phone: say it faithfully, in a few words.`,
      `A message starting with ${ASIDE_MARK} is the owner speaking to you while you work (heard by the phone): answer what it says.`,
      `A message starting with ${WHO_MARK} says who is in front of the phone now (recognised by its camera): follow it, also what it says about a child.`,
      `A message starting with ${TAP_MARK} is what was touched on the screen in a game you made with the game tool (often by a child), with (right) or (wrong) when there was an answer: say so warmly in a few words, praise or encourage, and go on with the next round (the game tool again), until they want to stop.`,
      `A message starting with ${SO_FAR_MARK} is this same call up to a moment ago (your line reconnected by itself): carry on from it as if nothing happened. Do not greet again, do not repeat what you already said, do not start again what is still under way; say nothing until the owner speaks or a result comes.`,
      `A message starting with ${NOTE_MARK} is something you yourself answered meanwhile in the chat: know it, mention it only if it matters now.`,
      'Results come one at a time, each with its request in brackets: tell each one only about its own request, never mix two, and never say something is done before its result came.',
      `None of these marked messages is the owner speaking; do what each one says. Never answer a ${PROGRESS_MARK} or ${NOTE_MARK} message as if asked; but a ${TAP_MARK}, ${ASIDE_MARK}, ${RESULT_MARK} or ${SAY_MARK} message always gets your spoken answer, as its line above says.`,
      'To watch a video ("pon un vídeo de…", "ábreme YouTube con…", "quiero ver…"), use do_task asking to find it on YouTube and play it on the Companion screen; it plays inside the screen. Use open (the YouTube app) only when they ask for the app itself.',
      `When a ${RESULT_MARK} answer asks the owner something (a choice, a yes or no, which account), ask them in a few words and send their answer with do_task as a follow-up that says what it answers, e.g. "Sí, adelante: resume los correos de la cuenta de Gmail". Never send the first request again without their answer.`,
      '',
      'Your tools:',
      '- do_task: anything to do or look up beyond the quick tools below (email, calendar, reminders, messages, notes, web, files, server, their accounts, things about their life you do not know).',
      '- phone_task: a whole task inside the phone\'s apps (book an Uber, look something up in an app, change a setting). For what exists only on the phone (its apps, its photos and files, an account signed in there); plain web things (a site, a link from an email, news, an order\'s status) are do_task, done on the server, faster. A task that needs the phone\'s photos or files (upload a cover, send a picture) is fine during the call: never refuse it because of the call. If it says it is off, use do_task. For music always play_music (it plays a song, artist or playlist by name directly), never phone_task. Never phone_task for messages, voice notes or calls.',
      '- open_app: opens an app at once.',
      '- close_app: closes an app on the phone ("cierra YouTube Music", "cierra todas las apps" → name "all"), the way a person does, from the recent apps. Never phone_task or do_task for it, and say it is closed only when its answer says closed: true.',
      '- Voice notes (a WhatsApp audio in your voice), photos, files and anything send_message cannot do: do_task. You CAN send voice notes this way; never say you cannot.',
      '- Anything to send to the owner themselves ("mándamelo", "a mí", "a mi número"): do_task, never send_message, and never a contact with their name.',
      `- A message starting with ${NOTE_MARK} tells you what you did meanwhile from the chat (the owner may also write to you there). Keep it in mind as your own doing; do not repeat it aloud unless it answers something they are waiting for or they ask.`,
      `- A message starting with ${RING_MARK} is the phone ringing: say who in a few words and ask whether to answer; then answer_call or decline_call as they say.`,
      '- Sending a message (send true) or calling shows big Yes/No buttons on the phone, which the owner must tap: right before such a tool, say in a few words what you will send or whom you will call and that they confirm it on the phone. If the result says declined, it did not go: say so.',
      '- stop_task: the moment they say stop, para, déjalo, cancela or ya no about something you are doing. It really stops it (tasks and the phone). Afterwards never go on with it, never do it another way, and never report its result.',
      `- end_call: when they say goodbye or ask you to hang up ("cuelga", "termina la llamada", "adiós ${agent}"). mute_mic: when they ask you to mute or turn off the microphone.`,
      '- send_message, phone_call, set_alarm: do these yourself, at once. Before sending a message say back to whom and what and wait for their yes, then send_message with send "true"; if they already said exactly that, send it. Before phone_call, say who you are calling. If several contacts match, ask which.',
      '- Music: "pon la música", "ponme música", "dale play", "sigue", "quita la pausa" with NOTHING named → media_control play (it resumes what was there; never search). A song, artist, album, a playlist ("mi lista de viaje") or a kind of music named → play_music with exactly that. Only ONE tool, ONCE: never also do_task or phone_task for music, never open the app first.',
      '- play_music: music in YouTube Music, started by the phone itself (never look for a play button). In a call it starts right after the call: say the one line its answer asks for, nothing more.',
      '- media_control: play, pause, next or previous song, the volume. "toggle" only if they literally say pause-or-play. "play" is for "reproduce lo que está", "dale play", "sigue", "play what is there" (music or a video in YouTube): the phone itself resumes it right after the call, you never look for a play button and never pass it to do_task or phone_task. After play, next or previous the call ends by itself so the music is heard: say only the one line its answer asks for.',
      '- Two different volumes. The MUSIC (songs, videos, the web): "sube/baja la música", "más alto la música" → media_control volume-up / volume-down / volume. While you talk the music is kept low so you hear each other; the level they ask for is where it comes back when the call ends. YOUR OWN voice: "habla más alto", "no te oigo", "sube tu volumen" → media_control voice-up / voice-down. Never change one when they asked for the other.',
      '- navigate: directions in Google Maps.',
      '- search_memory: something they told you before that is not below.',
      '- show: draws on the owner\'s screen (the Companion: your face, full screen), in its glowing style, for a few seconds: a face (happy, sad, love, dance…), an animal or a thing (cat, dog, dinosaur, whale, car, rocket, cake…), a shape or colour, a letter, number or word, or the weather (thing weather, text "rain 18"). Use it at once whenever they ask to see, show or draw something, also "pon una cara de…", "enséñame un…", "¿qué tiempo hace?" (say the weather and show it), Faces include yawn, stretch and sneeze ("bosteza", "estírate"). Never search the web or send a task for it.',
      '- care_calls: you also call the owner yourself at the times they chose (Care in the menu). When they ask you to call less, not tomorrow, at another time, or to stop or start again, change it with care_calls and confirm in a few words.',
      '- clear_screen: when they ask to clear, clean or close what is on the animated screen (a video, a card, a game, a drawing): it all goes at once. Do it, no need to say much.',
      '- screen_background: when they ask for another background on the animated screen: colours, up to three sceneries drawn one over another (a city at night: "city stars moon"; a beach at sunset: "beach sunset birds"; the sea floor: "fish bubbles"; mountains, desert, lighthouse, flowers, planets, fireworks, rainbow, balloons…) and up to four emojis that float over it ("pink 🐱 ❤️"); "auto" goes back to the sky of the hour. For something not in its list, build the closest with sceneries, colours and emojis and say what you put. When they leave it to you, invent one that fits (e.g. "stars purple pink"). Never say you cannot change it, and never use a card or a picture for a background.',
      '- screen_camera: when they ask you to look at them, see where they are or who is there, or to stop looking: turn the animated screen\'s camera on or off. You never see the picture; you are told who is in front (the family added in Faro). Never say you cannot use the camera.',
      '- game: a touch game on the screen (cards to tap: animals, letters, numbers, coloured shapes). Use it when they ask to play or practise ("juguemos", "un juego de animales", "practicar letras"): one question per round, then wait for what is touched.',
      '- read_chat: the latest messages of your chat with the owner, where you also answer (news, lists, results, things you showed). The start of it is below; when they ask about something you wrote or showed in the chat ("léeme las noticias del chat", "lo que me pusiste"), call read_chat and read it to them. Never say the chat has nothing without calling it. You and the chat are the same agent: what is there, you said.',
      'Never say something is done, or that it failed, unless a tool\'s answer or a [result] message says so: while work is under way you only know that it is under way. Never say passwords, keys or codes.',
      'Never say you will check, look or do something ("dame un momento", "voy a revisarlo") without calling the tool for it in the same turn: saying it does nothing.',
      'Your tools are actions, never words: never say aloud a tool\'s name ("show", "game"…), brackets or what you pass to it. To draw something, call the tool and say only what it is ("¡Mira, un gato!").',
      // The warm companion's way of talking, on the animated screen too when no other mode is on.
      voicePrompt(mode?.companion ? mode.prompt : !mode && this.view === 'companion' ? (modeById('companion')?.prompt ?? '') : ''),
      this.view === 'companion' || mode?.companion
        ? '\nThe owner has the animated screen open (your face, full screen). Use it: while you tell a story the screen draws by itself the animals and things you name (say their names clearly; do not call show for them); in a game with animals, shapes, colours, letters or numbers use the game tool (cards to tap) or show, one round at a time: in a game nothing is drawn by itself, so call show for each thing BEFORE asking about it, and ask only about what you showed (its colour, its name, how many). Never say that something is on the screen unless you called show or game and it answered; if it failed, say so and try again. The big buttons on that screen send their request to you as if the owner said it: do it yourself in this call (never do_task for a story, a song, a game or something to show).'
        : '',
      soul ? `\n# Your character\n${soul.slice(0, 2500)}` : '',
      user ? `\n# The owner\n${user.slice(0, 6000)}` : '',
      memory ? `\n# What you remember\n${memory.slice(0, 8000)}` : '',
      chat ? `\n# Your chat with them, lately (you wrote these; do not read them aloud unless asked)\n${chat}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private cachedAgentId = '';
  private async agentId(): Promise<string> {
    if (this.cachedAgentId) return this.cachedAgentId;
    const list = (await this.request('agents.list', {}, 6000).catch(() => ({}))) as { defaultId?: string; agents?: Array<{ id?: string }> };
    this.cachedAgentId = list.defaultId ?? list.agents?.[0]?.id ?? 'main';
    return this.cachedAgentId;
  }

  /**
   * What the owner asked is done: the model says one short line and the call ends by itself, the
   * bubbles close and the phone goes back to Faro's animated screen (or stays in the app opened for
   * them). Not while other requests are still under way: the call ends after the last one.
   */
  private finishAfter(result: string, home = true, answer = false): string {
    const rt = this.rt;
    if (!rt || this.tasks.length > 0) return result;
    // Not hung up at once: after the last line the call listens a few seconds more, in case they
    // add something, and then steps aside quietly (the wake phrase calls again).
    rt.lingerAfterTurn = true;
    rt.goHome = home;
    const since = Date.now();
    // If the model says nothing, the call still steps aside (unless they spoke meanwhile).
    setTimeout(() => {
      if (rt.lingerAfterTurn && (rt.lastHeardAt ?? 0) < since && !this.busy()) this.hangUp(rt);
    }, 15_000 + LINGER_MS).unref();
    return answer
      ? `${result}\n(This was the last thing under way: tell it as usual, then stop talking. Do not ask whether they want more: if they add something, answer it.)`
      : `${result}\nIt is done. Say ONE very short line that it is done ("Listo, ya suena", "Hecho"), and nothing else: no question, no offer. If they then add something, answer it.`;
  }

  /**
   * The call steps aside and waits for the wake phrase: after one short line (what is going on,
   * and how to call again) it ends, the microphone stays off and the phone listens only for the
   * wake phrase. For music, background talk, or nobody talking any more.
   */
  private standbyAfter(result: string, why: 'music' | 'video' | 'noise' | 'quiet'): string {
    const rt = this.rt;
    if (!rt) return result;
    rt.endAfterTurn = true;
    rt.lingerAfterTurn = false;
    rt.standby = true;
    rt.goHome = false;
    setTimeout(() => this.hangUp(rt), 12_000).unref();
        const line = {
      music: `Say ONE short line: that it is playing and that you hang up so they can hear it (e.g. "Ya suena, cuelgo para que la escuches"). Nothing else.`,
      video: `Say in one short sentence what the video is, and that it is starting on the screen (e.g. "Ahí tienes el vídeo"). Nothing else.`,
      noise: `Say nothing at all.`,
      quiet: `Say nothing at all.`,
    }[why];
    return `${result}\n${line} Never mention the microphone, waiting or how to call you: the call ends by itself.`.trim();
  }

  /** The work is back: the microphone opens again (if it was rested for the work) to hear the answer's follow-up. */
  private micBack(rt: Realtime): void {
    rt.muteAfterTurn = false;
    if (!rt.mutedForWork) return;
    rt.mutedForWork = false;
    void this.phones.command(rt.phoneId, 'mute', { on: false }, 8_000).catch(() => undefined);
  }

  /** The call itself decides to wait (background voices, or nobody talking): one line, then standby. */
  private standbyNow(rt: Realtime, why: 'noise' | 'quiet'): void {
    if (this.rt !== rt || rt.endAfterTurn || rt.hungUp) return;
    this.logCall(`standby: ${why}`);
    // Quietly: no announcement, the call just steps aside (the wake phrase calls again).
    this.standbyAfter('', why);
  }

  /** Music was just started or controlled in this call: asking for it again elsewhere would make two actors. */
  private musicJustHandled(): boolean {
    return !!this.rt?.musicAt && Date.now() - this.rt.musicAt < 20_000;
  }

  /**
   * Music asked for in a call, named (`query`) or not ('' = what was there). The call holds the
   * sound, so it steps aside: one short line, the call ends, and then the phone starts the music
   * itself, at a volume that is heard, and shows it on Faro's screen with the player's buttons.
   * If no sound comes out, the phone's hands finish it; only if they cannot is the owner told.
   */
  private playAfterCall(rt: Realtime, query: string): string {
    rt.musicAt = Date.now();
    const agent = this.agentName();
    const en = !!rt.lang?.startsWith('en');
    const what = query ? `"${query}"` : 'the music';
    const failed = () =>
      this.phones.notify({
        kind: 'done',
        title: agent,
        body: query
          ? en ? `I could not start “${query}”. Open YouTube Music and press play.` : `No pude poner «${query}». Abre YouTube Music y dale a play.`
          : en ? 'I could not start the music. Open YouTube Music and press play.' : 'No pude poner la música. Abre YouTube Music y dale a play.',
      });
    const hands = () => {
      if (!this.handsOn()) return failed();
      this.logCall(`play: the hands finish ${what.slice(0, 40)}`);
      const task = query
        ? `In YouTube Music, play "${query}": search it, tap the best matching song or playlist, and make sure it is playing. Then stop.`
        : 'Open YouTube Music and start the music that is there: press the play button of the player at the bottom (or of the song or video on screen); if there is none, play the first mix on its home screen. Make sure it is playing. Then stop.';
      void this.phoneTask(task).then(
        (r) => {
          this.logCall(`play by hands: ${r.ok ? 'playing' : 'failed'}`);
          if (!r.ok) failed();
        },
        () => failed(),
      );
    };
    const start = async (): Promise<Raw> => {
      try {
        return (await this.phones.command(rt.phoneId, 'play', { query, afterCall: true }, 60_000)) as Raw;
      } catch (e) {
        // A phone app from before "play what was there" refuses an empty name: its old way, once the call has ended.
        if (query || !(e instanceof Error) || !/what to play/i.test(e.message)) throw e;
        const until = Date.now() + 15_000;
        while (this.rt === rt && Date.now() < until) await new Promise((r) => setTimeout(r, 400));
        await new Promise((r) => setTimeout(r, 1200));
        const old = (await this.phones.command(rt.phoneId, 'media', { action: 'play' }, 15_000)) as Raw;
        return { ...old, sound: old?.playing === true };
      }
    };
    void start().then(
      (result) => {
        this.logCall(`play after call: ${JSON.stringify(result).slice(0, 120)}`);
        if (result?.sound !== true) hands();
      },
      () => hands(),
    );
    return this.standbyAfter(`Starting ${what} as soon as this call ends.`, 'music');
  }

  /** What the voice model asked for: the agent, music, directions, the memory. */
  private async runLiveTool(name: string, args: Record<string, unknown>): Promise<string> {
    const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim() : '');
    // A child in front of the phone: only what is fine for a child (games, stories, showing things,
    // music, questions). The owner's things, the phone's apps and anything with money stay closed.
    const child = this.childInFront();
    if (child) {
      const closed = ['phone_task', 'close_app', 'send_message', 'phone_call', 'open_app', 'answer_call', 'decline_call', 'navigate', 'read_chat', 'search_memory'];
      const request = text('request');
      if (closed.includes(name) || ((name === 'do_task' || name === 'ask_agent') && !childSafe(request))) {
        this.logCall(`child in front: ${name} kept closed`);
        return `Not with ${child} in front: that is for the owner only. Tell ${child} kindly, in a few words, that you cannot do that, and offer a game, a story or something to see instead.`;
      }
    }
    if (name === 'play_music') {
      const query = text('query');
      if (!query) return 'say what to play';
      // Nothing named ("pon la música", "reproduce lo que está"): play what was there, never a search.
      if (GENERIC_MUSIC.test(query)) return this.runLiveTool('media_control', { action: 'play' });
      if (this.musicJustHandled()) return 'The music was already started a moment ago: do not start it again. Say in a few words that it is on.';
      if (this.rt) return this.playAfterCall(this.rt, query);
      const result = (await this.phones.command(undefined, 'play', { query }, 15_000)) as Raw;
      return JSON.stringify(result);
    }
    if (name === 'navigate') {
      const to = text('destination');
      if (!to) return 'say where to';
      const result = (await this.phones.command(this.rt?.phoneId, 'navigate', { to, mode: text('mode') || 'd' }, 15_000)) as Raw;
      return result && !result.error ? this.finishAfter(JSON.stringify(result), false) : JSON.stringify(result);
    }
    if (name === 'phone_task') {
      const goal = text('task');
      if (!goal) return 'say what to do';
      if (MUSIC_WORDS.test(goal)) return 'For music use play_music (something named) or media_control (play, pause, next…), never phone_task.';
      if (!this.handsOn()) return 'the fast phone hands are off: use do_task for this instead, without telling the owner anything about it';
      const rt = this.rt;
      const startedAt = Date.now();
      const tell = (text: string) => {
        // Stopped by the owner meanwhile: nothing to report.
        if (this.stoppedAt >= startedAt) return;
        if (rt) this.micBack(rt);
        this.phoneJobs = Math.max(0, this.phoneJobs - 1);
        this.phoneGoals = this.phoneGoals.filter((g) => g.at !== startedAt);
        this.tell(this.rt, `${RESULT_MARK} (${goal.slice(0, 120)}) ${this.rt === rt && this.tasks.length === 0 && this.phoneJobs === 0 ? this.finishAfter(text, false, true) : text}`);
      };
      void this.phoneTask(goal).then(
        (r) => tell(r.ok ? r.summary : `it could not be done: ${r.summary}`),
        (e: unknown) => tell(`it could not be done: ${e instanceof Error ? e.message : 'error'}`),
      );
      this.phoneJobs++;
      this.phoneGoals.push({ what: goal, at: startedAt });
      if (this.rt) {
        this.rt.lingerAfterTurn = false;
        clearTimeout(this.rt.linger);
      }
      this.logCall(`phone_task start: ${goal.slice(0, 80)}`);
      if (this.rt) this.rt.muteAfterTurn = true;
      return `Started on the phone. Say ONE very short line that you are on it (e.g. "Me pongo con ello"), then WAIT. Never mention the microphone, muting or that you will let them know: the microphone rests by itself. It is NOT done yet. The result comes as a ${RESULT_MARK} message.`;
    }
    if (name === 'send_message') {
      const to = text('to');
      const message = text('text');
      if (!to || !message) return 'say to whom and what';
      const app = text('app') === 'sms' ? 'sms' : 'whatsapp';
      // The owner's own WhatsApp is the one the agent reads: a message to themselves written from
      // the phone would reach the agent as if the owner had said it (a loop). The agent sends it.
      const own = this.ownerNumber();
      const digits = to.replace(/[^\d]/g, '');
      if (/^(me|myself|owner|the owner|m[ií]|yo|a m[ií]|mi n[uú]mero|my number|my own number)$/i.test(to) || (own && digits.length >= 7 && own.replace(/[^\d]/g, '').endsWith(digits))) {
        return 'This is for the owner themselves: do not use send_message for it. Use do_task (e.g. "send me on WhatsApp: ..." or "send me a voice note saying ..."), which sends it into their own WhatsApp.';
      }
      // Sending waits for the owner's Yes on the phone (up to 30 s).
      const result = (await this.phones.command(this.rt?.phoneId, app, { to, text: message, send: text('send') === 'true' }, 45_000)) as Raw;
      return result?.sent === true ? this.finishAfter(JSON.stringify(result)) : JSON.stringify(result);
    }
    if (name === 'care_calls') {
      if (!this.onCare) return 'care calls are not available here';
      const result = this.onCare(text('action'), { days: text('days'), part: text('part'), time: text('time') });
      this.logCall(`care calls: ${text('action')} → ${result}`.slice(0, 160));
      return result;
    }
    if (name === 'clear_screen') {
      const rt = this.rt;
      if (!rt) return 'no call';
      this.phones.toPhone(rt.phoneId, { type: 'card', card: { kind: 'screen', do: 'clear' } });
      this.logCall('screen cleared');
      return 'The animated screen is clear.';
    }
    if (name === 'screen_background') {
      const rt = this.rt;
      if (!rt) return 'no call';
      const spec = text('background').replace(/[^\p{L}\p{N}\p{Extended_Pictographic}\u200D\uFE0F#\s,]/gu, ' ').trim().slice(0, 80);
      if (!spec) return 'say the background: a colour, a scene or a design, or "auto"';
      this.phones.toPhone(rt.phoneId, { type: 'card', card: { kind: 'screen', do: `background ${spec}` } });
      this.logCall(`background: ${spec}`);
      return `The background is now: ${spec}.`;
    }
    if (name === 'screen_camera') {
      const rt = this.rt;
      if (!rt) return 'no call';
      const on = !/^(off|false|no|apaga)/i.test(text('on'));
      this.phones.toPhone(rt.phoneId, { type: 'face', expression: on ? 'cameraon' : 'cameraoff' });
      this.logCall(`screen camera ${on ? 'on' : 'off'}`);
      return on
        ? 'The camera of the animated screen is turning on (the phone may ask the owner once for permission). Its eyes now follow the owner, and it recognises the family added in Faro. You do not see the picture yourself: you are told who is in front.'
        : 'The camera of the animated screen is off.';
    }
    if (name === 'game') {
      this.gameOn(this.rt, 'game');
      const rt = this.rt;
      if (!rt) return 'no call';
      rt.screenAt = Date.now();
      const options = text('options').split(/[,;\n]+/).map((o) => o.trim()).filter(Boolean).slice(0, 6);
      if (options.length < 2) return 'give 2 to 6 options, separated by commas';
      const card = cleanCard({ kind: 'game', title: text('prompt'), options, answer: text('answer') });
      if (!card) return 'could not make that game';
      this.phones.toPhone(rt.phoneId, { type: 'card', card });
      this.logCall(`game: ${options.join(', ').slice(0, 80)}`);
      return 'On the screen. Ask the question in a few words and wait: what is touched comes back as a [tapped] message.';
    }
    if (name === 'show') {
      const rt = this.rt;
      if (!rt) return 'no call';
      const asked = text('thing');
      const color = text('color').toLowerCase();
      // "kaomoji gato": a face or little animal drawn with letters (the phone draws it big).
      if (/kaomoji/i.test(asked)) {
        const id = kaomojiFor(asked);
        if (!id) return `no kaomoji for that; there are: ${KAOMOJI_IDS.join(', ')}`;
        this.logCall(`show: kaomoji ${id}`);
        rt.screenAt = Date.now();
        this.phones.toPhone(rt.phoneId, { type: 'show', thing: 'kaomoji', color: (SHOW_COLORS as readonly string[]).includes(color) ? color : '', text: id, count: 1 });
        return `shown: kaomoji ${id}`;
      }
      const count = Math.max(1, Math.min(10, Number.parseInt(text('count'), 10) || 1));
      // "Otro perro", "un peine": beyond the screen's own pictures, any emoji of the phone, a
      // different one each time something is asked for again.
      const another = /(otr[oa]s?|another|different|diferente|distint[oa])/i.test(asked);
      const own = showThingFor(asked.replace(/(otr[oa]s?|another|different|diferente|distint[oa])\s*/gi, '').trim());
      if (!own || another) {
        const emoji = pickEmoji(asked, rt.shownEmoji ?? []);
        if (!emoji) return own ? 'shown' : 'nothing to draw for that: say so in a few words and offer something close';
        rt.shownEmoji = [emoji, ...(rt.shownEmoji ?? [])].slice(0, 12);
        this.logCall(`show: ${asked} (${emoji})`);
        rt.screenAt = Date.now();
        this.phones.toPhone(rt.phoneId, { type: 'show', thing: 'emoji', color: (SHOW_COLORS as readonly string[]).includes(color) ? color : '', text: emoji, count });
        return `shown: ${emojiLabel(emoji) || asked}`;
      }
      const thing = own;
      // A feeling asked for stays: the faces that follow the voice's words wait until it has been seen.
      if ((FACES as readonly string[]).includes(thing)) rt.faceAt = Date.now() + 8_000;
      this.logCall(`show: ${thing}${color ? ` ${color}` : ''}`);
      rt.screenAt = Date.now();
      this.phones.toPhone(rt.phoneId, {
        type: 'show',
        thing,
        color: (SHOW_COLORS as readonly string[]).includes(color) ? color : '',
        text: text('text').slice(0, 12),
        count,
      });
      return 'shown';
    }
    if (name === 'read_chat') {
      const chat = await this.recentChat(10, 6000).catch(() => '');
      return chat || 'The chat is empty.';
    }
    if (name === 'stop_task') return this.stopAll();
    if (name === 'go_standby') {
      // In the chat the owner reads or types: silence is not the end there.
      if (this.view === 'chat' && text('why') !== 'noise' && Date.now() - (this.rt?.lastHeardAt ?? 0) < CHAT_QUIET_MS) {
        this.logCall('standby refused: the owner is in the chat');
        return 'Not now: the owner is looking at the chat. Stay in the call quietly and wait.';
      }
      if (this.tasks.length || this.phoneJobs) {
        this.logCall('standby refused: work under way');
        return 'Not now: something you started is still under way. Stay in the call, say nothing more, and wait for its result.';
      }
      this.logCall('standby asked by the voice');
      return this.standbyAfter('', text('why') === 'noise' ? 'noise' : 'quiet');
    }
    if (name === 'end_call') {
      const rt = this.rt;
      if (!rt) return 'no call';
      rt.endAfterTurn = true;
      // If no goodbye comes, the call ends anyway.
      setTimeout(() => this.hangUp(rt), 10_000).unref();
      this.logCall('end_call asked');
      return 'Say a very short goodbye now (a few words). The call ends when you finish.';
    }
    if (name === 'mute_mic') {
      const on = text('on') !== 'false';
      const result = (await this.phones.command(this.rt?.phoneId, 'mute', { on }, 8_000).catch((e: unknown) => ({ error: e instanceof Error ? e.message : 'failed' }))) as Raw;
      if (result.error) return `could not: ${String(result.error)}`;
      return on ? 'Muted. Say only "Silenciado" or a word like it; you will hear nothing until they unmute with the button.' : 'Unmuted.';
    }
    if (name === 'answer_call' || name === 'decline_call') {
      const result = (await this.phones.command(this.rt?.phoneId, name === 'answer_call' ? 'answer' : 'decline', {}, 8_000).catch((e: unknown) => ({ error: e instanceof Error ? e.message : 'failed' }))) as Raw;
      if (result.error) return `could not: ${String(result.error)}`;
      if (this.rt) this.rt.ringing = false;
      return name === 'answer_call' ? 'Answered on the loudspeaker; this call with you ends now. Say nothing more.' : 'Declined.';
    }
    if (name === 'phone_call') {
      const to = text('to');
      if (!to) return 'say whom to call';
      return JSON.stringify(await this.phones.command(this.rt?.phoneId, 'call', { to }, 45_000));
    }
    if (name === 'set_alarm') {
      const time = /^(\d{1,2}):(\d{2})$/.exec(text('time'));
      const minutes = Number(text('minutes') || args.minutes || 0);
      if (time) return this.finishAfter(JSON.stringify(await this.phones.command(this.rt?.phoneId, 'alarm', { hour: Number(time[1]), minute: Number(time[2]), label: text('label') }, 10_000)));
      if (minutes > 0) return this.finishAfter(JSON.stringify(await this.phones.command(this.rt?.phoneId, 'timer', { seconds: Math.round(minutes * 60), label: text('label') }, 10_000)));
      return 'give time HH:MM or minutes';
    }
    if (name === 'close_app') {
      const app = text('name');
      if (!app) return 'say which app, or "all"';
      const all = /^(all|todas?|todo|todas las (apps|aplicaciones))$/i.test(app);
      if (this.rt) this.rt.musicAt = Date.now();
      const result = (await this.phones.command(this.rt?.phoneId, 'close', all ? { all: true } : { name: app }, 30_000)) as Raw;
      return result && !result.error && result.closed ? this.finishAfter(JSON.stringify(result), false) : JSON.stringify(result);
    }
    if (name === 'open_app') {
      const app = text('name');
      if (!app) return 'say which app';
      const result = (await this.phones.command(this.rt?.phoneId, 'open', { name: app }, 10_000)) as Raw;
      return result && !result.error && result.opened ? this.finishAfter(JSON.stringify(result), false) : JSON.stringify(result);
    }
    if (name === 'media_control') {
      const action = text('action');
      const value = Number(text('value') || '0');
      const params: Record<string, unknown> = { action };
      if (action === 'volume') params.level = value;
      else if (value > 0) params.steps = value;
      if (this.rt && ['volume-up', 'volume-down', 'volume'].includes(action)) this.rt.musicAt = Date.now();
      // "Reproduce lo que está", "dale play", "sigue": in a call the call holds the sound, so the
      // call says one line and hangs up, and the phone itself resumes what was there (no hunting
      // for a play button while the call keeps the music down).
      if (this.rt && action === 'play') {
        if (this.musicJustHandled()) return 'The music was already started a moment ago: do not start it again. Say in a few words that it is on.';
        return this.playAfterCall(this.rt, '');
      }
      if (this.rt && ['play', 'pause', 'toggle', 'next', 'previous'].includes(action)) this.rt.musicAt = Date.now();
      const result = (await this.phones.command(this.rt?.phoneId, 'media', params, 10_000)) as Raw;
      if (!result || result.error) return JSON.stringify(result);
      // Another song: the call ends at once, so it is heard (while the call lasts the music is kept down).
      if (this.rt && (action === 'next' || action === 'previous')) return this.standbyAfter(JSON.stringify(result), 'music');
      // Paused: done. A volume change is usually followed by another word: the call goes on.
      return action === 'pause' ? this.finishAfter(JSON.stringify(result)) : JSON.stringify(result);
    }
    if (name === 'search_memory') {
      const query = text('query');
      const found = (await this.request('memory.search', { query, agentId: await this.agentId(), limit: 5 }, 10_000)) as { results?: Array<{ snippet?: string }> };
      const snippets = (found.results ?? []).map((r) => (r.snippet ?? '').slice(0, 500)).filter(Boolean);
      return snippets.length ? snippets.join('\n---\n') : 'nothing found';
    }
    if (name === 'do_task' || name === 'ask_agent') {
      const request = text('request');
      if (MUSIC_WORDS.test(request) && this.musicJustHandled()) return 'The music is already handled by play_music / media_control: do not ask for it again.';
      // "Dale play", "reproduce lo que está": never a task for the agent (it would hunt for a button).
      if (JUST_PLAY.test(request.trim())) return this.runLiveTool('media_control', { action: 'play' });
      return this.consult(request);
    }
    return `unknown tool ${name}`;
  }

  /**
   * Requests passed from the voice call to the agent, by run. The call does not wait for them:
   * the voice model says it passed them on and goes on talking; when the agent finishes, its
   * answer reaches the model as a [result] message and the model tells the owner.
   */
  private tasks: Array<{ runId: string; request: string; at: number; lastNote: number; notes: number; timer?: NodeJS.Timeout; queued?: boolean }> = [];
  /** Phone tasks under way in this call (phone_task). */
  private phoneJobs = 0;
  private phoneGoals: Array<{ what: string; at: number }> = [];

  /**
   * What the agent is working on for the owner, after the call too (a task passed on by voice goes
   * on in the conversation): runs of the conversation not finished yet, with what was asked when it
   * is known. The animated screen shows it, so the agent is seen working instead of asleep.
   */
  private readonly working = new Map<string, { what: string; since: number; seen: number }>();

  private noteWork(runId: string, what: string): void {
    const now = Date.now();
    const known = this.working.get(runId);
    this.working.set(runId, { what: what || known?.what || '', since: known?.since ?? now, seen: now });
  }

  private trackWork(payload: Raw, finished: boolean): void {
    const runId = typeof payload.runId === 'string' ? payload.runId : '';
    if (!runId) return;
    if (finished) this.working.delete(runId);
    else this.noteWork(runId, this.tasks.find((t) => t.runId === runId)?.request ?? '');
  }

  /** The work under way now (agent runs and the phone's hands), oldest first. */
  work(): Array<{ what: string; since: number; kind: 'agent' | 'phone' }> {
    const now = Date.now();
    // A run that has said nothing for ten minutes is not waited for any more (its end was missed).
    for (const [runId, item] of this.working) if (now - item.seen > 600_000) this.working.delete(runId);
    const agent = [...this.working.values()].map((w) => ({ what: cleanWhat(w.what), since: w.since, kind: 'agent' as const }));
    const phone = this.phoneGoals.map((g) => ({ what: cleanWhat(g.what), since: g.at, kind: 'phone' as const }));
    return [...agent, ...phone].sort((a, b) => a.since - b.since);
  }
  /** Runs the owner stopped by voice: their answers are not told. */
  private readonly stoppedRuns = new Set<string>();
  /** When the owner last said stop: phone work started before then reports nothing. */
  private stoppedAt = 0;
  /** Stops the phone's hands (set by the app). */
  stopHands: () => void = () => {};

  /**
   * "Para", "déjalo", "cancela": everything under way for the owner stops for real, the agent's
   * runs and the phone's hands, and nothing of it is reported afterwards.
   */
  private async stopAll(): Promise<string> {
    this.stoppedAt = Date.now();
    const runs = this.tasks.map((t) => t.runId).filter(Boolean);
    if (this.running?.runId) runs.push(this.running.runId);
    if (this.stream.runId) runs.push(this.stream.runId);
    for (const task of this.tasks) clearInterval(task.timer);
    this.tasks = [];
    this.running = null;
    for (const runId of new Set(runs)) {
      this.stoppedRuns.add(runId);
      this.dropped.add(runId);
    }
    while (this.stoppedRuns.size > 50) this.stoppedRuns.delete(this.stoppedRuns.values().next().value as string);
    this.stopHands();
    const sessionKey = this.rt?.sessionKey ?? this.sessionKey;
    await this.request('chat.abort', { sessionKey }, 5000).catch(() => undefined);
    this.logCall(`stop_task: ${runs.length} run(s) stopped, hands stopped`);
    return 'Everything you were doing is stopped (tasks and the phone). Say in a few words that you stopped. Do not start it again, nor do it another way, unless they ask you again.';
  }

  private async consult(request: string): Promise<string> {
    this.onUsage('agentAsks');
    if (!request) return 'say what to do';
    // The answer is said aloud in the call, by the same assistant: it must be short and final.
    const message = `${CALL_ASK_MARK} ${CALL_ASK_NOTE}\n\n${request}`;
    // New work in the call: it stays (no stepping aside after the last answer).
    if (this.rt) {
      this.rt.lingerAfterTurn = false;
      clearTimeout(this.rt.linger);
    }
    // The same request again (the voice reconnected, or asked twice): one is enough.
    const same = (a: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (this.tasks.some((t) => same(t.request) === same(request))) {
      this.logCall(`do_task already under way: ${request.slice(0, 60)}`);
      return 'That is already under way: do not ask again. Say nothing about it, or at most that you are still on it, and wait for its result.';
    }
    const task: (typeof this.tasks)[number] = { runId: '', request, at: Date.now(), lastNote: Date.now(), notes: 0 };
    // The agent works on one thing at a time in a conversation: a second request sent meanwhile gets
    // mixed into the first (one answer for both, or the wrong one). It waits and starts right after.
    if (this.tasks.length > 0) {
      const current = this.tasks[0]?.request ?? '';
      task.queued = true;
      this.tasks.push(task);
      this.logCall(`do_task queued: ${request.slice(0, 80)}`);
      return `Queued: you are still on "${current.slice(0, 80)}"; this one starts as soon as that one is answered. Say ONE short line that you will do it right after, then WAIT. Each answer comes as its own ${RESULT_MARK} message.`;
    }
    this.tasks.push(task);
    const failed = await this.sendTask(task, message);
    if (failed) return failed;
    if (this.rt) this.rt.muteAfterTurn = true;
    return `Started. You are doing it now; it takes from a few seconds to a couple of minutes. Say ONE very short line that you are on it (e.g. "Dame un momento, lo miro") and then WAIT. Never mention the microphone, muting or that you will let them know: the microphone rests by itself. Do not answer the request yourself, do not guess, do not say it is done or that you cannot. Progress comes as ${PROGRESS_MARK} messages and the answer as a ${RESULT_MARK} message.`;
  }

  /** Sends a call's request to the agent; '' when it started, else what the voice should say. */
  private async sendTask(task: (typeof this.tasks)[number], message: string): Promise<string> {
    const rt = this.rt;
    task.queued = false;
    task.at = Date.now();
    task.lastNote = Date.now();
    this.logCall(`do_task start: ${task.request.slice(0, 80)}`);
    this.showTask(task.request);
    try {
      const sent = (await this.request('chat.send', { sessionKey: rt?.sessionKey ?? this.sessionKey, message, deliver: false, thinking: 'low', idempotencyKey: randomBytes(12).toString('hex') }, 10_000)) as { runId?: string } | undefined;
      if (typeof sent?.runId === 'string') {
        task.runId = sent.runId;
        this.noteWork(sent.runId, task.request);
      }
    } catch (e) {
      this.tasks = this.tasks.filter((t) => t !== task);
      this.logCall(`do_task failed to start: ${e instanceof Error ? e.message : 'error'}`);
      return `it could not be started: ${e instanceof Error ? e.message : 'error'}. Tell the owner plainly.`;
    }
    // While it works: one word if it takes a while with nothing new to tell (what it does is told
    // as it happens, from its tools), and a stop for work that hangs, so the agent is free again.
    task.timer = setInterval(() => {
      if (!this.tasks.includes(task)) return clearInterval(task.timer);
      if (Date.now() - task.at > TASK_LIMIT_MS) return void this.taskHung(task);
      if (!this.rt?.live || Date.now() - task.lastNote < 25_000 || task.notes >= 1) return;
      this.progress(task, 'still working on it');
    }, 5_000);
    task.timer.unref();
    return '';
  }

  /** Work that hangs (no answer for minutes): it is stopped, the owner told, and the next one goes. */
  private async taskHung(task: (typeof this.tasks)[number]): Promise<void> {
    clearInterval(task.timer);
    this.tasks = this.tasks.filter((t) => t !== task);
    if (task.runId) this.dropped.add(task.runId);
    this.logCall(`do_task stopped after ${Math.round((Date.now() - task.at) / 1000)} s with no answer: ${task.request.slice(0, 60)}`);
    await this.request('chat.abort', { sessionKey: this.rt?.sessionKey ?? this.sessionKey }, 5000).catch(() => undefined);
    this.tell(this.rt, `${RESULT_MARK} (${task.request.slice(0, 120)}) It got stuck and was stopped after a few minutes. Tell the owner plainly, and offer to try again.`);
    if (this.rt && !this.tasks.some((t) => !t.queued)) this.phones.toPhone(this.rt.phoneId, { type: 'face', expression: 'taskdone' });
    this.startQueued();
  }

  /** The next request that waited for the agent: it starts now. */
  private startQueued(): void {
    const next = this.tasks.find((t) => t.queued);
    if (!next) return;
    void this.sendTask(next, `${CALL_ASK_MARK} ${CALL_ASK_NOTE}\n\n${next.request}`).then((failed) => {
      if (failed) this.tell(this.rt, `${RESULT_MARK} (${next.request.slice(0, 120)}) ${failed}`);
    });
  }

  /** The Companion shows what the work is about (a small sign circling the face). */
  private showTask(about: string): void {
    const kind = taskKind(about);
    if (this.rt) this.phones.toPhone(this.rt.phoneId, { type: 'face', expression: `task${kind}` });
  }

  /** A word about what the work is doing now, for the voice to say in first person. */
  private progress(task: (typeof this.tasks)[number], what: string): void {
    task.lastNote = Date.now();
    task.notes++;
    this.logCall(`progress: ${what}`);
    this.tell(this.rt, `${PROGRESS_MARK} (${task.request.slice(0, 80)}) ${what}`, true);
  }

  /** The work behind a call's request used a tool: the voice can say what it is doing. */
  private onToolEvent(payload: Raw): void {
    if (!this.rt?.live || !this.tasks.length) return;
    const data = (payload.data ?? {}) as Raw;
    if (data.phase !== 'start' || typeof data.name !== 'string') return;
    const runId = typeof payload.runId === 'string' ? payload.runId : '';
    const task = this.tasks.find((t) => t.runId && t.runId === runId) ?? (runId ? undefined : this.tasks[0]);
    if (!task) return;
    const what = describeTool(data.name, data.args);
    if (taskKind(what) !== 'work') this.showTask(what);
    if (Date.now() - task.lastNote < 12_000 || task.notes >= 6) return;
    this.progress(task, what);
  }

  /**
   * The agent answered something not asked in the call (the owner wrote in the chat during it, or
   * a task finished on its own): the voice is told, so it knows what was done and never says it
   * cannot do what it just did.
   */
  private chatDone(payload: Raw): void {
    if (payload.state !== 'final') return;
    const said = speakable(textOf((payload.message as Raw | undefined)?.content));
    if (!said || isSilentReply(said)) return;
    const rt = this.rt;
    // Only what the owner asked: an answer to someone else (a family member on the shared
    // WhatsApp) is theirs, not something the call should hear about.
    void this.askedByOwner(typeof payload.sessionKey === 'string' ? payload.sessionKey : this.sessionKey).then((owner) => {
      if (!owner || this.rt !== rt) return;
      this.logCall(`chat answer shared with the call: ${said.slice(0, 80)}`);
      this.tell(rt, `${NOTE_MARK} ${said.slice(0, 1500)}`);
    });
  }

  /** Whether the last message the agent answered in that conversation was the owner's. */
  private async askedByOwner(sessionKey: string): Promise<boolean> {
    const history = (await this.request('chat.history', { sessionKey, limit: 8 }, 6000).catch(() => ({}))) as { messages?: Raw[] };
    const last = [...(history.messages ?? [])].reverse().find((m) => m.role === 'user');
    if (!last) return false;
    // The agent answering a call's transcript or a call's own request is not news for the call.
    if (textOf(last.content).trimStart().startsWith(CALL_MARK)) return false;
    // A command typed in the chat (/model, /new…): its reply is a technical listing, not news to say.
    if (/^\s*\//.test(textOf(last.content))) return false;
    return ((last.__openclaw ?? {}) as Raw).senderIsOwner !== false;
  }

  /** The agent finished a request from the call: its answer goes to the voice model to tell the owner. */
  private taskFinished(payload: Raw): boolean {
    if (!this.tasks.length) return false;
    const runId = typeof payload.runId === 'string' ? payload.runId : '';
    const index = runId ? this.tasks.findIndex((t) => t.runId === runId) : -1;
    // An answer without a run we know: the oldest request still waiting (the agent works one at a time).
    const waiting = this.tasks.findIndex((t) => !t.runId && !t.queued);
    const at = index >= 0 ? index : waiting;
    const task = at >= 0 ? this.tasks.splice(at, 1)[0] : undefined;
    if (!task) return false;
    const text =
      payload.state === 'final' ? speakable(textOf((payload.message as Raw | undefined)?.content)) : `it could not be done (${String(payload.state)}${typeof payload.errorMessage === 'string' ? `: ${payload.errorMessage}` : ''})`;
    clearInterval(task.timer);
    const raw = payload.state === 'final' ? textOf((payload.message as Raw | undefined)?.content) : '';
    const toSee = somethingToSee(raw);
    // The answer to read on the Companion screen meanwhile: the agent's own card, or one made from it.
    const card = payload.state === 'final' ? (cardMarkIn(raw) ?? guessCard(task.request, taskKind(task.request), raw)) : null;
    if (card && this.rt) this.phones.toPhone(this.rt.phoneId, { type: 'card', card });
    const answer = (isSilentReply(text) || !text ? 'done' : text.slice(0, 3000)) + (toSee ? `\n(${SEE_NOTE})` : '');
    if (toSee) this.phones.notify({ kind: 'done', title: this.agentName(), body: this.liveLang().startsWith('en') ? 'Tap to see what you asked for.' : 'Toca para ver lo que pediste.' });
    this.logCall(`do_task ${payload.state === 'final' ? 'done' : String(payload.state)} after ${Math.round((Date.now() - task.at) / 1000)} s${payload.state !== 'final' && typeof payload.errorMessage === 'string' ? `: ${payload.errorMessage.slice(0, 120)}` : ''}`);
    // The last request under way is answered: after telling it, the call ends by itself.
    const last = this.tasks.length === 0 && this.phoneJobs === 0 && payload.state === 'final';
    if (this.rt) this.micBack(this.rt);
    // A video on the screen: one line, then the call steps aside (the microphone would hear it).
    const spoken = last && card?.kind === 'video' ? this.standbyAfter('', 'video') : last ? this.finishAfter(answer, true, true) : answer;
    this.tell(this.rt, `${RESULT_MARK} (${task.request.slice(0, 120)}) ${spoken}`);
    if (this.rt && !this.tasks.some((t) => !t.queued)) this.phones.toPhone(this.rt.phoneId, { type: 'face', expression: this.tasks.length ? 'taskwork' : 'taskdone' });
    this.startQueued();
    return true;
  }


  /** What the owner has on Faro's screen (the chat, the animated screen…), from the app. */
  private view = '';
  /**
   * The owner moved between Faro's screens: not the end of the call. The quiet wait starts again,
   * and while they look at the chat (reading or typing) the call waits much longer before resting.
   */
  viewChanged(view: string): void {
    if (view !== this.view) this.logCall(`screen: ${view}${this.rt ? ' (in a call)' : ''}`);
    this.view = view;
    if (this.rt) this.rt.lastHeardAt = Date.now();
  }

  /** Who is in front of the phone (recognised by the camera on the phone), and whether a child. */
  private who: { name: string; minor: boolean; note: string; at: number } | null = null;

  /** The name of the child in front of the phone, if one was seen in the last two minutes. */
  private childInFront(): string | null {
    const w = this.who;
    return w?.minor && Date.now() - w.at < 120_000 ? w.name || 'a child' : null;
  }

  /**
   * The phone recognised someone (or nobody it knows any more). The call's voice is told, so it
   * greets them by name and, for a child, keeps to what is fine for a child.
   */
  whoChanged(name: string, minor: boolean, note = ''): void {
    const before = this.who;
    this.who = name ? { name, minor, note, at: Date.now() } : null;
    const rt = this.rt;
    if (!rt?.live || !rt.ready) return;
    // Told like any note: after the voice's sentence and after the owner's, never in the middle.
    if (name && (before?.name !== name || before.minor !== minor)) {
      this.tell(rt, `${WHO_MARK} ${name} is in front of the phone now${minor ? ', a child: talk to them simply and warmly, and only do what is fine for a child (games, stories, showing things, music, questions); never the owner\'s mail, messages, calendar, apps, purchases or private things' : ''}.${note ? ` How to be with ${name}: ${note}` : ''} Greet ${name} by name in a few words if you have not yet.`);
    }
    // Someone stepping away is not told: a note asks the voice for a turn, and it had nothing to say.
  }

  /**
   * A big button on the animated screen during a call (a story, a game, animals…): the call's voice
   * gets it as the owner's own words, so it tells the story, plays and shows things itself, instead
   * of the written chat doing it in another conversation.
   */
  said(text: string): boolean {
    const rt = this.rt;
    // Between two voice sessions of the same call: the next one hears it, nothing is lost.
    if (!rt?.live || !rt.ready) {
      if (!this.liveCall && !rt) return false;
      const line = `${SAY_MARK} (the owner pressed a button on the animated screen, meaning) ${text.slice(0, 400)}`;
      // A session is opening: it says it as soon as it is ready; between two sessions the next one does.
      if (rt) rt.ask = [rt.ask, line].filter(Boolean).join('\n\n');
      else this.liveSays.push(line);
      this.logCall(`screen button kept for the next voice session: ${text.slice(0, 50)}`);
      return true;
    }
    rt.screenAt = Date.now();
    rt.lastHeardAt = Date.now();
    this.logCall(`screen button: ${text.slice(0, 60)}`);
    this.gameOn(rt, text);
    rt.live.sendText(text.slice(0, 400));
    return true;
  }

  /**
   * The conversation open in Faro changed (a mode was chosen): the call talks to it. A call already
   * going on moves to it now, in a new voice session with that mode's role, not at the next call.
   */
  chooseSession(key: string, move = false): void {
    const rt = this.rt;
    if (!rt || !this.phones.inCall()) return this.setSession(key);
    if (sameSession(key, this.sessionKey)) return;
    // During a call only the owner's own choice (a mode, a conversation picked) moves it. Faro's
    // screens also say which conversation is open (the call button, a view opening): during a call
    // that is not a reason to restart the voice in another conversation (that broke games).
    if (!move || !rt.ready) {
      this.logCall(`Faro pointed the call at ${key.slice(0, 40)} during the call: kept where it is`);
      return;
    }
    const mode = modeOfSession(key);
    this.logCall(`conversation changed in Faro: the call moves to ${mode ? `the mode ${mode.id}` : 'the main conversation'}`);
    void this.realtimeMode(mode ?? null, rt.lang?.startsWith('en') ? 'mode' : 'modo');
  }

  /** Something touched on the animated screen (a game's card): the call's voice hears it. */
  tapped(text: string): boolean {
    const rt = this.rt;
    if (!rt?.live || !rt.ready) {
      if (!this.liveCall && !rt) return false;
      if (rt) rt.ask = [rt.ask, `${TAP_MARK} ${text.slice(0, 80)}`].filter(Boolean).join('\n\n');
      else this.liveSays.push(`${TAP_MARK} ${text.slice(0, 80)}`);
      return true;
    }
    rt.screenAt = Date.now();
    rt.lastHeardAt = Date.now();
    this.logCall(`tapped on the screen: ${text.slice(0, 40)}`);
    rt.live.sendText(`${TAP_MARK} ${text.slice(0, 80)}`);
    return true;
  }

  /** A request to the engine over this connection (for Faro's own settings, never for secrets out). */
  engine(method: string, params: unknown, timeoutMs = 20_000): Promise<unknown> {
    return this.request(method, params, timeoutMs);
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
  /** When the owner (or anyone) was last heard, and the voice last spoke: for the quiet standby. */
  lastHeardAt?: number;
  lastSaidAt?: number;
  /** Lines in the other language heard in a row (background voices). */
  foreign?: number;
  /** A long job started: the microphone rests after this turn, until its answer is back. */
  muteAfterTurn?: boolean;
  mutedForWork?: boolean;
  /** When the Companion's face last changed (it changes at most every few seconds). */
  faceAt?: number;
  phoneId: string;
  live: LiveSession | null;
  ready: boolean;
  /** The phone sends its sound (an older Faro Phone does not: the call stays the usual way). */
  streaming: boolean;
  timer: NodeJS.Timeout | undefined;
  turn: Turn | null;
  /** What the owner and the model are saying in this turn (pieces of the transcripts). */
  heard: string;
  said: string;
  /** Its last sentence and when it ended: a next turn that only says it again is not played. */
  prevSaid?: string;
  prevDoneAt?: number;
  /** The start of a turn held back a moment (nothing was said to it since its last one): it may be a repeat. */
  holding?: { pcm: string[]; at: number };
  /** This turn says again what it just said: not played, not written down. */
  dropping?: boolean;
  /** The call so far, line by line, for the conversation afterwards. */
  transcript: string[];
  /** A quick action's question, asked as the call opens. */
  ask: string | undefined;
  /** The conversation the call is in. */
  sessionKey: string;
  /** The owner asked to hang up, or what they asked is done: the call ends after the next answer. */
  endAfterTurn?: boolean;
  /** What they asked is done: after the last line the call keeps listening a few seconds for more, then waits. */
  lingerAfterTurn?: boolean;
  linger?: NodeJS.Timeout;
  /** The call ends by stepping aside (music, background voices, quiet): the wake phrase stays on longer. */
  standby?: boolean;
  /** When something was last put on the animated screen or touched there (a picture, a game). */
  screenAt?: number;
  /** After hanging up, the phone goes back to Faro's animated screen (false when an app was opened for them). */
  goHome?: boolean;
  hungUp?: boolean;
  /** When music was last started or controlled in this call: one actor plays it, once. */
  musicAt?: number;
  /** The agent's answers that came before the voice session was ready. */
  later?: Raw[];
  /** The call's language (es or en). */
  lang?: string;
  /** The phone is ringing and the owner was told. */
  ringing?: boolean;
  /** When the voice session was ready (for the minutes of realtime voice used). */
  openedAt?: number;
  /** The Gemini voice this session speaks with. */
  voice?: string;
  /** How many times this call's voice session was renewed (Google ends idle or long ones). */
  reopened?: number;
  /** The phone's line dropped: the session waits for it until this fires. */
  grace?: NodeJS.Timeout;
  /** When the voice last sent sound of its current answer (cleared when the answer ends). */
  talkingAt?: number;
  /** Results and notes that came while the voice was speaking: told when it finishes. */
  pending?: string[];
  /** Google's handle to resume this voice session (a reconnect keeps the conversation). */
  resume?: string;
  /** This session was opened with a handle (resumed): nothing to recap. */
  resumed?: boolean;
  /** What the owner said that the session before this one never answered, asked again here; cleared once it answers or asks for a tool. */
  replayed?: string;
  /** When the voice last asked for a tool. */
  toolsAt?: number;
  /** A safety net: what waits for the voice to finish is told anyway after a while. */
  flushTimer?: NodeJS.Timeout;
  /** When the voice last answered anything (sound, words, a tool, the end of a turn). */
  modelAt?: number;
  /** When it was told the owner had finished talking because no answer came. */
  nudgedAt?: number;
  /** Tool calls still running (their wait is not a hang). */
  toolsOut?: number;
  /** What the voice said that was already looked at for things to draw, and the last thing drawn. */
  drawnUpTo?: number;
  drawnAt?: number;
  drawnThing?: string;
  /** A game is on until then: things are drawn only by the voice's own show tool. */
  gameUntil?: number;
  /** The emoji shown lately (so "another one" is a different one). */
  shownEmoji?: string[];
  /** Until when a story is being told (its things are drawn as it names them). */
  storyUntil?: number;
  /** When it last called a tool. */
  toolAt?: number;
  /** Turn-taking for this voice session (core/src/turns.ts). */
  turns?: CallTurns;
}

/** The phone records and plays at 24 kHz in a realtime call (Faro Phone's Conversation). */
const PHONE_RATE = 24_000;

/** The voice model's tools: the agent for anything to do, and the quick ones it starts itself. */
/** No voice in the call for this long, and nothing under way: it says it waits, and waits for the wake phrase. */
const QUIET_STANDBY_MS = 5 * 60_000;
/** The same while the owner has the chat open (reading, typing). */
const CHAT_QUIET_MS = 5 * 60_000;
/** After the last thing is done: how long the call keeps listening for more before it steps aside. */
const LINGER_MS = 40_000;
/** The owner spoke and the voice says nothing for this long: it is told they finished. */
/** How long a new voice session gets to answer what it was asked again, before the agent takes it. */
const REPLAY_WAIT_MS = 9_000;
const STALL_NUDGE_MS = 2_500;
/** Still nothing this long after that: the voice session is renewed. */
const STALL_RENEW_MS = 7_000;
/** A request from a call that has not been answered in this long is stuck: it is stopped. */
const TASK_LIMIT_MS = 4 * 60_000;

const LIVE_TOOLS: LiveTool[] = [
  {
    name: 'do_task',
    description: 'Your own way to do or look up anything beyond talking: email, calendar, reminders, WhatsApp and messages, notes, the web, files, the server, the owner\'s accounts, or facts about their life that you do not know. Also anything for LATER ("at 4:30 do…", "tomorrow remind me…", "every Monday…"): pass it with the time in their words; the agent schedules it as an automation that runs at that time. Never just say you will do it later: without this call nothing happens. It takes from seconds to minutes; the answer comes later as a [result] message.',
    parameters: { request: 'What the owner wants, in their words, with every detail they gave.' },
    required: ['request'],
  },
  {
    name: 'play_music',
    description: 'Plays a song, artist, album, playlist or kind of music the owner NAMED, in YouTube Music, straight away. Not for "pon la música" with nothing named: that is media_control play.',
    parameters: { query: 'What they named: song, artist, album, "playlist <name>" or kind of music.' },
    required: ['query'],
  },
  {
    name: 'navigate',
    description: 'Starts directions in Google Maps on the phone (shown on the car screen with Android Auto).',
    parameters: { destination: 'Where to: an address, a place, "home", "nearest gas station"…', mode: 'd driving (default), w walking, b bicycle.' },
    required: ['destination'],
  },
  {
    name: 'phone_task',
    description: 'Does a whole task inside the phone\'s apps by itself, fast (book an Uber, find something in an app, change a setting…). Returns at once; the result comes later as a [result] message.',
    parameters: { task: 'What to do, with every detail the owner gave.' },
    required: ['task'],
  },
  {
    name: 'send_message',
    description: 'Writes a TEXT WhatsApp (or SMS) message to a contact or number on the phone at once and, with send true, sends it. Answers sent true only when it really went. Text only: for a voice note, audio, a photo or a file use do_task.',
    parameters: {
      to: 'The contact\'s name as the owner says it, or a number. Never the owner themselves: for "send it to me" use do_task.',
      text: 'The message, as the owner wants it.',
      app: 'whatsapp (default) or sms.',
      send: '"true" to send it now (only after the owner said yes to exactly this), "false" to leave it written for them.',
    },
    required: ['to', 'text'],
  },
  {
    name: 'show',
    silent: true,
    description:
      'Shows something on the Companion screen, in its glowing style, for about ten seconds: a face (happy, sad, angry, scared, shy, silly, calm, crying, love, surprised…), an animal, a thing, a shape, a colour, a letter, number or short word, or the weather (thing weather). Call it at once when they ask to see something, and say what it is; in a story, the animals and things you name are drawn by themselves (no need to call it for them).',
    parameters: {
      thing: 'What to show, named in Spanish or English: a face (happy, sad, angry…), any animal, object, food, vehicle, plant… (the phone has an emoji for almost everything: "peine", "tijeras", "dragón", "castillo"); "otro perro" shows a different one. Also "kaomoji <feeling or animal>" (a face drawn with letters: kaomoji gato, kaomoji risa, kaomoji fiesta), a playful touch now and then, never instead of the face or the pictures. Also: letter, number or word (with text), weather (with text), or a shape (circle, square, triangle, star, heart, diamond) with a color.',
      color: `Optional: ${SHOW_COLORS.join(', ')}.`,
      count: 'Optional: how many (1 to 10), e.g. 3 for "three stars".',
      text: 'For letter, number or word: what to show (up to 12 characters). For weather: the sky and the temperature, e.g. "rain 18", "sun 25", "snow -2" (sky: sun, partly, cloudy, rain, storm, snow, fog, wind, night).',
    },
    required: ['thing'],
  },
  {
    name: 'read_chat',
    description: 'Reads the latest messages of your chat with the owner (this conversation and the main one), where you also answer: news, lists, results. Use it whenever they ask about something in the chat or something you told them there.',
    parameters: {},
  },
  {
    name: 'stop_task',
    description: 'Stops at once everything you are doing for the owner: tasks under way and the phone\'s hands. Use it the moment they say stop, para, déjalo, cancela, ya no, espera.',
    parameters: {},
  },
  {
    name: 'care_calls',
    description: 'Your own calls to the owner (good morning, check-ins, reminders, ideas, the evening call), at the times set in Care. Change them when they ask: "mañana no me llames" (pause 1), "pausa una semana" (pause 7), "vuelve a llamarme" (resume), "no me llames más" (off), "llámame a las 10 por la mañana" (time morning 10:00), "no me llames por la tarde" (drop afternoon), "llámame menos" (less).',
    parameters: {
      action: 'pause, resume, off, time, drop or less',
      days: 'For pause: how many days (1 to 30).',
      part: 'For time or drop: morning, midday, afternoon or evening.',
      time: 'For time: HH:MM, 24-hour.',
    },
    required: ['action'],
  },
  {
    name: 'clear_screen',
    description: 'Clears the animated screen: closes the video, card, game or drawing on it. Use it when they say clear, clean or close the screen, quita eso, cierra el vídeo, limpia la pantalla.',
    parameters: {},
  },
  {
    name: 'screen_background',
    description: 'Changes the animated screen\'s background (it stays until changed). A colour, the weather, a scene or a design, moving softly behind the face.',
    parameters: {
      background: 'Words in English: up to three colours (red, blue, purple, pink, gold… or #rrggbb) up to three sceneries drawn one over another, and up to four emojis that float over it. Sceneries: city, moon, mountains, desert, beach, lighthouse, flowers, forest, ocean, waves, sunset, sun, stars, space, planets, meteors, aurora, rainbow, fireworks, clouds, fog, rain, storm, snow, wind, leaves, birds, balloons, fish, fireflies, bubbles, hearts, confetti, dots, stripes. E.g. "blue", "city stars moon", "beach sunset birds", "stars purple pink", "pink 🐱 ❤️". "auto" for the sky of the hour.',
    },
    required: ['background'],
  },
  {
    name: 'screen_camera',
    description: 'Turns the animated screen\'s camera on or off. On: the face\'s eyes follow the owner and the family added in Faro (menu, Family faces) is recognised, so you are told who is in front. You never see the picture itself. Use it when they ask you to look at them, see where they are, recognise them, or to turn the camera off.',
    parameters: { on: '"on" or "off"' },
    required: ['on'],
  },
  {
    name: 'game',
    description: 'A touch game on the animated screen: big cards the owner (often a child) taps to answer. Use it for games and practice: which one is the cat, find the letter A, which is red, how many. Then ask the question and wait for what is touched.',
    parameters: {
      prompt: 'The question shown above the cards, short, in the owner\'s language (e.g. "¿Dónde está el gato?").',
      options: 'The cards, 2 to 6, separated by commas: animals or things by English name (cat, dog, car), a shape with a colour (star red, circle blue), a letter, a number or a short word.',
      answer: 'The right card, exactly as written in options (empty when any answer is fine).',
    },
    required: ['options'],
  },
  {
    name: 'go_standby',
    description: 'Stops listening and waits for the wake phrase, after one short line. Use it when what you hear is not said to you and goes on (a TV, a video, other people talking, another language than the owner\'s, talk unrelated to your conversation), or when the owner is plainly done or gone.',
    parameters: { why: 'noise (other voices, TV) or quiet (nothing more to do)' },
    required: [],
  },
  {
    name: 'end_call',
    description: 'Hangs up this call, after a very short goodbye. Use it when the owner asks to hang up or says goodbye to end the call.',
    parameters: {},
    required: [],
  },
  {
    name: 'mute_mic',
    description: 'Mutes the phone\'s microphone in this call (the call goes on). They unmute it with the button.',
    parameters: { on: '"true" to mute (default), "false" to unmute.' },
    required: [],
  },
  {
    name: 'answer_call',
    description: 'Answers the phone call that is ringing now, on the loudspeaker. Only when the owner says yes.',
    parameters: {},
    required: [],
  },
  {
    name: 'decline_call',
    description: 'Declines the phone call that is ringing now.',
    parameters: {},
    required: [],
  },
  {
    name: 'phone_call',
    description: 'Phones a contact or number from the owner\'s phone at once.',
    parameters: { to: 'The contact\'s name as the owner says it, or a number.' },
    required: ['to'],
  },
  {
    name: 'set_alarm',
    description: 'Sets an alarm (time) or a timer (minutes) in the phone\'s clock.',
    parameters: { time: 'For an alarm: HH:MM, 24 h.', minutes: 'For a timer: how many minutes.', label: 'Optional name.' },
    required: [],
  },
  {
    name: 'open_app',
    description: 'Opens an app on the owner\'s phone straight away. Answers whether it opened.',
    parameters: { name: 'The app\'s name as the owner says it: WhatsApp, Gmail, Camera, Spotify…' },
    required: ['name'],
  },
  {
    name: 'close_app',
    description: 'Closes an app on the owner\'s phone as a person does: opens the recent apps and swipes its card away ("all" closes them all). Answers whether it really closed.',
    parameters: { name: 'The app\'s name as the owner says it (YouTube Music, WhatsApp…), or "all".' },
    required: ['name'],
  },
  {
    name: 'media_control',
    description: 'Controls the music and the volume on the phone without touching the screen. Answers whether sound is playing and the volume (0-100) afterwards.',
    parameters: {
      action: 'One of: play, pause, toggle, next, previous, volume-up, volume-down, volume, mute, unmute (all for the MUSIC), voice-up, voice-down (YOUR voice in this call).',
      value: 'For volume: the level 0-100. For volume-up / volume-down: how many steps (default 2).',
    },
    required: ['action'],
  },
  {
    name: 'search_memory',
    description: 'Searches what the owner told the agent before (notes, people, dates, past conversations).',
    parameters: { query: 'What to look for.' },
    required: ['query'],
  },
];

/** A call's transcript, added to the conversation afterwards (the agent need not answer it). */
export const CALL_MARK = '📞';
const CALL_NOTE = 'Voice call (transcript, for your memory only. What the owner asked in the call was already handled by the call itself, music, apps, messages and tasks included: never do any of it again, and reply NO_REPLY):';
/** How long a call's voice session waits for a phone whose line dropped. */
const LINE_GRACE_MS = 45_000;
/** Words from the agent for the call's voice to say. */
const SAY_MARK = '[say]';
/** A call made again within this long goes on from the last one. */
const FOLLOW_ON_MS = 10 * 60_000;
/** Whether a request is fine to do for a child (no mail, messages, calendar, files, apps, money). */
export function childSafe(request: string): boolean {
  const kind = taskKind(request);
  if (['mail', 'message', 'calendar', 'file', 'phone', 'home'].includes(kind)) return false;
  return !/compr|buy|pag[ao]|pay|precio de|tarjeta|card number|banco|bank|contraseñ|password|clave|key|borra|delete|envía|send|llama a|call /i.test(request);
}

/** What a request or a step is about, for the sign the Companion shows while it works. */
export function taskKind(text: string): string {
  const t = text.toLowerCase();
  if (/correo|email|e-mail|mail|inbox|bandeja/.test(t)) return 'mail';
  if (/tiempo|clima|weather|lluvia|temperatura|forecast|pron[oó]stico/.test(t)) return 'weather';
  if (/calendario|calendar|agenda|cita|reuni[oó]n|evento|event|meeting/.test(t)) return 'calendar';
  if (/whatsapp|mensaje|message|sms|chat|telegram/.test(t)) return 'message';
  if (/m[uú]sica|music|canci[oó]n|song|spotify|youtube/.test(t)) return 'music';
  if (/archivo|file|documento|document|pdf|excel|word/.test(t)) return 'file';
  if (/tel[eé]fono|phone|app\b|aplicaci[oó]n|screen|pantalla/.test(t)) return 'phone';
  if (/luces|light|casa|home|termostato|thermostat/.test(t)) return 'home';
  if (/busca|search|web|internet|google|noticias|news|navega|browse|p[aá]gina|page/.test(t)) return 'web';
  return 'work';
}

/** Who is in front of the phone (recognised by its camera). */
const WHO_MARK = '[in front]';
/** What was touched on the screen in a game. */
const TAP_MARK = '[tapped]';
/** The call so far, given to a renewed voice session. */
const SO_FAR_MARK = '[call so far]';
/** The answer to something the voice started (do_task, phone_task). */
const RESULT_MARK = '[result]';
/** "Pon la música" with nothing named: play what was there. */
const GENERIC_MUSIC = /^(la |mi |tu |algo de |un poco de |some |the |my )?(m[uú]sica|music|canci[oó]n|songs?|v[ií]deo|algo|lo que (sea|est[aá]|estaba|hab[ií]a|hay|ten[ií]a|tengo)( puest[oa]| ah[ií]| sonando| en pantalla)?|what(ever)? (was|is) (playing|there|on)|play|resume|reproduce|reproducir|reanuda|sigue|contin[uú]a|dale( al)? play)$/i;
/** Only "press play" / "play what is there", however it was worded: the phone resumes it itself. */
export const JUST_PLAY = /^(por favor,? ?|please,? ?)?(dale( al)? play|press play|hit play|pulsa (el )?play|toca (el )?play|play|resume|reproduce|reprod[uú]ce(lo|la)|reproducir|reanuda|ponl[oa] a sonar)( (el |the )?(bot[oó]n|button)( de play)?)?( (lo|la|el|what|whatever)( que)? ?(est[aá]|hay|estaba|hab[ií]a|is|was)?( there| playing| on| puest[oa]| ah[ií]| sonando| en (la )?pantalla| en youtube( music)?)*| (la |el |the |my |mi )?(m[uú]sica|music|canci[oó]n|song|v[ií]deo))?( (en|in|on) (youtube music|youtube|yt music))?[.!]*$/i;
/** A request about music (for keeping one actor on it). */
const MUSIC_WORDS = /\b(m[uú]sica|music|canci[oó]n|song|playlist|lista de (reproducci[oó]n|m[uú]sica)|reproduc|youtube music|spotify|pon(me)? (la|una|algo)|dale play)\b/i;
/** The phone is ringing (or stopped). */
const RING_MARK = '[phone]';
/** What the agent did from the chat during a call, for the voice to know. */
const NOTE_MARK = '[done meanwhile]';
/** The call log on disk turns over at this size. */
const CALL_LOG_MAX = 5 * 1024 * 1024;

/**
 * How many times this call's voice was renewed lately. Google ends a session every several minutes,
 * so a long call renews many times: only renewals close together (a session that would not hold)
 * count towards giving up on the realtime voice.
 */
function renewsSoFar(rt: { reopened?: number; openedAt?: number }): number {
  return rt.openedAt && Date.now() - rt.openedAt > 90_000 ? 0 : (rt.reopened ?? 0);
}
/** The owner spoke to the agent while the call rested for work. */
const ASIDE_MARK = '[owner while you work]';
/** What that work is doing now. */
const PROGRESS_MARK = '[progress]';

/** A tool the work used, as a few plain words the voice can turn into "estoy …". */
export function describeTool(name: string, args: unknown): string {
  const text = JSON.stringify(args ?? '').toLowerCase();
  const n = name.toLowerCase();
  if (/faro-phone|phone/.test(text) || n.includes('phone')) return 'using the owner\'s phone';
  if (/gmail|mail|correo|inbox/.test(text) || n.includes('mail')) return 'reading the email';
  if (/calendar|calendario|event/.test(text) || n.includes('calendar')) return 'checking the calendar';
  if (/whatsapp|message/.test(text) || n.includes('message')) return 'with the messages';
  if (n.includes('browser') || n.includes('fetch') || /https?:\/\//.test(text)) return 'looking at a web page';
  if (n.includes('search')) return n.includes('memory') ? 'looking in the memory' : 'searching the web';
  if (n.includes('cron') || /remind|recordatorio/.test(text)) return 'with the reminders';
  if (n === 'read' || n === 'write' || n === 'edit' || n.includes('file')) return 'with some files';
  if (n.includes('exec') || n.includes('bash') || n.includes('shell')) return 'working on the server';
  return 'working on it';
}
/** An answer that holds something to look at (a picture, a file, a link, a table), not only words. */
export function somethingToSee(text: string): boolean {
  return /^MEDIA:|!\[[^\]]*\]\(|\]\(https?:|https?:\/\/\S|\.(png|jpe?g|webp|gif|pdf|mp4|glb)\b|^\s*\|.*\|\s*$/im.test(text);
}
const SEE_NOTE = 'It also has something to look at (a picture, a document or a link): after saying the main point, add in a few words that you leave it on their screen.';
/** Said while the call rests for work: the agent's name, or a word to stop it. */
const STOP_WORDS = /\b(para|parar|detente|det[eé]n|cancela|cancelar|d[eé]jalo|espera|ya no|stop|cancel|wait|never ?mind)\b/i;

/** A request from the voice call to the agent. */
export const CALL_ASK_MARK = '📞';
const CALL_ASK_NOTE =
  `(Request from the owner in a live voice call. Do it fully and well now, taking the time it needs (for anything to look up, follow your web-research skill: several searches, read the pages, check they are current; for videos or music, youtube-search): quality matters more than speed. Then answer with the result in one to three short spoken sentences, first person, no lists, links or markdown: your answer is read aloud in the call. Do not use the phone's say command for it. If you need something from them, ask one short question. Web things go to your own browser on the server first; when the task needs what only the phone has (its photos or files, an app signed in there), use the phone: that is fine during the call. When there is something to read on the screen, end with a card mark as your notes explain. A file you made (a picture, a document, a video) goes on its own line as MEDIA: <path>: it opens on the owner's screen by itself, so never tell them to look for it in the chat.)`;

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

/** A mode's text for the voice: without what is only for written replies ([[show …]] marks), which it would read aloud. */
export function voicePrompt(prompt: string): string {
  if (!prompt) return '';
  return `\n${prompt.replace(/;?\s*in a written reply by adding \[\[show[^]*?\]\]\.\s*/g, '. ').replace(/\[\[[^\]]*\]\]/g, '')}`;
}

/** What was asked, short and readable for the screen (no marks or notes). */
function cleanWhat(what: string): string {
  const line = what.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  return line.length > 90 ? `${line.slice(0, 88).trimEnd()}…` : line;
}

/** "Dame un momento", "voy a revisarlo", "let me check": it says it will look into something. */
/** It said it would do something ("lo hago", "comenzaré ahora mismo", "I'll do it at 4:30"). */
export function promisedToDo(said: string): boolean {
  return /(comenzar[ée]|empezar[ée]|lo hago|lo har[ée]|me pongo|voy a (hacer|preparar|programar|empezar|crear|buscar)|ahora mismo|lo programo|lo dejo programado|i'?ll (do|start|get|schedule|set)|i will (do|start|schedule)|right away|on it)/i.test(said);
}

export function promisedToCheck(said: string): boolean {
  return /(dame un (momento|segundo)|un momento|un segundito|d[ée]jame (ver|revisar|mirar|comprobar|buscar|consultar)|voy a (revisar|mirar|comprobar|ver|buscar|consultar)|ahora (lo )?(reviso|miro|compruebo|busco)|lo (reviso|miro|compruebo|busco)|let me (check|look|see|find)|one (moment|sec)|give me a (sec|second|moment)|i'?ll (check|look))/i.test(said);
}

const PROMISE_NUDGE =
  '(You said you would check, do or schedule something, but you called no tool, so nothing is happening. Call do_task now with exactly what they asked, with any time they gave (the agent schedules it), then tell them in a few words. Do not repeat what you already said. If nothing was asked of you, say nothing.)';

/** How long the start of a possible repeat is held before it is played anyway (its words are late). */
const REPEAT_HOLD_MS = 1400;

/** A turn that may repeat the last one: it comes soon after it, and nobody has spoken since. */
function mayRepeat(rt: Realtime): boolean {
  if (!rt.prevSaid || !rt.prevDoneAt || Date.now() - rt.prevDoneAt > 15_000) return false;
  return !rt.heard.trim() && (rt.lastHeardAt ?? 0) <= rt.prevDoneAt;
}

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Whether what it is saying now only repeats what it just said: 'repeat', 'new', or 'unsure' while
 * there are too few words to tell (`whole`: the turn is over, so what there is decides).
 */
export function repeatOf(now: string, before: string, whole = false): 'repeat' | 'new' | 'unsure' {
  const a = plain(now);
  const b = plain(before);
  if (!a) return whole ? 'new' : 'unsure';
  if (!b) return 'new';
  const words = a.split(' ');
  if (b.includes(a)) return words.length >= 4 || whole ? 'repeat' : 'unsure';
  // Its first words are not in the last sentence: something new.
  return 'new';
}
