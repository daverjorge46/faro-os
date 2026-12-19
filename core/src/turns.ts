/**
 * Turn-taking in voice calls (ideas from LiveKit Agents and Pipecat, on Faro's own pieces).
 *
 * The realtime voice (Gemini Live) still hears everything and still notices when the owner starts
 * talking, but it no longer decides alone when they have finished: a small model on this server
 * listens to how the phrase ends (core/turn/turn_detect.py, Smart Turn v3 + Silero VAD) and closes
 * the turn as soon as the phrase is finished, or waits while the owner only pauses to think. The
 * voice's own end-of-turn is set long and stays as a safety net.
 *
 * And while the agent speaks, a sound that stops it on the phone (a cough, a door, a short "ajá")
 * no longer throws its answer away: what the voice hears waits a moment until it is clear whether
 * someone is really talking; if not, the phone plays the rest of the answer from where it was cut.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export interface TurnEnd {
  /** model: the phrase sounded finished; silence: a long silence; long: a very long turn. */
  why: 'model' | 'silence' | 'long';
  p?: number;
  silence: number;
  ms?: number;
}

export interface TurnEvents {
  start(back: number): void;
  end(event: TurnEnd): void;
  short(voiced: number): void;
  wait?(p: number, silence: number): void;
  /** The detector stopped working (the call goes on with the voice deciding alone). */
  lost?(): void;
}

export interface TurnStream {
  feed(pcm: string, rate: number): void;
  agent(on: boolean): void;
  close(): void;
}

const here = dirname(fileURLToPath(import.meta.url));

/** The detector process: one for every call, started on the first call that needs it. */
export class TurnService {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private failed = '';
  private readonly streams = new Map<string, TurnEvents>();
  private seq = 0;
  private readonly python: string;
  private readonly script: string;
  private readonly models: string;

  constructor(options: { python?: string; script?: string; models?: string } = {}) {
    this.python = options.python ?? process.env.FARO_TURN_PYTHON ?? '/opt/faro/stt-venv/bin/python3';
    this.script = options.script ?? join(here, '..', 'turn', 'turn_detect.py');
    this.models = options.models ?? process.env.FARO_TURN_MODELS ?? '/opt/faro/turn-models';
  }

  /** Why turn-taking is not available ('' when it is). */
  missing(): string {
    if (process.env.FARO_TURN === 'off') return 'turned off (FARO_TURN=off)';
    if (this.failed) return this.failed;
    for (const [what, path] of [
      ['python', this.python],
      ['detector', this.script],
      ['VAD model', join(this.models, 'silero_vad.onnx')],
      ['turn model', join(this.models, 'smart-turn-v3.onnx')],
    ] as const) {
      if (!existsSync(path)) return `${what} not installed (${path})`;
    }
    return '';
  }

  open(events: TurnEvents): TurnStream | null {
    if (this.missing() || !this.start()) return null;
    const id = `c${++this.seq}`;
    this.streams.set(id, events);
    const write = (message: Record<string, unknown>) => {
      if (this.proc?.stdin.writable) this.proc.stdin.write(`${JSON.stringify({ id, ...message })}\n`);
    };
    return {
      feed: (pcm, rate) => (pcm ? write({ pcm, rate }) : undefined),
      agent: (on) => write({ agent: on }),
      close: () => {
        this.streams.delete(id);
        write({ close: true });
      },
    };
  }

  private start(): boolean {
    if (this.proc) return true;
    try {
      const proc = spawn(this.python, [this.script], {
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', FARO_TURN_MODELS: this.models, OMP_NUM_THREADS: '1', ...pickTurnEnv() },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.proc = proc;
      let errors = '';
      proc.stderr.on('data', (chunk: Buffer) => {
        errors = `${errors}${chunk.toString()}`.slice(-400);
      });
      createInterface({ input: proc.stdout }).on('line', (line) => this.line(line));
      proc.on('error', (error) => this.lose(`could not start: ${error.message}`));
      proc.on('exit', (code) => this.lose(`stopped (${code ?? 'signal'})${errors ? `: ${errors.trim().split('\n').pop()}` : ''}`));
      proc.stdin.on('error', () => undefined);
      return true;
    } catch (error) {
      this.lose(`could not start: ${error instanceof Error ? error.message : 'error'}`);
      return false;
    }
  }

  private lose(reason: string): void {
    if (!this.proc) return;
    this.proc = null;
    // Three failures and it is left off until Faro restarts (a broken install should not retry forever).
    this.failures += 1;
    if (this.failures >= 3) this.failed = reason.slice(0, 200);
    const streams = [...this.streams.values()];
    this.streams.clear();
    for (const events of streams) events.lost?.();
  }

  private failures = 0;

  private line(line: string): void {
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const on = typeof event.id === 'string' ? this.streams.get(event.id) : undefined;
    if (!on) return;
    if (event.ev === 'start') on.start(Number(event.back) || 0);
    else if (event.ev === 'end') on.end({ why: (event.why as TurnEnd['why']) ?? 'silence', p: typeof event.p === 'number' ? event.p : undefined, silence: Number(event.silence) || 0, ms: typeof event.ms === 'number' ? event.ms : undefined });
    else if (event.ev === 'short') on.short(Number(event.voiced) || 0);
    else if (event.ev === 'wait') on.wait?.(Number(event.p) || 0, Number(event.silence) || 0);
  }
}

function pickTurnEnv(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env).filter(([k, v]) => k.startsWith('FARO_TURN_') && typeof v === 'string')) as Record<string, string>;
}

/** 24 kHz, 16-bit mono: bytes per millisecond (the phone and the voice both). */
const BYTES_PER_MS = 48;
/** How long a sound that stopped the agent may be held before it is clear what it was. */
const HOLD_MS = 900;
/** After a real interruption, what the voice still sends of the old answer is not played (until it stops). */
const MUTE_OLD_MS = 1500;
/** A little of what was already heard is played again, so the agent picks up its sentence naturally. */
const BACKUP_MS = 400;
/** After closing a turn, how long the voice may take to start answering before sound flows again. */
const QUIET_AFTER_END_MS = 4000;

export interface CallTurnsIO {
  /** Sound to the realtime voice. */
  toVoice(pcm: string): void;
  /** Tell the realtime voice the owner has finished (it answers now). */
  endOfSpeech(): void;
  /** The voice's sound to the phone. */
  toPhone(pcm: string): void;
  log(line: string): void;
  now?(): number;
}

interface Hold {
  at: number;
  tail: string[];
  voice: string[];
  phone: string[];
  timer: NodeJS.Timeout;
}

/** One call's turn-taking: between the phone, the realtime voice and the detector. */
export class CallTurns {
  private readonly io: CallTurnsIO;
  private stream: TurnStream | null = null;
  /** The answer being played (its sound, for playing again after a false interruption). */
  private answer: Array<{ pcm: string; ms: number }> = [];
  private newAnswer = true;
  /** When the phone will have played everything sent so far. */
  private playEnd = 0;
  private hold: Hold | null = null;
  /** After a real interruption: the old answer's last pieces are not played. */
  private muteOldUntil = 0;
  /** The owner's turn: when it started and ended (by the detector), and if the voice already answered. */
  private turnAt = 0;
  private endedAt = 0;
  private endedBy = '';
  private voiceAt = 0;
  private readonly silent = new Map<number, string>();
  /**
   * After the turn was closed here: the voice is sent nothing until it answers (or the owner speaks
   * again), because more sound, even silence, makes Google keep listening and wait out its own end.
   */
  private quietSince = 0;
  private recent: Array<{ pcm: string; ms: number }> = [];
  /** For the call's log: how turns ended and how fast the voice answered. */
  readonly stats = { turns: 0, byModel: 0, bySilence: 0, resumed: 0, interrupted: 0, latencies: [] as number[] };

  constructor(io: CallTurnsIO, service: Pick<TurnService, 'open'> | null) {
    this.io = io;
    this.stream =
      service?.open({
        start: (back) => this.started(back),
        end: (event) => this.ended(event),
        short: (voiced) => this.short(voiced),
        lost: () => {
          this.stream = null;
          this.io.log('turn-taking stopped: the voice decides alone for the rest of the call');
        },
      }) ?? null;
  }

  /** The detector is listening (else the voice decides alone, as before). */
  get active(): boolean {
    return !!this.stream;
  }

  private now(): number {
    return this.io.now?.() ?? Date.now();
  }

  /** Sound from the phone. */
  fromPhone(pcm: string): void {
    this.stream?.feed(pcm, 24_000);
    if (this.quietSince) {
      if (this.now() - this.quietSince < QUIET_AFTER_END_MS) {
        this.recent.push({ pcm, ms: Math.floor((pcm.length * 3) / 4 / BYTES_PER_MS) });
        let kept = this.recent.reduce((n, p) => n + p.ms, 0);
        while (kept > 1500 && this.recent.length > 1) kept -= this.recent.shift()!.ms;
        return;
      }
      this.quietSince = 0;
      this.recent = [];
    }
    if (this.hold) {
      // Held: the voice hears silence meanwhile (it keeps its timing; nothing reaches it twice).
      this.hold.phone.push(pcm);
      this.io.toVoice(this.silence(pcm));
      return;
    }
    this.io.toVoice(pcm);
  }

  /** Sound from the voice, for the phone. */
  fromVoice(pcm: string): void {
    const now = this.now();
    if (now < this.muteOldUntil) return;
    if (this.newAnswer) {
      this.answer = [];
      this.newAnswer = false;
    }
    this.quietSince = 0;
    this.recent = [];
    const ms = Math.floor((pcm.length * 3) / 4 / BYTES_PER_MS);
    this.answer.push({ pcm, ms });
    // Some minutes at most are kept (a very long story is cut at its start).
    while (this.answer.length > 3000) this.answer.shift();
    if (!this.voiceAt || this.voiceAt < this.turnAt) {
      this.voiceAt = now;
      if (this.endedAt && this.endedAt >= this.turnAt) {
        const waited = now - this.endedAt;
        this.stats.latencies = [...this.stats.latencies, waited].slice(-50);
        this.io.log(`turn: ${this.endedBy}, the voice answered ${waited} ms later`);
      } else if (this.turnAt) {
        this.io.log('turn: the voice answered before the phrase was judged finished');
      }
    }
    if (this.hold) {
      this.hold.voice.push(pcm);
      return;
    }
    this.playEnd = Math.max(this.playEnd, now) + ms;
    this.io.toPhone(pcm);
  }

  /** The voice finished an answer (what comes next is a new one). */
  voiceTurnDone(): void {
    this.newAnswer = true;
    this.muteOldUntil = 0;
  }

  /** The voice stopped its answer because the owner talked over it. */
  voiceInterrupted(): void {
    this.playEnd = this.now();
    this.newAnswer = true;
    this.muteOldUntil = 0;
  }

  /**
   * The phone stopped the agent's voice: someone (or something) sounded over it. If the agent was
   * really speaking, what the voice hears is held until the detector says whether it is a person.
   */
  phoneCut(): void {
    const now = this.now();
    const left = this.playEnd - now;
    this.playEnd = now;
    if (!this.stream || left < 150 || this.hold) return;
    const tail = this.tail(left + BACKUP_MS);
    this.stream.agent(true);
    this.hold = { at: now, tail, voice: [], phone: [], timer: setTimeout(() => this.resume('nothing said'), HOLD_MS) };
    this.hold.timer.unref?.();
  }

  close(): void {
    if (this.hold) clearTimeout(this.hold.timer);
    this.hold = null;
    this.stream?.close();
    this.stream = null;
  }

  private started(back: number): void {
    this.turnAt = this.now();
    if (this.quietSince) {
      // The owner goes on talking: the voice hears it, from the start of the new words.
      this.quietSince = 0;
      const out: string[] = [];
      let need = back;
      for (let i = this.recent.length - 1; i >= 0 && need > 0; i--) {
        out.unshift(this.recent[i]!.pcm);
        need -= this.recent[i]!.ms;
      }
      this.recent = [];
      for (const pcm of out) this.io.toVoice(pcm);
    }
    this.stats.turns += 1;
    if (!this.hold) return;
    // Someone is really talking over the agent: what was held goes to the voice (which stops its
    // answer), and what it still sends of the old answer is not played.
    const hold = this.hold;
    this.hold = null;
    clearTimeout(hold.timer);
    this.stream?.agent(false);
    this.stats.interrupted += 1;
    this.muteOldUntil = this.now() + MUTE_OLD_MS;
    for (const pcm of hold.phone) this.io.toVoice(pcm);
    this.io.log('turn: the owner talked over the agent (it stops)');
  }

  private short(voiced: number): void {
    if (this.hold) this.resume(`a short sound (${voiced} ms)`);
  }

  private resume(why: string): void {
    const hold = this.hold;
    if (!hold) return;
    this.hold = null;
    clearTimeout(hold.timer);
    this.stream?.agent(false);
    this.stats.resumed += 1;
    const now = this.now();
    for (const pcm of [...hold.tail, ...hold.voice]) {
      this.playEnd = Math.max(this.playEnd, now) + Math.floor((pcm.length * 3) / 4 / BYTES_PER_MS);
      this.io.toPhone(pcm);
    }
    this.io.log(`turn: not a real interruption (${why}), the agent went on`);
  }

  private ended(event: TurnEnd): void {
    const now = this.now();
    this.endedAt = now;
    this.endedBy = event.why === 'model' ? `phrase finished (${Math.round((event.p ?? 0) * 100)}%, ${event.silence} ms of silence)` : event.why === 'long' ? 'a very long turn' : `${event.silence} ms of silence`;
    if (event.why === 'model') this.stats.byModel += 1;
    else this.stats.bySilence += 1;
    // The voice is already answering: nothing to tell it.
    if (this.voiceAt >= this.turnAt && this.turnAt) return;
    this.io.endOfSpeech();
    this.quietSince = now;
    this.recent = [];
  }

  /** The last `ms` of the answer being played. */
  private tail(ms: number): string[] {
    const out: string[] = [];
    let need = ms;
    for (let i = this.answer.length - 1; i >= 0 && need > 0; i--) {
      const piece = this.answer[i]!;
      if (piece.ms <= need) {
        out.unshift(piece.pcm);
        need -= piece.ms;
      } else {
        const bytes = Buffer.from(piece.pcm, 'base64');
        const keep = Math.min(bytes.length, need * BYTES_PER_MS) & ~1;
        out.unshift(bytes.subarray(bytes.length - keep).toString('base64'));
        need = 0;
      }
    }
    return out;
  }

  private silence(pcm: string): string {
    const bytes = Math.floor((pcm.length * 3) / 4) & ~1;
    let out = this.silent.get(bytes);
    if (!out) {
      out = Buffer.alloc(bytes).toString('base64');
      if (this.silent.size < 16) this.silent.set(bytes, out);
    }
    return out;
  }
}
