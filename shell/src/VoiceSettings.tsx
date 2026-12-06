import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Gateway } from './gateway.ts';
import { fill, t, lang } from './i18n.ts';
import { PAUSES, chooseServerSpeech, pauseMs, serverSpeechChosen, setPauseMs } from './stream-mic.ts';

interface VoiceConfig {
  speakerVoice: string;
  lang: string;
  pitch: string;
  rate: string;
}

/** Voices that speak Spanish and English alike come first: the agent answers in both. */
const VOICES: Array<{ id: string; label: string }> = [
  { id: 'en-US-AndrewMultilingualNeural', label: 'Andrew · ES/EN' },
  { id: 'en-US-BrianMultilingualNeural', label: 'Brian · ES/EN' },
  { id: 'en-US-AvaMultilingualNeural', label: 'Ava · ES/EN' },
  { id: 'en-US-EmmaMultilingualNeural', label: 'Emma · ES/EN' },
  { id: 'es-US-AlonsoNeural', label: 'Alonso · ES (US)' },
  { id: 'es-MX-JorgeNeural', label: 'Jorge · ES (MX)' },
  { id: 'es-ES-AlvaroNeural', label: 'Álvaro · ES (ES)' },
  { id: 'es-US-PalomaNeural', label: 'Paloma · ES (US)' },
  { id: 'es-MX-DaliaNeural', label: 'Dalia · ES (MX)' },
  { id: 'en-US-GuyNeural', label: 'Guy · EN' },
  { id: 'en-US-JennyNeural', label: 'Jenny · EN' },
];
const LANGS = ['es-US', 'es-MX', 'es-ES', 'en-US'];

const percent = (value: string) => Number.parseInt(value, 10) || 0;
const signed = (value: number) => `${value >= 0 ? '+' : ''}${value}%`;

/**
 * The voice the agent speaks with, in the chat and wherever else it talks.
 * It is the engine's own setting, read and written over the same live channel
 * the chat uses; nothing about it is kept in Faro.
 */
export function VoiceSection({ agentName, onError }: { agentName: string; onError: (error: unknown) => void }) {
  const gateway = useRef<Gateway | null>(null);
  const [voice, setVoice] = useState<VoiceConfig | null>(null);
  const [saved, setSaved] = useState<VoiceConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const [pause, setPause] = useState(pauseMs());
  const [onServer, setOnServer] = useState(serverSpeechChosen());

  useEffect(() => {
    const gw = new Gateway({
      onStatus: () => undefined,
      onEvent: () => undefined,
      onReady: () => {
        gw.request<{ config?: { tts?: { providers?: { microsoft?: Partial<VoiceConfig> } } } }>('config.get', {})
          .then((result) => {
            const now = result.config?.tts?.providers?.microsoft ?? {};
            const current = { speakerVoice: now.speakerVoice ?? VOICES[0]!.id, lang: now.lang ?? 'es-US', pitch: now.pitch ?? '+0%', rate: now.rate ?? '+0%' };
            setVoice((existing) => existing ?? current);
            setSaved((existing) => existing ?? current);
          })
          .catch(onError);
      },
    });
    gateway.current = gw;
    gw.start();
    return () => gw.stop();
  }, [onError]);

  if (!voice) return <p className="muted">{t.loading}</p>;
  const changed = JSON.stringify(voice) !== JSON.stringify(saved);

  const save = async (): Promise<void> => {
    const gw = gateway.current;
    if (!gw) throw new Error('offline');
    // The engine only takes a change made against the configuration as it is now.
    const { hash } = await gw.request<{ hash?: string }>('config.get', {});
    await gw.request('config.patch', { raw: JSON.stringify({ tts: { providers: { microsoft: voice } } }), ...(hash ? { baseHash: hash } : {}) });
    setSaved(voice);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    save()
      .then(() => {
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      })
      .catch(onError)
      .finally(() => setBusy(false));
  };
  // Hearing it means saving it first: the engine speaks with what it has stored.
  const listen = () => {
    const gw = gateway.current;
    if (!gw) return;
    const audio = player.current ?? new Audio();
    player.current = audio;
    setBusy(true);
    (changed ? save() : Promise.resolve())
      .then(() => {
        const speak = () => gw.request<{ audioBase64?: string; mimeType?: string }>('tts.speak', { text: fill(t.voiceSample, { agent: agentName }) }, 45_000);
        // The free voice service turns a request away now and then: ask a second time.
        return speak().catch(() => new Promise((resolve) => window.setTimeout(resolve, 900)).then(speak));
      })
      .then((speech) => {
        if (!speech.audioBase64) throw new Error(t.voiceNoSound);
        const bytes = Uint8Array.from(atob(speech.audioBase64), (c) => c.charCodeAt(0));
        if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
        audio.src = URL.createObjectURL(new Blob([bytes], { type: speech.mimeType ?? 'audio/mpeg' }));
        return audio.play();
      })
      .catch(onError)
      .finally(() => setBusy(false));
  };

  return (
    <form className="settings voice-settings" onSubmit={submit}>
      <p className="muted">{fill(t.voiceIntro, { agent: agentName })}</p>
      <label className="voice-check">
        <input
          type="checkbox"
          checked={onServer}
          onChange={(e) => {
            setOnServer(e.target.checked);
            chooseServerSpeech(e.target.checked);
          }}
        />
        <span>{t.voiceOnServer}</span>
      </label>
      <label>
        <span>{t.voicePause}</span>
        <select
          value={pause}
          onChange={(e) => {
            const next = Number(e.target.value);
            setPause(next);
            setPauseMs(next);
          }}
        >
          {PAUSES.map((ms) => (
            <option key={ms} value={ms}>
              {fill(t.voicePauseOption, { seconds: (ms / 1000).toLocaleString(lang, { maximumFractionDigits: 1 }) })}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{t.voiceName}</span>
        <select value={voice.speakerVoice} onChange={(e) => setVoice({ ...voice, speakerVoice: e.target.value })}>
          {!VOICES.some((v) => v.id === voice.speakerVoice) && <option value={voice.speakerVoice}>{voice.speakerVoice}</option>}
          {VOICES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>{t.voiceAccent}</span>
        <select value={voice.lang} onChange={(e) => setVoice({ ...voice, lang: e.target.value })}>
          {!LANGS.includes(voice.lang) && <option value={voice.lang}>{voice.lang}</option>}
          {LANGS.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>
          {t.voicePitch} · {voice.pitch}
        </span>
        <input type="range" min={-30} max={30} step={1} value={percent(voice.pitch)} onChange={(e) => setVoice({ ...voice, pitch: signed(Number(e.target.value)) })} />
      </label>
      <label>
        <span>
          {t.voiceRate} · {voice.rate}
        </span>
        <input type="range" min={-30} max={30} step={1} value={percent(voice.rate)} onChange={(e) => setVoice({ ...voice, rate: signed(Number(e.target.value)) })} />
      </label>
      <div className="voice-buttons">
        <button type="button" className="button quiet" onClick={listen} disabled={busy}>
          {t.voiceListen}
        </button>
        <button type="submit" className="button" disabled={busy || !changed}>
          {done ? t.saved : t.save}
        </button>
      </div>
    </form>
  );
}

/** What the realtime voice says when a session opens: collected and played as it comes. */
async function hearGreeting(gw: Gateway, voice: string, language: string, events: Set<(payload: Record<string, unknown>) => void>): Promise<void> {
  const context = new AudioContext({ sampleRate: 24_000 });
  let at = 0;
  let sessionId = '';
  let relayId = '';
  let heard = 0;
  let finish: () => void = () => undefined;
  const over = new Promise<void>((resolve) => (finish = resolve));
  const listener = (payload: Record<string, unknown>) => {
    const envelope = (payload.talkEvent ?? {}) as Record<string, unknown>;
    if (!relayId || (payload.relaySessionId !== relayId && envelope.sessionId !== relayId)) return;
    const type = payload.type ?? envelope.type;
    if (type === 'audio' && typeof payload.audioBase64 === 'string') {
      const bytes = Uint8Array.from(atob(payload.audioBase64), (c) => c.charCodeAt(0));
      const samples = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
      const buffer = context.createBuffer(1, samples.length, 24_000);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) channel[i] = samples[i]! / 32768;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      at = Math.max(at, context.currentTime + 0.05);
      source.start(at);
      at += buffer.duration;
      heard += buffer.duration;
      // A few seconds are enough to know the voice.
      if (heard > 7) finish();
    }
    if (type === 'audioDone' || type === 'responseDone' || type === 'error' || type === 'close') finish();
  };
  events.add(listener);
  try {
    const created = await gw.request<{ sessionId?: string; relaySessionId?: string }>(
      'talk.session.create',
      { sessionKey: 'main', mode: 'realtime', transport: 'gateway-relay', brain: 'agent-consult', voice, language },
      20_000,
    );
    sessionId = created.sessionId ?? '';
    relayId = created.relaySessionId ?? sessionId;
    await Promise.race([over, new Promise((resolve) => window.setTimeout(resolve, 15_000))]);
    // Let what is already scheduled finish playing.
    await new Promise((resolve) => window.setTimeout(resolve, Math.max(0, (at - context.currentTime) * 1000)));
    if (!heard) throw new Error(t.voiceNoSound);
  } finally {
    events.delete(listener);
    if (sessionId) await gw.request('talk.session.close', { sessionId }).catch(() => undefined);
    void context.close();
  }
}

/**
 * The voice of calls from Faro Phone (the engine's realtime voice). It is the engine's own
 * setting (`talk.realtime.speakerVoice`); the voices are those of the model the engine uses.
 */
export function CallVoiceSection({ onError }: { onError: (error: unknown) => void }) {
  const gateway = useRef<Gateway | null>(null);
  const events = useRef(new Set<(payload: Record<string, unknown>) => void>());
  const [voices, setVoices] = useState<string[] | null>(null);
  const [voice, setVoice] = useState('');
  const [saved, setSaved] = useState('');
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const gw = new Gateway({
      onStatus: () => undefined,
      onEvent: (event) => {
        if (event.event === 'talk.event') for (const listener of events.current) listener(event.payload);
      },
      onReady: () => {
        void (async () => {
          const config = await gw.request<{ config?: { talk?: { realtime?: { speakerVoice?: string; model?: string } } } }>('config.get', {});
          const realtime = config.config?.talk?.realtime ?? {};
          // The list of voices is ready a moment after the engine starts.
          let catalog: { realtime?: { ready?: boolean; providers?: Array<{ id: string; configured?: boolean; defaultModel?: string; voices?: string[]; activeVoices?: string[]; voicesByModel?: Record<string, string[]> }>; activeProvider?: string } } = {};
          for (let i = 0; i < 12; i++) {
            catalog = await gw.request<typeof catalog>('talk.catalog', {}).catch(() => ({}));
            if (catalog.realtime) break;
            await new Promise((resolve) => window.setTimeout(resolve, 500));
          }
          const provider = catalog.realtime?.providers?.find((p) => p.id === catalog.realtime?.activeProvider) ?? catalog.realtime?.providers?.find((p) => p.configured);
          if (!catalog.realtime?.ready || !provider) {
            setMissing(true);
            setVoices([]);
            return;
          }
          const model = realtime.model ?? provider.defaultModel ?? '';
          const list = provider.voicesByModel?.[model] ?? provider.activeVoices ?? provider.voices ?? [];
          const current = realtime.speakerVoice ?? list[0] ?? '';
          setVoices(list);
          setVoice((existing) => existing || current);
          setSaved((existing) => existing || current);
        })().catch(onError);
      },
    });
    gateway.current = gw;
    gw.start();
    return () => gw.stop();
  }, [onError]);

  if (!voices) return <p className="muted">{t.loading}</p>;
  if (missing) return <p className="muted">{t.callVoiceMissing}</p>;

  const save = async () => {
    const gw = gateway.current;
    if (!gw) throw new Error('offline');
    const { hash } = await gw.request<{ hash?: string }>('config.get', {});
    await gw.request('config.patch', { raw: JSON.stringify({ talk: { realtime: { speakerVoice: voice } } }), ...(hash ? { baseHash: hash } : {}) });
    setSaved(voice);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    save()
      .then(() => {
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      })
      .catch(onError)
      .finally(() => setBusy(false));
  };
  const listen = () => {
    const gw = gateway.current;
    if (!gw) return;
    setBusy(true);
    hearGreeting(gw, voice, lang.startsWith('en') ? 'en' : 'es', events.current)
      .catch(onError)
      .finally(() => setBusy(false));
  };

  return (
    <form className="settings voice-settings" onSubmit={submit}>
      <h3>{t.callVoiceTitle}</h3>
      <p className="muted">{t.callVoiceIntro}</p>
      <label>
        <span>{t.voiceName}</span>
        <select value={voice} onChange={(e) => setVoice(e.target.value)}>
          {voice && !voices.includes(voice) && <option value={voice}>{voice}</option>}
          {voices.map((v) => (
            <option key={v} value={v}>
              {v.charAt(0).toUpperCase() + v.slice(1)}
            </option>
          ))}
        </select>
      </label>
      <div className="voice-buttons">
        <button type="button" className="button quiet" onClick={listen} disabled={busy || !voice}>
          {busy ? t.callVoiceWait : t.voiceListen}
        </button>
        <button type="submit" className="button" disabled={busy || voice === saved}>
          {done ? t.saved : t.save}
        </button>
      </div>
    </form>
  );
}
