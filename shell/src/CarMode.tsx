import { useBack } from './back.ts';
import { useFocusTrap, useLayer } from './layers.ts';
import { useEffect, useRef, useState } from 'react';
import { fill, lang, t } from './i18n.ts';
import { Orb } from './Orb.tsx';

export type CarCall = 'off' | 'listening' | 'thinking' | 'speaking';

interface CarApps {
  openApp?(kind: string): boolean;
  keepAwake?(on: boolean): void;
  launch?(pkg: string): boolean;
  listApps?(): string;
  media?(action: 'toggle' | 'next' | 'previous'): void;
  musicPlaying?(): boolean;
}

interface TabletApp {
  p: string;
  l: string;
  i: string;
}

const APPS: Array<{ kind: string; icon: string; web?: string }> = [
  { kind: 'maps', icon: '🗺️', web: 'https://maps.google.com' },
  { kind: 'waze', icon: '🚙', web: 'https://waze.com/ul' },
  { kind: 'music', icon: '🎵' },
  { kind: 'phone', icon: '📞' },
];

/**
 * The car: one big button to talk with the agent, what it last said in large letters, the time,
 * and the apps a driver needs, one tap away. Made to be used at a glance, mostly by voice,
 * on a tablet on the dashboard (landscape) or a phone in a holder.
 */
export function CarMode({
  agent,
  avatar,
  call,
  muted,
  heard,
  answer,
  working,
  onCall,
  onMute,
  onSay,
  onExit,
  modeLabel,
  onModes,
}: {
  agent: string;
  avatar: string;
  call: CarCall;
  muted: boolean;
  heard: string;
  answer: string;
  working: boolean;
  onCall: () => void;
  onMute: () => void;
  onSay: (text: string) => void;
  onExit: () => void;
  modeLabel: string;
  onModes: () => void;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(tick);
  }, []);

  const app = (window as unknown as { FaroPhone?: CarApps }).FaroPhone;
  // The screen stays on while the car view is open.
  useEffect(() => {
    if (app?.keepAwake) {
      app.keepAwake(true);
      return () => app.keepAwake?.(false);
    }
    let lock: { release(): Promise<void> } | null = null;
    let live = true;
    const wake = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    void wake
      ?.request('screen')
      .then((held) => {
        if (live) lock = held;
        else void held.release();
      })
      .catch(() => undefined);
    return () => {
      live = false;
      void lock?.release().catch(() => undefined);
    };
  }, [app]);

  const open = (kind: string, web?: string) => {
    if (app?.openApp?.(kind)) return;
    if (web) window.open(web, '_blank', 'noopener');
  };
  const apps = APPS.filter((a) => app?.openApp || a.web);
  // Every app of the tablet, for when Faro is its home screen (there is no other app list then).
  const [all, setAll] = useState<TabletApp[] | null>(null);
  const screen = useRef<HTMLDivElement>(null);
  const appsBox = useRef<HTMLDivElement>(null);
  useFocusTrap(screen, true);
  useFocusTrap(appsBox, !!all);
  useLayer(true, onExit);
  useBack(true, onExit);
  useLayer(!!all, () => setAll(null));
  useBack(!!all, () => setAll(null));
  const showAll = () => {
    try {
      setAll(JSON.parse(app?.listApps?.() ?? '[]') as TabletApp[]);
    } catch {
      setAll([]);
    }
  };
  // Music from any app, played and skipped without leaving Faro.
  const [playing, setPlaying] = useState(() => !!app?.musicPlaying?.());
  useEffect(() => {
    if (!app?.musicPlaying) return;
    const tick = window.setInterval(() => setPlaying(!!app.musicPlaying?.()), 2000);
    return () => window.clearInterval(tick);
  }, [app]);
  const press = (action: 'toggle' | 'next' | 'previous') => {
    app?.media?.(action);
    window.setTimeout(() => setPlaying(!!app?.musicPlaying?.()), 600);
  };

  const state = call === 'off' ? (working ? 'working' : 'idle') : muted ? 'muted' : call;
  const line =
    call === 'off'
      ? working
        ? fill(t.carWorking, { agent })
        : fill(t.carTapToTalk, { agent })
      : muted
        ? fill(t.appCallMuted, { agent })
        : call === 'listening'
          ? t.carListening
          : call === 'thinking'
            ? fill(t.carThinking, { agent })
            : fill(t.carSpeaking, { agent });

  return (
    <div ref={screen} className={`car car-${state}`} role="dialog" aria-modal="true" aria-label={t.carTitle}>
      <header className="car-top">
        <time className="car-clock">{now.toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' })}</time>
        <button type="button" className="car-exit car-mode" onClick={onModes}>
          {modeLabel} ▾
        </button>
        <button type="button" className="car-exit" onClick={onExit}>
          {t.carExit}
        </button>
      </header>

      <div className="car-body">
        <section className="car-talk">
          <button type="button" className="car-call" onClick={onCall} aria-label={call === 'off' ? fill(t.carTapToTalk, { agent }) : t.carHangUp}>
            <Orb avatar={avatar} className={call === 'speaking' ? 'speaking' : call === 'listening' && !muted ? 'listening' : call !== 'off' || working ? 'working' : 'online'} />
            <span className="car-call-ring" aria-hidden="true" />
          </button>
          <p className="car-line" aria-live="polite">
            {line}
          </p>
          {call !== 'off' && (
            <div className="car-call-actions">
              <button type="button" className={`car-round${muted ? ' on' : ''}`} onClick={onMute} aria-pressed={muted}>
                {muted ? '🔇' : '🎙️'}
                <span>{muted ? t.unmuteMic : t.carMute}</span>
              </button>
              <button type="button" className="car-round danger" onClick={onCall}>
                ✕<span>{t.carHangUp}</span>
              </button>
            </div>
          )}
        </section>

        <section className="car-side">
          <div className="car-said">
            {heard && <p className="car-heard">«{heard}»</p>}
            <p className="car-answer">{answer || fill(t.carHello, { agent })}</p>
          </div>
          {apps.length > 0 && (
            <div className="car-apps">
              {apps.map((a) => (
                <button key={a.kind} type="button" onClick={() => open(a.kind, a.web)}>
                  <span aria-hidden="true">{a.icon}</span>
                  {t.carApps[a.kind as keyof typeof t.carApps]}
                </button>
              ))}
              {app?.listApps && (
                <button type="button" onClick={showAll}>
                  <span aria-hidden="true">▦</span>
                  {t.carAllApps}
                </button>
              )}
            </div>
          )}
          {app?.media && (
            <div className="car-music" role="group" aria-label={t.carMusic}>
              <button type="button" onClick={() => press('previous')} aria-label={t.carPrevious}>
                ⏮
              </button>
              <button type="button" className="car-music-main" onClick={() => press('toggle')} aria-label={playing ? t.carPause : t.carPlay}>
                {playing ? '⏸' : '▶'}
              </button>
              <button type="button" onClick={() => press('next')} aria-label={t.carNext}>
                ⏭
              </button>
            </div>
          )}
          <div className="car-phrases">
            {t.carPhrases.map((phrase) => (
              <button key={phrase} type="button" onClick={() => onSay(phrase)}>
                {phrase}
              </button>
            ))}
          </div>
        </section>
      </div>

      {all && (
        <div ref={appsBox} className="car-all" role="dialog" aria-modal="true" aria-label={t.carAllApps}>
          <header className="car-top">
            <strong>{t.carAllApps}</strong>
            <button type="button" className="car-exit" onClick={() => setAll(null)}>
              {t.close}
            </button>
          </header>
          <div className="car-all-grid">
            {all.map((a) => (
              <button
                key={a.p}
                type="button"
                onClick={() => {
                  setAll(null);
                  app?.launch?.(a.p);
                }}
              >
                <img src={a.i} alt="" />
                <span>{a.l}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
