import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Gateway } from './gateway.ts';
import { getHands, getLiveVoices, liveVoiceSample, setHands, setLiveVoice, type HandsSettings, type LiveVoices } from './api.ts';
import { fill, t, lang } from './i18n.ts';
import { ToneChooser, toneOf, toneShape, type Level, type Tone } from './VoiceTone.tsx';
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
  // The tone of this voice is its pitch and speed: read back from them (null: set by hand).
  const engineShape = voice ? toneOf(percent(voice.pitch), percent(voice.rate)) : null;
  const [engineLevelPicked, setEngineLevel] = useState<Level>('medium');
  const engineTone: Tone | null = engineShape?.tone ?? null;
  const engineLevel: Level = engineShape && engineShape.tone !== 'natural' ? engineShape.level : engineLevelPicked;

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
      <ToneChooser
        tone={engineTone}
        level={engineLevel}
        onChange={(nextTone, nextLevel) => {
          setEngineLevel(nextLevel);
          const shape = toneShape(nextTone, nextLevel);
          setVoice({ ...voice, pitch: signed(shape.pitch), rate: signed(shape.rate) });
        }}
      />
      <p className="muted small">{t.voiceToneEngine}</p>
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

/**
 * The voice of calls from Faro Phone: Gemini Live's own voices (it speaks in its voice, not the
 * one above). Kept in Faro; Listen asks Gemini Live to say a short greeting in that voice.
 */
export function CallVoiceSection({ agentName, onError }: { agentName: string; onError: (error: unknown) => void }) {
  const [info, setInfo] = useState<LiveVoices | null>(null);
  const [voice, setVoice] = useState('');
  const [tone, setTone] = useState<Tone>('warm');
  const [level, setLevel] = useState<Level>('medium');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    getLiveVoices()
      .then((result) => {
        setInfo(result);
        setVoice(result.voice);
        setTone(result.tone as Tone);
        setLevel(result.level as Level);
        setSaved(`${result.voice}|${result.tone}|${result.level}`);
      })
      .catch(onError);
  }, [onError]);

  if (!info) return <p className="muted">{t.loading}</p>;
  if (!info.available) return <p className="muted">{t.callVoiceMissing}</p>;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setLiveVoice(voice, tone, level)
      .then(() => {
        setSaved(`${voice}|${tone}|${level}`);
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      })
      .catch(onError)
      .finally(() => setBusy(false));
  };
  const listen = () => {
    const audio = player.current ?? new Audio();
    player.current = audio;
    setBusy(true);
    liveVoiceSample(voice, fill(t.voiceSample, { agent: agentName }), tone, level)
      .then((blob) => {
        if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
        audio.src = URL.createObjectURL(blob);
        return audio.play();
      })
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
          {info.voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.id} · {t.liveVoiceStyles[v.style as keyof typeof t.liveVoiceStyles] ?? v.style}
            </option>
          ))}
        </select>
      </label>
      {info.lastCall && <p className="muted small">{fill(t.callVoiceLast, { line: info.lastCall.replace(/^\S+ /, '') })}</p>}
      <p className="muted small">{t.callVoiceWhen}</p>
      <ToneChooser
        tone={tone}
        level={level}
        onChange={(nextTone, nextLevel) => {
          setTone(nextTone);
          setLevel(nextLevel);
        }}
      />
      <div className="voice-buttons">
        <button type="button" className="button quiet" onClick={listen} disabled={busy || !voice}>
          {busy ? t.callVoiceWait : t.voiceListen}
        </button>
        <button type="submit" className="button" disabled={busy || `${voice}|${tone}|${level}` === saved}>
          {done ? t.saved : t.save}
        </button>
      </div>
    </form>
  );
}

/**
 * The phone's hands: who does tasks inside the phone's apps. The agent, step by step with its big
 * model (slower), or a fast model that does the whole task by itself and asks before sending or
 * buying. The recommended model is marked; the last tasks show how long they took.
 */
export function HandsSection({ agentName, onError }: { agentName: string; onError: (error: unknown) => void }) {
  const [info, setInfo] = useState<HandsSettings | null>(null);
  const [provider, setProvider] = useState<HandsSettings['provider']>('agent');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    getHands()
      .then((result) => {
        setInfo(result);
        setProvider(result.provider);
        setModel(result.model);
      })
      .catch(onError);
  }, [onError]);

  if (!info) return <p className="muted">{t.loading}</p>;
  const current = info.providers.find((p) => p.id === provider);
  const models = current?.models ?? [];
  const pickProvider = (next: HandsSettings['provider']) => {
    setProvider(next);
    const list = info.providers.find((p) => p.id === next)?.models ?? [];
    setModel(list.find((m) => m.recommended)?.id ?? list[0]?.id ?? '');
  };
  const changed = provider !== info.provider || model !== info.model;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setHands(provider, provider === 'agent' ? '' : model)
      .then(() => {
        setInfo({ ...info, provider, model: provider === 'agent' ? '' : model });
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      })
      .catch(onError)
      .finally(() => setBusy(false));
  };
  const names: Record<string, string> = { agent: fill(t.handsAgent, { agent: agentName }), gemini: 'Google Gemini', anthropic: 'Anthropic Claude' };

  return (
    <form className="settings voice-settings" onSubmit={submit}>
      <h3>{t.handsTitle}</h3>
      <p className="muted">{fill(t.handsIntro, { agent: agentName })}</p>
      <label>
        <span>{t.handsProvider}</span>
        <select value={provider} onChange={(e) => pickProvider(e.target.value as HandsSettings['provider'])}>
          {info.providers.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.available}>
              {names[p.id]}
              {p.available ? '' : ` · ${p.id === 'anthropic' ? t.handsNeedsAnthropic : t.handsNeedsKey}`}
            </option>
          ))}
        </select>
      </label>
      {provider !== 'agent' && (
        <label>
          <span>{t.handsModel}</span>
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
                {m.recommended ? ` · ${t.handsRecommended}` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="voice-buttons">
        <button type="submit" className="button" disabled={busy || !changed || (provider !== 'agent' && !model)}>
          {done ? t.saved : t.save}
        </button>
      </div>
      {info.recent.length > 0 && (
        <div className="hands-recent">
          <h4>{t.handsRecent}</h4>
          <ul>
            {info.recent.slice(0, 5).map((r) => (
              <li key={r.at}>
                <strong>{r.outcome === 'done' ? '✓' : '✗'}</strong> {r.goal}
                <span className="muted small">
                  {' · '}
                  {fill(t.handsRunLine, { steps: String(r.steps), seconds: (r.ms / 1000).toFixed(1), think: (r.thinkMs / 1000).toFixed(1), act: (r.actMs / 1000).toFixed(1), model: r.model })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}
