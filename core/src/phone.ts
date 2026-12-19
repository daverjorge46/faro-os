import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import type { Config } from './config.ts';

/**
 * Faro Phone: the owner's own Android app, which lets the agent see and use the phone.
 *
 * The app keeps one outbound WebSocket to /faro-phone-app/<key>. The key comes from the
 * link the owner opened on the phone; only its hash is stored. The agent reaches the phone
 * through a local socket that only the agent's group can open, never through the internet.
 */

export const PHONE_APP_PATH = '/faro-phone-app/';
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const REVALIDATE_MS = 30_000;
const UPGRADES_PER_MINUTE = 20;
const KEEP_SHOTS = 40;

export const PHONE_COMMANDS = ['info', 'apps', 'open', 'close', 'screenshot', 'tree', 'tap', 'longpress', 'swipe', 'scroll', 'type', 'key', 'say', 'done', 'confirm', 'wait', 'notifications', 'point', 'play', 'navigate', 'media', 'contacts', 'whatsapp', 'sms', 'call', 'alarm', 'timer', 'run', 'hangup', 'mute', 'answer', 'decline', 'location', 'calendar', 'photo'] as const;
export type PhoneCommand = (typeof PHONE_COMMANDS)[number];

export interface PhoneView {
  id: string;
  model: string;
  android: string;
  version: string;
  screen: { w: number; h: number } | null;
  connectedAt: number;
  lastCommandAt: number | null;
  /** A call with the agent is on in Faro Phone. */
  inCall: boolean;
  /** False when the phone connected only to talk (its phone control is off). */
  control: boolean;
  /** How the phone last turned a phrase of a call into text (on the phone, or why not). */
  hearing?: string;
}

interface Pending {
  resolve(value: Record<string, unknown>): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

interface Connected {
  ws: WebSocket;
  keyHash: string;
  view: PhoneView;
  pending: Map<string, Pending>;
}

export class PhoneError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface PhoneOptions {
  server: http.Server;
  config: Config;
  clientIp(req: http.IncomingMessage): string;
  /** The stored hash of this key when it may connect now (phones on, key current), else undefined. */
  keyHashFor(key: string): string | undefined;
  agentName(): string;
  /** Where the agent's local socket and screenshots go; empty turns the agent side off (tests). */
  inboxDir: string;
}

export function isPhoneCommand(value: unknown): value is PhoneCommand {
  return typeof value === 'string' && (PHONE_COMMANDS as readonly string[]).includes(value);
}

function str(value: unknown, max = 80): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

export class PhoneChannel {
  private readonly phones = new Map<string, Connected>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false });
  private readonly attempts = new Map<string, number[]>();
  private readonly revalidate: NodeJS.Timeout;
  private agentSocket: http.Server | undefined;
  private readonly options: PhoneOptions;

  constructor(options: PhoneOptions) {
    this.options = options;
    options.server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://faro.invalid');
      if (!url.pathname.startsWith(PHONE_APP_PATH)) return;
      const refuse = (status: number, reason: string) => {
        this.note(`refused ${status} ${reason}`);
        socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      };
      // The app sends no Origin; a page in some browser would, and has no business here.
      if (req.headers.origin && req.headers.origin !== options.config.origin) return refuse(403, 'Forbidden');
      if (!this.allow(options.clientIp(req))) return refuse(429, 'Too Many Requests');
      const keyHash = options.keyHashFor(url.pathname.slice(PHONE_APP_PATH.length));
      if (!keyHash) return refuse(401, 'Unauthorized');
      this.wss.handleUpgrade(req, socket, head, (ws) => this.adopt(ws, keyHash, url.pathname.slice(PHONE_APP_PATH.length)));
    });
    // A link the owner closed, or phones switched off, ends the live connection too.
    this.revalidate = setInterval(() => {
      for (const phone of this.phones.values()) if (!this.stillAllowed(phone)) phone.ws.close(4401, 'link closed');
    }, REVALIDATE_MS);
    this.revalidate.unref();
    if (options.inboxDir) this.openAgentSocket();
  }

  private keys = new Map<WebSocket, string>();
  /** When the agent last looked at or touched a phone's screen (not counting speech). */
  lastActionAt = 0;
  /** Where what the owner says in the phone's bubble goes (the agent's chat). */
  onAsk: ((text: string, heardMs?: number) => Promise<void>) | undefined;
  /** Makes words into the agent's own voice, when it can (set by Faro: the engine's voice). */
  voiceFor: ((text: string) => Promise<{ data: string; mime: string } | null>) | undefined;
  /** A whole task done by the phone's hands (set by the app). */
  onTask: ((goal: string, phoneId?: string) => Promise<Record<string, unknown>>) | undefined;
  /** In a realtime call, words the agent says on the phone are said by the call's voice (true when taken). */
  sayInCall: ((text: string) => boolean) | undefined;
  /** Turns a phrase recorded on the phone into text (faro-stt). */
  onTranscribe: ((audio: Buffer, lang: string) => Promise<string>) | undefined;
  /** A phone's call with the agent started or ended (its voice language with it, and the conversation chosen on the car screen). */
  /** Stop pressed on the phone while the hands work. */
  onStopHands: (() => void) | undefined;
  /** A phone connected with this key: it is the one phone of this Faro. */
  onAdopted: ((keyHash: string) => void) | undefined;
  onRinging: ((phoneId: string, state: 'ringing' | 'offhook' | 'idle', number: string, name: string) => void) | undefined;
  onCall: ((phoneId: string, on: boolean, lang: string, session?: string, ask?: string, dropped?: boolean) => void) | undefined;
  /** What the car screen lists: the modes and the latest conversations. */
  onMenu: (() => Promise<Record<string, unknown>>) | undefined;
  /** Live sound from a phone in a realtime call: PCM16 mono, base64. */
  onAudio: ((phoneId: string, pcm: string) => void) | undefined;
  /** The owner spoke over the agent in a realtime call: its voice stops. */
  onInterrupt: ((phoneId: string) => void) | undefined;
  /** Words the phone heard while the call's microphone rested for work (text only). */
  onAside: ((phoneId: string, text: string) => void) | undefined;
  private readonly recent: Array<{ at: number; result: string }> = [];

  /** The last connection attempts, so the owner can see why a phone does not connect. */
  connectionLog(): Array<{ at: number; result: string }> {
    return [...this.recent];
  }

  private note(result: string): void {
    this.recent.unshift({ at: Date.now(), result });
    this.recent.length = Math.min(this.recent.length, 30);
  }

  private stillAllowed(phone: Connected): boolean {
    const key = this.keys.get(phone.ws);
    return key !== undefined && this.options.keyHashFor(key) === phone.keyHash;
  }

  private allow(ip: string): boolean {
    const now = Date.now();
    const recent = (this.attempts.get(ip) ?? []).filter((at) => now - at < 60_000);
    recent.push(now);
    this.attempts.set(ip, recent);
    if (this.attempts.size > 5000) this.attempts.clear();
    return recent.length <= (ip.startsWith('ask:') ? 40 : UPGRADES_PER_MINUTE);
  }

  private adopt(ws: WebSocket, keyHash: string, key: string): void {
    const id = keyHash.slice(0, 10);
    // The same phone reconnecting replaces its old connection.
    this.phones.get(id)?.ws.close(4000, 'replaced');
    // One phone per Faro: a newly linked phone replaces any other.
    for (const other of this.phones.values()) if (other.keyHash !== keyHash) other.ws.close(4001, 'replaced by another phone');
    this.onAdopted?.(keyHash);
    const phone: Connected = {
      ws,
      keyHash,
      pending: new Map(),
      view: { id, model: 'Android', android: '', version: '', screen: null, connectedAt: Date.now(), lastCommandAt: null, inCall: false, control: true },
    };
    this.keys.set(ws, key);
    this.phones.set(id, phone);
    this.note('connected');
    ws.send(JSON.stringify({ type: 'welcome', agent: this.options.agentName() }));
    this.sendMenu(ws);

    ws.on('message', (data, binary) => {
      if (binary) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        const screen = msg.screen as { w?: unknown; h?: unknown } | undefined;
        phone.view.model = str(msg.model) || 'Android';
        phone.view.android = str(msg.android, 20);
        phone.view.version = str(msg.version, 20);
        phone.view.control = msg.control !== false;
        phone.view.screen = typeof screen?.w === 'number' && typeof screen?.h === 'number' ? { w: screen.w, h: screen.h } : null;
        return;
      }
      if (msg.type === 'call') {
        const was = phone.view.inCall;
        phone.view.inCall = msg.on === true;
        this.note(phone.view.inCall ? 'call: started' : 'call: ended');
        const session = typeof msg.session === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,159}$/.test(msg.session) ? msg.session : undefined;
        // A quick action (car screen, the animated screen's options): the call starts with that request.
        const ask = typeof msg.ask === 'string' && msg.ask.trim() ? msg.ask.trim().slice(0, 800) : undefined;
        if (was !== phone.view.inCall) this.onCall?.(id, phone.view.inCall, str(msg.lang, 10), session, ask);
        // After a call the car screen's list of conversations is brought up to date.
        if (!phone.view.inCall) this.sendMenu(ws);
        return;
      }
      if (msg.type === 'stop-hands') {
        // Stop pressed on the phone's bubble while the hands were doing a task.
        this.note('hands: stopped from the phone');
        this.onStopHands?.();
        return;
      }
      if (msg.type === 'ringing') {
        // The phone rings (who: a contact's name, or a number), or stopped ringing.
        const state = msg.state === 'ringing' ? 'ringing' : msg.state === 'offhook' ? 'offhook' : 'idle';
        this.note(`phone ${state}`);
        this.onRinging?.(id, state, str(msg.number, 30), str(msg.name, 80));
        return;
      }
      if (msg.type === 'pcm' && typeof msg.data === 'string') {
        // About ten small frames a second, only during a call: no per-frame bookkeeping.
        if (phone.view.inCall && msg.data.length <= 64_000) this.onAudio?.(id, msg.data);
        return;
      }
      if (msg.type === 'note' && typeof msg.text === 'string') {
        // How the phone turned the last phrase into text (on the phone, or why not).
        this.note(`hearing: ${str(msg.text, 120)}`);
        phone.view.hearing = str(msg.text, 120);
        return;
      }
      if (msg.type === 'aside' && typeof msg.text === 'string') {
        if (phone.view.inCall) this.onAside?.(id, str(msg.text, 300));
        return;
      }
      if (msg.type === 'pcm-cancel') {
        if (phone.view.inCall) this.onInterrupt?.(id);
        return;
      }
      if (msg.type === 'ask-audio' && typeof msg.data === 'string') {
        const heard = (text: string) => ws.send(JSON.stringify({ type: 'heard', text }));
        const fail = (error: string) => ws.send(JSON.stringify({ type: 'asked', ok: false, error }));
        if (!this.onTranscribe || !this.onAsk) return fail('not available');
        if (!this.allow(`ask:${id}`)) return fail('too many messages, wait a minute');
        const audio = Buffer.from(msg.data, 'base64');
        if (!audio.length || audio.length > 12 * 1024 * 1024) return fail('audio missing or too long');
        phone.view.lastCommandAt = Date.now();
        const ask = this.onAsk;
        const started = Date.now();
        this.onTranscribe(audio, str(msg.lang, 10))
          .then(async (text) => {
            const said = text.trim();
            heard(said);
            if (!said) return;
            this.note('ask: spoken on the phone');
            await ask(said, Date.now() - started);
          })
          .catch((error: unknown) => fail(error instanceof Error ? error.message : 'error'));
        return;
      }
      if (msg.type === 'ask' && typeof msg.text === 'string') {
        const reply = (ok: boolean, error?: string) => ws.send(JSON.stringify({ type: 'asked', ok, ...(error ? { error } : {}) }));
        if (!this.onAsk) return reply(false, 'not available');
        if (!this.allow(`ask:${id}`)) return reply(false, 'too many messages, wait a minute');
        phone.view.lastCommandAt = Date.now();
        this.note('ask: from the phone');
        // A phrase of a call the phone turned into text itself (how long that took, in ms).
        const heard = typeof msg.heard === 'number' && msg.heard >= 0 ? Math.min(msg.heard, 60_000) : 0;
        this.onAsk(msg.text, heard).then(
          () => reply(true),
          (error: unknown) => reply(false, error instanceof Error ? error.message : 'error'),
        );
        return;
      }
      if (msg.type === 'res' && typeof msg.id === 'string') {
        const waiting = phone.pending.get(msg.id);
        if (!waiting) return;
        phone.pending.delete(msg.id);
        clearTimeout(waiting.timer);
        if (msg.ok === true) waiting.resolve((msg.result ?? {}) as Record<string, unknown>);
        else waiting.reject(new PhoneError(502, str(msg.error, 300) || 'the phone could not do that'));
      }
    });
    const gone = () => {
      if (this.keys.has(ws)) this.note('disconnected');
      if (phone.view.inCall && this.phones.get(id)?.ws === ws) {
        phone.view.inCall = false;
        // The line dropped mid-call: the call may come back in a moment (see the voice's grace).
        this.onCall?.(id, false, '', undefined, undefined, true);
      }
      this.keys.delete(ws);
      if (this.phones.get(id)?.ws === ws) this.phones.delete(id);
      for (const waiting of phone.pending.values()) {
        clearTimeout(waiting.timer);
        waiting.reject(new PhoneError(503, 'the phone disconnected'));
      }
      phone.pending.clear();
    };
    ws.on('close', gone);
    ws.on('error', gone);
  }

  /** A notification for every connected phone (the app shows it only when Faro is not on screen). */
  notify(message: { kind: 'done' | 'approval'; title: string; body: string }): void {
    const text = JSON.stringify({ type: 'notify', ...message });
    for (const p of this.phones.values()) if (p.ws.readyState === WebSocket.OPEN) p.ws.send(text);
  }

  /** Some phone is in a call with the agent. */
  inCall(): boolean {
    return [...this.phones.values()].some((p) => p.view.inCall && p.ws.readyState === WebSocket.OPEN);
  }

  /** The car screen's menu (modes, latest conversations), for Android Auto. */
  private sendMenu(ws: WebSocket): void {
    void this.onMenu?.()
      .then((menu) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'car-menu', ...menu }));
      })
      .catch(() => undefined);
  }

  /** Sends to one phone, if it is connected. */
  toPhone(id: string, message: Record<string, unknown>): void {
    const phone = this.phones.get(id);
    if (phone && phone.ws.readyState === WebSocket.OPEN) phone.ws.send(JSON.stringify(message));
  }

  /** Sends to every connected phone. */
  toAll(message: Record<string, unknown>): void {
    const text = JSON.stringify(message);
    for (const phone of this.phones.values()) if (phone.ws.readyState === WebSocket.OPEN) phone.ws.send(text);
  }

  /** Sends to every phone in a call (the agent's voice). */
  toCall(message: Record<string, unknown>): void {
    const text = JSON.stringify(message);
    for (const p of this.phones.values()) if (p.view.inCall && p.ws.readyState === WebSocket.OPEN) p.ws.send(text);
  }

  list(): PhoneView[] {
    return [...this.phones.values()].map((p) => ({ ...p.view }));
  }

  /** Sends one command to a phone (the only one connected, when no id is given). */
  command(phoneId: string | undefined, cmd: PhoneCommand, args: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<Record<string, unknown>> {
    const phones = [...this.phones.values()];
    const phone = phoneId ? this.phones.get(phoneId) : phones.length === 1 ? phones[0] : undefined;
    if (!phone) {
      if (phoneId) return Promise.reject(new PhoneError(404, 'that phone is not connected'));
      return Promise.reject(new PhoneError(phones.length ? 409 : 503, phones.length ? 'several phones are connected: say which one' : 'no phone is connected; open Faro Phone on the phone'));
    }
    if (phone.ws.readyState !== WebSocket.OPEN) return Promise.reject(new PhoneError(503, 'the phone disconnected'));
    const id = randomBytes(8).toString('hex');
    phone.view.lastCommandAt = Date.now();
    if (!['say', 'done', 'info', 'apps'].includes(cmd)) this.lastActionAt = Date.now();
    // How long each command took on the phone, to see where a slow task spends its time.
    const started = Date.now();
    const log = (result: string) => this.note(`${cmd}: ${result} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        phone.pending.delete(id);
        log('no answer');
        reject(new PhoneError(504, 'the phone did not answer in time'));
      }, timeoutMs);
      phone.pending.set(id, {
        resolve: (value) => {
          // What the owner may want to know, never what is on the screen or what was said.
          log(cmd === 'say' ? `ok (${String(value.voice ?? '')})` : 'ok');
          resolve(value);
        },
        reject: (error) => {
          log(`refused (${error.message.slice(0, 80)})`);
          reject(error);
        },
        timer,
      });
      phone.ws.send(JSON.stringify({ type: 'cmd', id, cmd, args }));
    });
  }

  /** Disconnects every phone (the owner closed all links). */
  disconnectAll(): void {
    for (const phone of this.phones.values()) phone.ws.close(4401, 'link closed');
  }

  // ---- the agent's side: a local socket only the agent's group can open ---------------------

  get socketPath(): string {
    return path.join(this.options.inboxDir, 'phone.sock');
  }

  private get shotsDir(): string {
    return path.join(this.options.inboxDir, 'phone-shots');
  }

  /** Saves a screenshot where the agent can open it, and forgets old ones. */
  saveShot(base64: string): string {
    fs.mkdirSync(this.shotsDir, { recursive: true, mode: 0o750 });
    const file = path.join(this.shotsDir, `${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`);
    fs.writeFileSync(file, Buffer.from(base64, 'base64'), { mode: 0o640 });
    const shots = fs.readdirSync(this.shotsDir).filter((f) => f.endsWith('.jpg')).sort();
    for (const old of shots.slice(0, Math.max(0, shots.length - KEEP_SHOTS))) fs.rmSync(path.join(this.shotsDir, old), { force: true });
    return file;
  }

  private openAgentSocket(): void {
    const socketPath = this.socketPath;
    fs.rmSync(socketPath, { force: true });
    const server = http.createServer((req, res) => {
      const reply = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(body));
      };
      void this.handleAgent(req)
        .then((body) => reply(200, body))
        .catch((error: unknown) => reply(error instanceof PhoneError ? error.status : 500, { error: error instanceof Error ? error.message : 'error' }));
    });
    server.on('error', (error) => console.error('[faro-core] phone socket:', error.message));
    server.listen(socketPath, () => {
      // Group: the inbox is setgid to the agent's group, so the agent may connect and nobody else.
      fs.chmodSync(socketPath, 0o660);
    });
    this.agentSocket = server;
  }

  private async handleAgent(req: http.IncomingMessage): Promise<unknown> {
    const url = new URL(req.url ?? '/', 'http://phone.invalid');
    if (req.method === 'GET' && url.pathname === '/phones') return { phones: this.list() };
    if (req.method !== 'POST' || url.pathname !== '/cmd') throw new PhoneError(404, 'GET /phones or POST /cmd');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > 64 * 1024) throw new PhoneError(413, 'too large');
      chunks.push(chunk as Buffer);
    }
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
    } catch {
      throw new PhoneError(400, 'malformed JSON');
    }
    const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? (body.args as Record<string, unknown>) : {};
    // A whole task for the phone's hands (a fast model on this server), not one command.
    if (body.cmd === 'task') {
      const goal = typeof args.goal === 'string' ? args.goal.trim().slice(0, 1000) : '';
      if (!goal) throw new PhoneError(400, 'task needs a goal');
      if (!this.onTask) throw new PhoneError(503, "the phone's hands are not available");
      try {
        return await this.onTask(goal, typeof body.phone === 'string' ? body.phone : undefined);
      } catch (error) {
        throw new PhoneError(409, error instanceof Error ? error.message : 'the task failed');
      }
    }
    if (!isPhoneCommand(body.cmd)) throw new PhoneError(400, `cmd is one of ${PHONE_COMMANDS.join(', ')}`);
    // A question waits for the owner's answer; waiting for the screen waits for the screen.
    const seconds = typeof args.seconds === 'number' && Number.isFinite(args.seconds) ? args.seconds : undefined;
    const timeoutMs =
      body.cmd === 'confirm'
        ? (Math.min(120, Math.max(10, seconds ?? 60)) + 10) * 1000
        : body.cmd === 'wait'
          ? (Math.min(25, Math.max(1, seconds ?? 10)) + 5) * 1000
          : body.cmd === 'run'
            ? 130_000
            : // A photo waits for the owner to take it with the camera; a location for a GPS fix.
              body.cmd === 'photo'
              ? 130_000
              : body.cmd === 'location'
              ? 40_000
              : // Sending and calling wait for the owner's Yes on the phone (up to 30 s).
              body.cmd === 'call' || ((body.cmd === 'whatsapp' || body.cmd === 'sms') && args.send === true)
              ? 45_000
              : undefined;
    // What the agent says aloud on the phone goes in its own voice (Faro's), not the phone's.
    const spoken = body.cmd === 'say' ? args.text : body.cmd === 'confirm' ? args.text : body.cmd === 'point' ? args.caption : undefined;
    // In a realtime call one voice speaks: the call's. The phone only shows the words.
    if (typeof spoken === 'string' && spoken.trim() && args.speak !== false && this.sayInCall?.(spoken)) args.speak = false;
    if (typeof spoken === 'string' && spoken.trim() && args.speak !== false && this.voiceFor) {
      const voice = (await this.voiceFor(spoken).catch(() => null)) ?? (await this.voiceFor(spoken).catch(() => null));
      if (voice) Object.assign(args, { audio: voice.data, mime: voice.mime });
    }
    const result = await this.command(typeof body.phone === 'string' ? body.phone : undefined, body.cmd, args, timeoutMs);
    if ((body.cmd === 'screenshot' || body.cmd === 'photo') && typeof result.data === 'string') {
      const { data, ...rest } = result;
      return { ...rest, file: this.saveShot(data) };
    }
    return result;
  }

  close(): void {
    clearInterval(this.revalidate);
    for (const phone of this.phones.values()) phone.ws.terminate();
    this.wss.close();
    if (this.agentSocket) {
      this.agentSocket.close();
      fs.rmSync(this.socketPath, { force: true });
    }
  }
}
