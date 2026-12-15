import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';
import type { CarCall } from './CarMode.tsx';
import { fill, t } from './i18n.ts';
import { readable } from './care.ts';
import { Icon } from './Icons.tsx';
import { modeSession } from './modes.ts';

interface PhoneApp {
  keepAwake?(on: boolean): void;
  immersive?(on: boolean): void;
  startCallIn?(session: string, ask: string): void;
  companion?(on: boolean): void;
}

/**
 * The faces: a chosen set of kaomoji. Each has a main face and, for a few, a second one it shows
 * now and then (a blink, eyes that look around). The motion is all in CSS (one layer for the face,
 * no timers redrawing the page), so the Companion costs almost nothing while the voice works.
 */
interface Face {
  face: string;
  /** Shown briefly in turn with the main face (a blink, a glance), by CSS. */
  alt?: string;
  /** The face's movement (a CSS class): calm float, bob while talking, sway, bounce, beat. */
  move: 'float' | 'bob' | 'sway' | 'bounce' | 'beat' | 'still';
  glow: string;
}
const FACES: Record<string, Face> = {
  rest: { face: '(◔‿◔)', alt: '(–‿–)', move: 'float', glow: '#7fd3ff' },
  listening: { face: 'ʘ‿ʘ', move: 'float', glow: '#6fe3c4' },
  thinking: { face: 'O_o', alt: 'o_O', move: 'still', glow: '#b9a6ff' },
  talking: { face: '(◔‿◔)', move: 'bob', glow: '#7fd3ff' },
  muted: { face: '(θ‿θ)', move: 'still', glow: '#9aa4b8' },
  sleeping: { face: '(–‿–) zZ', move: 'float', glow: '#6c7894' },
  happy: { face: '(✷‿✷)', move: 'bounce', glow: '#ffd36e' },
  love: { face: '( ◜‿◝ )♡', move: 'beat', glow: '#ff8fb8' },
  amazed: { face: '(*_*)', move: 'beat', glow: '#ffd36e' },
  surprised: { face: '(☉｡☉)!', move: 'still', glow: '#8fd8ff' },
  wink: { face: '(◠‿◕)', move: 'float', glow: '#ffd36e' },
  excited: { face: '＼(°o°)／', move: 'bounce', glow: '#ffb347' },
  dance: { face: 'ƪ(˘⌣˘)ʃ', move: 'sway', glow: '#c99bff' },
  proud: { face: 'ᕙ(͡°‿ ͡°)ᕗ', move: 'bounce', glow: '#7fe0a8' },
  hug: { face: '⊂(◉‿◉)つ', move: 'beat', glow: '#ffa8c8' },
  shrug: { face: '¯\\_(ツ)_/¯', move: 'still', glow: '#c9d3e6' },
  confused: { face: '¯\\(°_o)/¯', move: 'still', glow: '#b9a6ff' },
  cheer: { face: '¯\\(◉‿◉)/¯', move: 'bounce', glow: '#ffd36e' },
  unimpressed: { face: 'ಠ_ಠ', alt: 'ಠ‿ಠ', move: 'still', glow: '#ff9d7a' },
  sleepy: { face: '(–‿–) zZ', move: 'float', glow: '#6c7894' },
  tickle: { face: '(✷‿✷)', move: 'bounce', glow: '#ffd36e' },
};

interface Button {
  icon: string;
  label: string;
  say: string;
}

const buttons = (): Button[] => [
  { icon: '📖', label: t.compStory, say: t.compStorySay },
  { icon: '🎵', label: t.compSing, say: t.compSingSay },
  { icon: '🎲', label: t.compPlay, say: t.compPlaySay },
  { icon: '🔤', label: t.compLearn, say: t.compLearnSay },
  { icon: '📅', label: t.compToday, say: t.compTodaySay },
  { icon: '🎧', label: t.compMusic, say: t.compMusicSay },
];

const FONT = "'Noto Sans', 'Noto Sans Symbols', 'Noto Sans Kannada', 'Segoe UI Symbol', system-ui, sans-serif";
let ruler: CanvasRenderingContext2D | null = null;
/** How wide a face is at 100px: measured once per face, so it always fits on the screen. */
const widthAt100 = (text: string) => {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return text.length * 60;
  ruler.font = `100px ${FONT}`;
  return ruler.measureText(text).width || text.length * 60;
};

/**
 * The Companion: the whole screen is the agent's face, drawn with kaomoji, for anyone (children,
 * older people, anyone who prefers to talk). It blinks at rest, looks at you while listening, rolls its eyes while thinking, moves its
 * mouth while talking, falls asleep when nobody talks to it, and shows what it feels (the voice
 * picks the face with set_face). Tap the face to talk; swipe up for big buttons (a story, a song,
 * a game, the day, music). For anyone: it is mostly by voice, and what the agent does on the phone
 * happens behind the face (Faro Phone shows no bubble while it is open).
 */
export function Companion({
  agent,
  call,
  muted,
  answer,
  onCall,
  onMute,
  onSay,
  onExit,
}: {
  agent: string;
  call: CarCall;
  muted: boolean;
  answer: string;
  onCall: () => void;
  onMute: () => void;
  onSay: (text: string) => void;
  onExit: () => void;
}) {
  const app = (window as unknown as { FaroPhone?: PhoneApp }).FaroPhone;
  const session = modeSession('companion');
  useEffect(() => {
    app?.keepAwake?.(true);
    app?.immersive?.(true);
    app?.companion?.(true);
    return () => {
      app?.companion?.(false);
      app?.keepAwake?.(false);
      app?.immersive?.(false);
    };
  }, [app]);

  // A feeling the voice chose (or a tap), shown for a few seconds over the face of the moment.
  const [feeling, setFeeling] = useState('');
  const feelTimer = useRef(0);
  const feel = (face: string, ms = 4500) => {
    window.clearTimeout(feelTimer.current);
    setFeeling(face);
    feelTimer.current = window.setTimeout(() => setFeeling(''), ms);
  };
  useEffect(() => {
    const onFace = (e: Event) => {
      const face = String((e as CustomEvent).detail ?? '');
      if (FACES[face]) feel(face, face === 'dance' ? 9000 : 4500);
    };
    window.addEventListener('faro:face', onFace);
    return () => {
      window.removeEventListener('faro:face', onFace);
      window.clearTimeout(feelTimer.current);
    };
  }, []);

  // Nobody has talked to it for two minutes: it falls asleep (a tap wakes it up).
  const [asleep, setAsleep] = useState(false);
  const [lastActive, setLastActive] = useState(Date.now());
  useEffect(() => {
    if (call !== 'off') {
      setAsleep(false);
      return;
    }
    const timer = window.setTimeout(() => setAsleep(true), Math.max(0, 120_000 - (Date.now() - lastActive)));
    return () => window.clearTimeout(timer);
  }, [call, lastActive]);

  const resting = call === 'off' ? (asleep ? 'sleeping' : 'rest') : muted ? 'muted' : call === 'speaking' ? 'talking' : call;
  const face = feeling || resting;
  const look: Face = FACES[face] ?? (FACES.rest as Face);

  // The face's size: as big as the resting face fits (70% of the width, a third of the height),
  // and smaller only for a wider face, so every face stays whole on the screen.
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 360, h: 640 });
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    // The room inside the padding (it changes when the buttons open and the face moves aside).
    const measure = () => {
      const st = getComputedStyle(el);
      const px = (v: string) => Number.parseFloat(v) || 0;
      setRoom({ w: el.clientWidth - px(st.paddingLeft) - px(st.paddingRight), h: el.clientHeight - px(st.paddingTop) - px(st.paddingBottom) });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const widest = Math.max(widthAt100(look.face), look.alt ? widthAt100(look.alt) : 0);
  const base = Math.min((room.w * 0.7 * 100) / widthAt100('(◔‿◔)'), room.h * 0.34);
  const size = Math.max(28, Math.min(base, (room.w * 0.86 * 100) / widest));

  const touch = () => navigator.vibrate?.(30);
  // Talking first, then saying: sent once the call has started (outside Faro Phone).
  const [pendingSay, setPendingSay] = useState('');
  useEffect(() => {
    if (pendingSay && call !== 'off') {
      onSay(pendingSay);
      setPendingSay('');
    }
  }, [pendingSay, call, onSay]);
  const talk = (ask = '') => {
    setLastActive(Date.now());
    if (call !== 'off') return ask ? onSay(ask) : undefined;
    // Faro Phone: the call goes to the companion's own conversation (its voice, its rules).
    if (app?.startCallIn) return app.startCallIn(session, ask);
    if (ask) setPendingSay(ask);
    onCall();
  };
  const tapFace = () => {
    touch();
    setLastActive(Date.now());
    if (call === 'off') {
      feel('happy', 1500);
      talk();
    } else feel('tickle', 1800);
  };

  // Big buttons under the face: swipe up (or tap the bar) to bring them, swipe down to put them away.
  const [more, setMore] = useState(false);
  const startY = useRef<number | null>(null);
  const swipe = {
    // A swipe inside the answer scrolls it; only swipes elsewhere open or close the buttons.
    onTouchStart: (e: React.TouchEvent) => (startY.current = (e.target as HTMLElement).closest('.companion-caption') ? null : (e.touches[0]?.clientY ?? null)),
    onTouchEnd: (e: React.TouchEvent) => {
      if (startY.current === null) return;
      const moved = (e.changedTouches[0]?.clientY ?? startY.current) - startY.current;
      startY.current = null;
      if (moved < -50 && !more) setMore(true);
      else if (moved > 50 && more) setMore(false);
    },
  };

  // The way out, like the simple view's: one tap asks, a second tap within a few seconds leaves.
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(false), 4000);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const caption = readable(answer);
  const glow = look.glow;
  const line =
    call === 'off'
      ? asleep
        ? t.compAsleep
        : fill(t.compTap, { agent })
      : muted
        ? fill(t.appCallMuted, { agent })
        : call === 'listening'
          ? t.carListening
          : call === 'thinking'
            ? fill(t.carThinking, { agent })
            : '';

  return (
    <div className={`companion${more ? ' more' : ''}`} style={{ '--glow': glow } as React.CSSProperties} role="dialog" aria-modal="true" aria-label={t.compTitle} {...swipe}>
      <div className="companion-stage" ref={stage}>
      <button type="button" className={`companion-face move-${look.move}`} onClick={tapFace} aria-label={call === 'off' ? fill(t.compTap, { agent }) : agent} style={{ fontSize: `${Math.round(size)}px` }}>
        <span className={look.alt ? 'face-main has-alt' : 'face-main'} aria-hidden="true" key={face}>
          {look.face}
        </span>
        {look.alt && (
          <span className="face-alt" aria-hidden="true">
            {look.alt}
          </span>
        )}
      </button>
      <p className="companion-line" aria-live="polite">{line}</p>
      {caption && call === 'off' && !asleep && <p className="companion-caption">{caption}</p>}
      </div>

      {/* The controls: one column of round buttons on the right, where the thumb is (lower right
          when upright, middle right when sideways), so the face keeps the centre. */}
      <nav className="companion-rail" aria-label={t.compTitle}>
        <span className="companion-rail-item">
          {leaving && <span className="companion-rail-hint">{t.simpleExitSure}</span>}
          <button type="button" className={`companion-round${leaving ? ' sure' : ''}`} onClick={() => { touch(); if (leaving) onExit(); else setLeaving(true); }} aria-label={leaving ? t.simpleExitSure : t.compExit} title={t.compExit}>
            <Icon name="home" size={24} />
          </button>
        </span>
        <button type="button" className={`companion-round${more ? ' on' : ''}`} onClick={() => { touch(); setMore(!more); }} aria-expanded={more} aria-label={more ? t.close : t.compMore} title={t.compMore}>
          <Icon name={more ? 'close' : 'sparkles'} size={24} />
        </button>
        {call !== 'off' && (
          <button type="button" className={`companion-round${muted ? ' muted' : ''}`} onClick={() => { touch(); onMute(); }} aria-pressed={muted} aria-label={muted ? t.compUnmute : t.compMute} title={muted ? t.compUnmute : t.compMute}>
            <Icon name={muted ? 'micOff' : 'mic'} size={24} />
          </button>
        )}
        <button
          type="button"
          className={`companion-round ${call === 'off' ? 'talk' : 'hangup'}`}
          onClick={() => {
            touch();
            if (call === 'off') talk();
            else onCall();
          }}
          aria-label={call === 'off' ? fill(t.compTap, { agent }) : t.compHangUp}
          title={call === 'off' ? fill(t.compTap, { agent }) : t.compHangUp}
        >
          <Icon name={call === 'off' ? 'phone' : 'hangup'} size={26} />
        </button>
      </nav>
      {more && (
        <div className="companion-sheet">
          {buttons().map((b) => (
            <button
              key={b.label}
              type="button"
              className="companion-button"
              onClick={() => {
                touch();
                setMore(false);
                talk(b.say);
              }}
            >
              <span className="companion-button-icon" aria-hidden="true">{b.icon}</span>
              {b.label}
            </button>
          ))}
        </div>
      )}

    </div>
  );
}
