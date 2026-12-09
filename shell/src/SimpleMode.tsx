import { useEffect, useState } from 'react';
import { fill, t } from './i18n.ts';
import { Orb } from './Orb.tsx';
import { careToday, markDone, readable, type CareItem, type CareJob } from './care.ts';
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
 * The simple view, for people who see, read or move with difficulty: the last exchange in large
 * letters (what they asked, what the agent answered), the agent's face (tap to talk, tap again to
 * hang up), today's care reminders (pills, treatment, water, exercise) with a big Done, and four
 * big buttons that each do one thing. Nothing else to find or miss.
 */
export function SimpleMode({
  agent,
  avatar,
  call,
  muted,
  question,
  answer,
  working,
  request,
  onCall,
  onMute,
  onSay,
  onExit,
}: {
  agent: string;
  avatar: string;
  call: CarCall;
  muted: boolean;
  question: string;
  answer: string;
  working: boolean;
  request?: <T>(method: string, params: Record<string, unknown>) => Promise<T>;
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
  // Today's care reminders, from the agent's scheduled tasks; looked at again every minute.
  const [jobs, setJobs] = useState<CareJob[] | null>(null);
  const [done, setDone] = useState(0);
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!request) return;
    const look = () =>
      request<{ jobs?: CareJob[] }>('cron.list', {})
        .then((r) => setJobs(r.jobs ?? []))
        .catch(() => undefined);
    look();
    // Often at first (the connection may still be opening), then every half minute.
    const first = window.setTimeout(look, 4000);
    const tick = window.setInterval(look, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(tick);
    };
  }, [request]);
  const care: CareItem[] = jobs ? careToday(jobs) : [];
  void done;
  const now = Date.now();
  const toDo = care.filter((c) => !c.done);
  const shown = toDo.slice(0, 3);
  const finished = care.length - toDo.length;
  const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const doneWith = (item: CareItem) => {
    navigator.vibrate?.([40, 60, 40]);
    markDone(item.key);
    setDone((n) => n + 1);
    // The agent knows too (it keeps track, and can tell family or a doctor when asked).
    onSay(fill(t.simpleDoneSay, { what: item.title, time: clock(item.at) }));
  };
  // Tapping the conversation opens it large, over everything else (dimmed behind it).
  const [reading, setReading] = useState(false);
  useEffect(() => {
    if (!reading) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setReading(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [reading]);
  const shownQuestion = readable(question).replace(/^📞\s*/, '');
  const shownAnswer = readable(answer) || fill(t.carHello, { agent });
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

      <section
        className="simple-talk"
        aria-label={t.simpleLastTalk}
        role="button"
        tabIndex={0}
        onClick={() => {
          feel();
          setReading(true);
        }}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setReading(true)}
      >
        {shownQuestion && <p className="simple-question">{shownQuestion.slice(0, 160)}</p>}
        <p className="simple-answer" aria-live="polite">
          {shownAnswer.slice(0, 600)}
        </p>
        <span className="simple-talk-more" aria-hidden="true">⤢</span>
      </section>

      {reading && (
        <div className="simple-read" role="dialog" aria-modal="true" aria-label={t.simpleLastTalk} onClick={() => setReading(false)}>
          <div className="simple-read-card" onClick={(e) => e.stopPropagation()}>
            {shownQuestion && <p className="simple-question">{shownQuestion}</p>}
            <p className="simple-read-answer">{shownAnswer}</p>
          </div>
          <button type="button" className="simple-big simple-read-close" onClick={() => setReading(false)} autoFocus>
            {t.simpleClose}
          </button>
        </div>
      )}

      <div className="simple-middle">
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
        {hint && call !== 'off' ? fill(t.simpleNewHint, { agent }) : line}
      </p>
      </div>

      {request && (
        <section className="simple-care" aria-label={t.simpleToday}>
          <div className="simple-care-head">
            <h2>{t.simpleToday}</h2>
            {finished > 0 && <span className="simple-care-count">{fill(t.simpleDoneCount, { n: String(finished), of: String(care.length) })}</span>}
            <button
              type="button"
              className="simple-care-add"
              onClick={() => {
                feel();
                setHint(true);
                if (call === 'off') onCall();
              }}
              aria-label={t.simpleNewReminder}
            >
              +
            </button>
          </div>
          {jobs === null ? null : shown.length === 0 ? (
            <p className="simple-care-empty">{care.length ? t.simpleAllDone : fill(t.simpleNoCare, { agent })}</p>
          ) : (
            <ul className="simple-care-list">
              {shown.map((item) => (
                <li key={item.key} className={`simple-care-item${item.at < now ? ' late' : ''}`}>
                  <span className="simple-care-icon" aria-hidden="true">{item.icon}</span>
                  <span className="simple-care-text">
                    <strong>{item.title}</strong>
                    <span>{item.at < now ? fill(t.simpleWasAt, { time: clock(item.at) }) : clock(item.at)}</span>
                  </span>
                  <button type="button" className="simple-care-done" onClick={() => doneWith(item)} aria-label={fill(t.simpleMarkDone, { what: item.title })}>
                    ✓ {t.simpleDone}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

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
            {muted ? t.simpleUnmute : t.carMute}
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
