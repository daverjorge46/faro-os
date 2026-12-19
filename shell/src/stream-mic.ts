import type { Recognition } from './Voice.tsx';

/**
 * Spoken conversations with one microphone, open for the whole conversation.
 *
 * The browser's speech recognition opens and closes the microphone for every phrase:
 * phones chime, cut people off at the first breath and pause any music playing. Here the
 * microphone opens once; the page itself hears when a phrase starts and ends (by its
 * loudness against the room's own noise) and sends each phrase to this server, which
 * turns it into text (faro-stt). Nothing goes to an outside service.
 *
 * Shaped like the browser's recognizer, so the conversation code works with either.
 */

const PAUSE_KEY = 'faro.voice-pause';
export const PAUSES = [600, 800, 1200, 2000, 3000] as const;
const PREROLL_FRAMES = 18;
const MAX_PHRASE_MS = 25_000;
const WAIT_FOR_SPEECH_MS = 60_000;

export function pauseMs(): number {
  const stored = Number(localStorage.getItem(PAUSE_KEY));
  return (PAUSES as readonly number[]).includes(stored) ? stored : 1200;
}

export function setPauseMs(ms: number): void {
  localStorage.setItem(PAUSE_KEY, String(ms));
}

let available: boolean | undefined;
let probing: Promise<boolean> | undefined;

const SERVER_KEY = 'faro.voice-server';

/** The owner chose to try the server's speech to text (experimental; off by default). */
export function serverSpeechChosen(): boolean {
  try {
    return localStorage.getItem(SERVER_KEY) === 'on';
  } catch {
    return false;
  }
}

export function chooseServerSpeech(on: boolean): void {
  localStorage.setItem(SERVER_KEY, on ? 'on' : 'off');
}

/** Whether to use this server's speech to text: chosen by the owner, or the only way (no browser recognizer). */
export function serverSpeech(): boolean {
  if (available !== true) return false;
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return serverSpeechChosen() || !(w.SpeechRecognition ?? w.webkitSpeechRecognition);
}

export function probeServerSpeech(again = false): Promise<boolean> {
  if (again && available !== true) {
    available = undefined;
    probing = undefined;
  }
  if (available !== undefined) return Promise.resolve(available);
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') return Promise.resolve((available = false));
  probing ??= fetch('/faro/api/voice/stt')
    .then((r) => (r.ok ? (r.json() as Promise<{ available?: boolean }>) : { available: false }))
    .then((r) => (available = r.available === true))
    .catch(() => (available = false));
  return probing;
}

interface Microphone {
  stream: MediaStream;
  context: AudioContext;
  node: ScriptProcessorNode;
  source: MediaStreamAudioSourceNode;
}

let mic: Microphone | null = null;
let opening: Promise<Microphone> | null = null;
let current: StreamRecognition | null = null;

async function openMicrophone(): Promise<Microphone> {
  if (mic) return mic;
  opening ??= (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      // No echo cancellation or other voice effects: on Android they switch the phone into call mode,
      // which takes music off Bluetooth headphones and plays it on the speaker. The agent's own voice
      // is not heard back anyway: the conversation stops listening while it speaks.
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const node = context.createScriptProcessor(1024, 1, 1);
    node.onaudioprocess = (event) => current?.frame(event.inputBuffer.getChannelData(0), context.sampleRate);
    source.connect(node);
    // A processor only runs while connected to the output; it writes silence.
    node.connect(context.destination);
    mic = { stream, context, node, source };
    return mic;
  })().finally(() => {
    opening = null;
  });
  return opening;
}

/** Closes the microphone: the conversation is over. */
export function releaseMicrophone(): void {
  current = null;
  if (!mic) return;
  mic.node.onaudioprocess = null;
  mic.source.disconnect();
  mic.node.disconnect();
  for (const track of mic.stream.getTracks()) track.stop();
  void mic.context.close().catch(() => undefined);
  mic = null;
}

function rms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / samples.length);
}

/** 16 kHz mono WAV: small, and what the speech model wants. */
export function toWav(frames: Float32Array[], rate: number): Blob {
  const total = frames.reduce((n, f) => n + f.length, 0);
  const joined = new Float32Array(total);
  let at = 0;
  for (const f of frames) {
    joined.set(f, at);
    at += f.length;
  }
  const target = 16_000;
  const ratio = rate / target;
  const length = Math.floor(joined.length / ratio);
  const pcm = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const s = Math.max(-1, Math.min(1, joined[Math.floor(i * ratio)] ?? 0));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const header = new DataView(new ArrayBuffer(44));
  const text = (offset: number, value: string) => [...value].forEach((c, i) => header.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  header.setUint32(4, 36 + pcm.byteLength, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, target, true);
  header.setUint32(28, target * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  text(36, 'data');
  header.setUint32(40, pcm.byteLength, true);
  return new Blob([header.buffer, pcm.buffer], { type: 'audio/wav' });
}

export class StreamRecognition extends EventTarget implements Recognition {
  lang = 'es-US';
  continuous = false;
  interimResults = true;
  onresult: Recognition['onresult'] = null;
  onerror: Recognition['onerror'] = null;
  onstart: Recognition['onstart'] = null;
  onend: Recognition['onend'] = null;

  private readonly cancellation = new AbortController();
  private armed = false;
  private finished = false;
  private speaking = false;
  private loud = 0;
  private quietMs = 0;
  private phraseMs = 0;
  private waitedMs = 0;
  /** The room's own noise, learned while nobody speaks. */
  private floor = 0.004;
  /** How loud this person speaks in this phrase: the end of the phrase is measured against it. */
  private voice = 0;
  private readonly preroll: Float32Array[] = [];
  private phrase: Float32Array[] = [];
  private rate = 48_000;

  start(): void {
    if (this.armed || this.finished) return;
    this.armed = true;
    openMicrophone()
      .then((m) => {
        if (!this.armed) return;
        if (m.context.state === 'suspended') void m.context.resume();
        current = this;
        this.onstart?.();
      })
      .catch((error: unknown) => {
        if (this.finished) return;
        this.armed = false;
        const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
        this.onerror?.({ error: denied ? 'not-allowed' : 'audio-capture' });
        this.end();
      });
  }

  /** Stop listening: a phrase in progress is still sent. */
  stop(): void {
    if (this.finished) return;
    if (this.speaking && this.phrase.length) return void this.finish();
    this.end();
  }

  /** Drop everything, say nothing. */
  abort(): void {
    this.cancellation.abort();
    this.finished = true;
    this.armed = false;
    if (current === this) current = null;
  }

  /** Called for every slice of sound (about 20 ms) while this recognizer is the one listening. */
  frame(input: Float32Array, rate: number): void {
    if (!this.armed || this.finished) return;
    this.rate = rate;
    const samples = new Float32Array(input);
    const ms = (samples.length / rate) * 1000;
    const level = rms(samples);
    const threshold = Math.max(this.floor * 3, 0.006);
    if (!this.speaking) {
      this.preroll.push(samples);
      if (this.preroll.length > PREROLL_FRAMES) this.preroll.shift();
      if (level > threshold) this.loud++;
      else {
        this.loud = 0;
        this.floor = Math.min(0.05, this.floor * 0.98 + level * 0.02);
      }
      if (this.loud >= 3) {
        this.speaking = true;
        this.phrase = [...this.preroll];
        this.quietMs = 0;
        this.phraseMs = 0;
        this.voice = level;
        // Something is being said: the conversation code waits for it.
        this.emit('…', false);
      }
      this.waitedMs += ms;
      if (!this.speaking && this.waitedMs > WAIT_FOR_SPEECH_MS) this.end();
      return;
    }
    this.phrase.push(samples);
    this.phraseMs += ms;
    // Speaking is much louder than the room (music, a fan, the street): a phrase ends when the
    // sound falls well below the person's own voice, not only when the room goes silent.
    if (level > this.voice) this.voice = level;
    else this.voice = Math.max(level, this.voice * 0.999);
    const quietBelow = Math.max(threshold * 0.8, this.voice * 0.28);
    this.quietMs = level > quietBelow ? 0 : this.quietMs + ms;
    if (this.quietMs >= pauseMs() || this.phraseMs >= MAX_PHRASE_MS) void this.finish();
  }

  private emit(transcript: string, isFinal: boolean): void {
    const result = Object.assign([{ transcript }], { isFinal });
    this.onresult?.({ resultIndex: 0, results: [result] });
  }

  private async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    this.armed = false;
    if (current === this) current = null;
    const audio = toWav(this.phrase, this.rate);
    this.phrase = [];
    try {
      const response = await fetch(`/faro/api/voice/transcribe?lang=${encodeURIComponent(this.lang)}`, { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: audio, signal: this.cancellation.signal });
      const body = (await response.json().catch(() => ({}))) as { text?: string };
      if (this.cancellation.signal.aborted) return;
      const text = (body.text ?? '').trim();
      // Whisper sometimes "hears" a stock line in noise; those are not the person.
      if (response.ok && text && !/^[.…\s]*$/.test(text) && !/amara\.org|suscr[ií]bete al canal/i.test(text)) this.emit(text, true);
    } catch {
      if (!this.cancellation.signal.aborted) this.onerror?.({ error: 'network' });
    }
    if (!this.cancellation.signal.aborted) this.onend?.();
  }

  private end(): void {
    this.finished = true;
    this.armed = false;
    if (current === this) current = null;
    queueMicrotask(() => { if (!this.cancellation.signal.aborted) this.onend?.(); });
  }
}
