import { useCallback, useEffect, useRef, useState } from 'react';
import { lang, t } from './i18n.ts';
import { SentenceStream, VOICES, defaultVoice, speakable } from './speech.ts';
import type { Voice } from './speech.ts';
import type { ChatMessage, RunPhase } from './useAgent.ts';

/**
 * Voice conversation: the browser listens (Web Speech API), the agent answers
 * through the normal chat path, and the answer is spoken sentence by sentence
 * while it is still being written, using the engine's speech provider.
 */

export type VoiceState = 'off' | 'listening' | 'thinking' | 'speaking';

type Request = <T>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;

// The Web Speech API is not in TypeScript's DOM library.
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

const VOICE_KEY = 'faro.voice';
/** One sample of silence: playing it inside the tap that starts voice unlocks audio on iOS. */
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';
const SYNTHESIS_TIMEOUT_MS = 30_000;

export function storedVoice(): Voice {
  try {
    const id = localStorage.getItem(VOICE_KEY);
    return VOICES.find((v) => v.id === id) ?? defaultVoice(lang);
  } catch {
    return defaultVoice(lang);
  }
}

export function storeVoice(id: string): void {
  try {
    localStorage.setItem(VOICE_KEY, id);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

export function useVoice(input: {
  messages: ChatMessage[];
  phase: RunPhase;
  send: (text: string) => void;
  stop: () => void;
  request: Request;
}) {
  const [state, setState] = useState<VoiceState>('off');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const supported = typeof window !== 'undefined' && !!recognitionCtor();

  const latest = useRef(input);
  latest.current = input;
  const active = useRef(false);
  const voice = useRef<Voice>(storedVoice());
  const recognition = useRef<Recognition | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const wakeLock = useRef<{ release(): Promise<void> } | null>(null);

  // Playback: sentences are synthesized as soon as they exist and played strictly in order.
  const generation = useRef(0);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const engineSpeech = useRef(true);
  const triedConfigure = useRef(false);

  // The reply being spoken.
  const awaiting = useRef(false);
  const sawBusy = useRef(false);
  const knownIds = useRef<Set<string>>(new Set());
  const tracked = useRef<{ id: string; consumed: number; stream: SentenceStream } | null>(null);

  const stopPlayback = useCallback(() => {
    generation.current += 1;
    chain.current = Promise.resolve();
    audio.current?.pause();
    window.speechSynthesis?.cancel();
  }, []);

  /** First use on a fresh install: point the engine's speech at the keyless Microsoft voices. */
  const configureEngineSpeech = useCallback(async () => {
    const { request } = latest.current;
    const { hash } = await request<{ hash?: string }>('config.get');
    await request('config.patch', {
      raw: JSON.stringify({
        talk: { provider: 'microsoft', providers: { microsoft: { voiceId: voice.current.id } } },
        tts: { provider: 'microsoft', providers: { microsoft: { enabled: true } } },
      }),
      baseHash: hash,
      response: 'summary',
    });
  }, []);

  const synthesize = useCallback(
    async (text: string): Promise<string | null> => {
      if (!engineSpeech.current) return null;
      const call = () =>
        latest.current.request<{ audioBase64?: string; mimeType?: string }>(
          'talk.speak',
          { text, voiceId: voice.current.id, language: voice.current.locale },
          SYNTHESIS_TIMEOUT_MS,
        );
      try {
        let result;
        try {
          result = await call();
        } catch (cause) {
          if (triedConfigure.current || !/not configured/i.test(String(cause))) throw cause;
          triedConfigure.current = true;
          await configureEngineSpeech();
          result = await call();
        }
        if (!result.audioBase64) return null;
        const bytes = Uint8Array.from(atob(result.audioBase64), (c) => c.charCodeAt(0));
        return URL.createObjectURL(new Blob([bytes], { type: result.mimeType ?? 'audio/mpeg' }));
      } catch {
        // The engine's speech is unavailable; the device's own voice is better than silence.
        engineSpeech.current = false;
        return null;
      }
    },
    [configureEngineSpeech],
  );

  const playUrl = (url: string) =>
    new Promise<void>((resolve) => {
      const el = audio.current;
      if (!el) return resolve();
      const done = () => {
        el.onended = el.onerror = el.onpause = null;
        URL.revokeObjectURL(url);
        resolve();
      };
      el.onended = el.onerror = el.onpause = done;
      el.src = url;
      el.play().catch(done);
    });

  const playWithDevice = (text: string) =>
    new Promise<void>((resolve) => {
      if (!window.speechSynthesis) return resolve();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = voice.current.locale;
      // Some browsers never report the end (no voices installed, tab in background);
      // a generous deadline keeps the conversation from hanging on "speaking".
      const deadline = setTimeout(resolve, 4000 + text.length * 90);
      utterance.onend = utterance.onerror = () => {
        clearTimeout(deadline);
        resolve();
      };
      window.speechSynthesis.speak(utterance);
    });

  const enqueue = useCallback(
    (sentence: string) => {
      const text = speakable(sentence, t.voiceCodeNotice);
      if (!text) return;
      const mine = generation.current;
      const ready = synthesize(text);
      chain.current = chain.current.then(async () => {
        const url = await ready;
        if (mine !== generation.current) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        setState('speaking');
        await (url ? playUrl(url) : playWithDevice(text));
      });
    },
    [synthesize],
  );

  const listen = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor || !active.current) return;
    recognition.current?.abort();
    const rec = new Ctor();
    recognition.current = rec;
    rec.lang = voice.current.locale;
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = '';
    setInterim('');
    setState('listening');

    rec.onresult = (event) => {
      let text = '';
      let final = true;
      for (let i = 0; i < event.results.length; i++) {
        text += event.results[i]![0]!.transcript;
        final = final && event.results[i]!.isFinal;
      }
      setInterim(text);
      if (final) finalText = text.trim();
    };
    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError(t.voiceMicDenied);
        endRef.current();
      } else if (event.error === 'network') {
        setError(t.voiceNetwork);
      }
      // "no-speech" and "aborted" are normal: onend decides what happens next.
    };
    rec.onend = () => {
      if (recognition.current !== rec || !active.current) return;
      if (!finalText) return void setTimeout(() => recognition.current === rec && listen(), 250);
      setInterim('');
      setState('thinking');
      knownIds.current = new Set(latest.current.messages.map((m) => m.id));
      tracked.current = null;
      sawBusy.current = false;
      awaiting.current = true;
      latest.current.send(finalText);
    };
    try {
      rec.start();
    } catch {
      /* start() throws if called twice in quick succession; onend restarts it */
    }
  }, []);

  const end = useCallback(() => {
    active.current = false;
    awaiting.current = false;
    recognition.current?.abort();
    recognition.current = null;
    stopPlayback();
    void wakeLock.current?.release().catch(() => undefined);
    wakeLock.current = null;
    setInterim('');
    setState('off');
  }, [stopPlayback]);
  const endRef = useRef(end);
  endRef.current = end;

  const start = useCallback(() => {
    if (!recognitionCtor()) return setError(t.voiceUnsupported);
    setError('');
    active.current = true;
    engineSpeech.current = true;
    voice.current = storedVoice(); // may have been changed in Settings since the last conversation
    // Both must happen inside the tap: browsers only allow sound and the microphone from a gesture.
    audio.current ??= new Audio();
    audio.current.src = SILENCE;
    void audio.current.play().catch(() => undefined);
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } };
    void nav.wakeLock
      ?.request('screen')
      .then((lock) => (wakeLock.current = lock))
      .catch(() => undefined);
    listen();
  }, [listen]);

  /** Tap while the agent is thinking or speaking: stop it and listen again. */
  const interrupt = useCallback(() => {
    if (!active.current) return;
    stopPlayback();
    if (latest.current.phase !== 'idle') latest.current.stop();
    awaiting.current = false;
    listen();
  }, [listen, stopPlayback]);

  // Feed the reply to the speaker as it streams in.
  useEffect(() => {
    if (!active.current || !awaiting.current) return;
    const { messages, phase } = latest.current;
    if (phase !== 'idle') sawBusy.current = true;

    const reply = [...messages].reverse().find((m) => !knownIds.current.has(m.id) && m.role !== 'user');
    if (reply?.role === 'assistant') {
      if (tracked.current?.id !== reply.id) tracked.current = { id: reply.id, consumed: 0, stream: new SentenceStream() };
      const track = tracked.current;
      if (reply.text.length > track.consumed) {
        const delta = reply.text.slice(track.consumed);
        track.consumed = reply.text.length;
        for (const sentence of track.stream.push(delta)) enqueue(sentence);
      }
    }

    if (phase === 'idle' && sawBusy.current) {
      awaiting.current = false;
      for (const sentence of tracked.current?.stream.flush() ?? []) enqueue(sentence);
      const mine = generation.current;
      // When the last sentence has been spoken, it is the owner's turn again.
      chain.current = chain.current.then(() => {
        if (mine === generation.current && active.current) listen();
      });
    }
  }, [input.messages, input.phase, enqueue, listen]);

  useEffect(() => () => endRef.current(), []);

  return { supported, state, interim, error, start, end, interrupt };
}
