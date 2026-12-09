import { useEffect, useState } from 'react';
import { fill, t } from './i18n.ts';
import { Orb } from './Orb.tsx';
import type { CarCall } from './CarMode.tsx';

interface PhoneApp {
  keepAwake?(on: boolean): void;
  media?(action: 'toggle' | 'next' | 'previous'): void;
  musicPlaying?(): boolean;
  ringing?(): string;
  answerCall?(): string;
  declineCall?(): string;
}

interface Ringing {
  name?: string;
  number?: string;
}

/**
 * The simple view, for people who see, read or move with difficulty: the agent's face in the
 * middle, as big as the screen allows (tap to talk, tap again to hang up), what it last said in
 * large letters, and four big buttons that each do one thing. Nothing else to find or miss.
 */
export function SimpleMode({
  agent,
  avatar,
  call,
  muted,
  answer,
  working,
  onCall,
  onMute,
  onSay,
  onExit,
}: {
  agent: string;
  avatar: string;
  call: CarCall;
  muted: boolean;
  answer: string;
  working: boolean;
  onCall: () => void;
  onMute: () => void;
  onSay: (text: string) => void;
  onExit: () => void;
}) {
  const app = (window as unknown as { FaroPhone?: PhoneApp }).FaroPhone;
  // The screen stays on while this view is open.
  useEffect(() => {
    app?.keepAwake?.(true);
    return () => app?.keepAwake?.(false);
  }, [app]);
  const [playing, setPlaying] = useState(() => !!app?.musicPlaying?.());
  useEffect(() => {
    if (!app?.musicPlaying) return;
    const tick = window.setInterval(() => setPlaying(!!app.musicPlaying?.()), 2000);
    return () => window.clearInterval(tick);
  }, [app]);
  // The phone ringing: who it is, and two huge buttons to answer or decline.
  const [ringing, setRinging] = useState<Ringing | null>(null);
  const [ringError, setRingError] = useState('');
  useEffect(() => {
    if (!app?.ringing) return;
    const look = () => {
      try {
        const now = app.ringing?.() ?? '';
        setRinging(now ? (JSON.parse(now) as Ringing) : null);
      } catch {
        setRinging(null);
      }
    };
    look();
    window.addEventListener('faro:ringing', look);
    const tick = window.setInterval(look, 2000);
    return () => {
      window.removeEventListener('faro:ringing', look);
      window.clearInterval(tick);
    };
  }, [app]);
  const pick = (answer: boolean) => {
    navigator.vibrate?.(60);
    const error = (answer ? app?.answerCall?.() : app?.declineCall?.()) ?? '';
    setRingError(error);
    if (!error) setRinging(null);
  };
  // Every press is felt, not only seen.
  const feel = () => navigator.vibrate?.(30);
  const music = () => {
    feel();
    if (app?.media) {
      app.media('toggle');
      window.setTimeout(() => setPlaying(!!app.musicPlaying?.()), 600);
    } else onSay(t.simpleAskMusic);
  };
  const ask = (text: string) => {
    feel();
    onSay(text);
  };
  // Asked to leave: a second tap within a few seconds confirms (no leaving by accident).
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(false), 4000);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const state = call === 'off' ? (working ? 'working' : 'idle') : muted ? 'muted' : call;
  const line =
    call === 'off'
      ? working
        ? fill(t.carWorking, { agent })
        : fill(t.simpleTapToTalk, { agent })
      : muted
        ? fill(t.appCallMuted, { agent })
        : call === 'listening'
          ? t.carListening
          : call === 'thinking'
            ? fill(t.carThinking, { agent })
            : fill(t.carSpeaking, { agent });

  return (
    <div className={`simple simple-${state}`} role="dialog" aria-modal="true" aria-label={t.simpleTitle}>
      <button type="button" className={`simple-exit${leaving ? ' sure' : ''}`} onClick={() => (leaving ? onExit() : setLeaving(true))}>
        {leaving ? t.simpleExitSure : t.simpleExit}
      </button>

      <p className="simple-answer" aria-live="polite">
        {answer || fill(t.carHello, { agent })}
      </p>

      <button
        type="button"
        className="simple-face"
        onClick={() => {
          feel();
          onCall();
        }}
        aria-label={call === 'off' ? fill(t.simpleTapToTalk, { agent }) : t.carHangUp}
      >
        <Orb avatar={avatar} className={call === 'speaking' ? 'speaking' : call === 'listening' && !muted ? 'listening' : call !== 'off' || working ? 'working' : 'online'} />
        <span className="simple-ring" aria-hidden="true" />
      </button>
      <p className="simple-line" aria-live="polite">
        {line}
      </p>

      {ringing && (
        <div className="simple-ringing" role="alertdialog" aria-modal="true" aria-label={fill(t.simpleRinging, { who: ringing.name || ringing.number || t.simpleHidden })}>
          <p className="simple-ringing-who">
            <span aria-hidden="true">📞</span>
            {fill(t.simpleRinging, { who: ringing.name || ringing.number || t.simpleHidden })}
          </p>
          {ringError && <p className="simple-ringing-error">{ringError}</p>}
          <div className="simple-grid">
            <button type="button" className="simple-big b-talk" onClick={() => pick(true)}>
              <span aria-hidden="true">✆</span>
              {t.simpleAnswer}
            </button>
            <button type="button" className="simple-big b-hangup" onClick={() => pick(false)}>
              <span aria-hidden="true">✕</span>
              {t.simpleDecline}
            </button>
          </div>
        </div>
      )}

      <div className="simple-grid">
        {call === 'off' ? (
          <button type="button" className="simple-big b-talk" onClick={() => { feel(); onCall(); }}>
            <span aria-hidden="true">🎙️</span>
            {t.simpleTalk}
          </button>
        ) : (
          <button type="button" className={`simple-big b-mute${muted ? ' on' : ''}`} onClick={() => { feel(); onMute(); }} aria-pressed={muted}>
            <span aria-hidden="true">{muted ? '🔇' : '🎙️'}</span>
            {muted ? t.unmuteMic : t.carMute}
          </button>
        )}
        <button type="button" className={`simple-big b-music${playing ? ' on' : ''}`} onClick={music} aria-pressed={app?.media ? playing : undefined}>
          <span aria-hidden="true">{playing ? '⏸' : '🎵'}</span>
          {playing ? t.carPause : t.simpleMusic}
        </button>
        <button type="button" className="simple-big b-day" onClick={() => ask(t.simpleAskDay)}>
          <span aria-hidden="true">📅</span>
          {t.simpleDay}
        </button>
        {call === 'off' ? (
          <button type="button" className="simple-big b-messages" onClick={() => ask(t.simpleAskMessages)}>
            <span aria-hidden="true">💬</span>
            {t.simpleMessages}
          </button>
        ) : (
          <button type="button" className="simple-big b-hangup" onClick={() => { feel(); onCall(); }}>
            <span aria-hidden="true">✕</span>
            {t.carHangUp}
          </button>
        )}
      </div>
    </div>
  );
}
