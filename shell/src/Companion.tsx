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

/** The faces, as kaomoji: each is one or more frames shown in turn (blinking, talking, dancing). */
const FACES: Record<string, string[]> = {
  rest: ['(◕‿◕)'],
  blink: ['(–‿–)'],
  listening: ['(◉‿◉)'],
  thinking: ['(◔_◔)', '(◕_◕)'],
  talking: ['(◕‿◕)', '(◕▿◕)'],
  muted: ['(◕_◕)', '(◕ˍ◕)'],
  sleeping: ['(–_–) zZ', '(–_–) zZz'],
  happy: ['(◠‿◠)', '(✷‿✷)'],
  love: ['(♡‿♡)', '♡(◕‿◕)♡'],
  surprised: ['(☉｡☉)!', 'O_o'],
  sad: ['(╥_╥)', '(╥﹏╥)'],
  wink: ['(◠‿◕)', '(◕‿◕)', '(◠‿◕)'],
  excited: ['＼(°o°)／', '＼(◕▽◕)／'],
  dance: ['ƪ(˘⌣˘)ʃ', 'ʃ(˘⌣˘)ƪ'],
  proud: ['٩(◕‿◕)۶', 'ᕙ(◕‿◕)ᕗ'],
  hug: ['⊂(◉‿◉)つ'],
  shrug: ['¯\\_(ツ)_/¯'],
  confused: ['¯\\(°_o)/¯', '(°_o)?'],
  sleepy: ['(–_–) zZ', '(–_–) zZz'],
  unimpressed: ['ಠ_ಠ', 'ಠ‿ಠ'],
  tickle: ['(≧▽≦)', '(✷‿✷)'],
};
/** How fast each face moves (ms per frame). */
const SPEED: Record<string, number> = { talking: 230, dance: 450, thinking: 700, listening: 1400, sleeping: 1600, sleepy: 1600 };
/** Each feeling has its own soft colour around the face. */
const GLOW: Record<string, string> = {
  happy: '#ffd36e', love: '#ff8fb8', surprised: '#8fd8ff', sad: '#8fa8ff', excited: '#ffb347', dance: '#c99bff',
  proud: '#7fe0a8', hug: '#ffa8c8', tickle: '#ffd36e', listening: '#6fe3c4', thinking: '#b9a6ff', talking: '#7fd3ff',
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
  const [feeling, setFeeling] = useState<{ face: string; until: number } | null>(null);
  const feel = (face: string, ms = 4500) => setFeeling({ face, until: Date.now() + ms });
  useEffect(() => {
    const onFace = (e: Event) => {
      const face = String((e as CustomEvent).detail ?? '');
      if (FACES[face]) feel(face, face === 'dance' ? 9000 : 4500);
    };
    window.addEventListener('faro:face', onFace);
    return () => window.removeEventListener('faro:face', onFace);
  }, []);

  // Nobody has talked to it for a while: it falls asleep (a tap wakes it up).
  const [lastActive, setLastActive] = useState(Date.now());
  useEffect(() => {
    if (call !== 'off') setLastActive(Date.now());
  }, [call]);
  const [now, setNow] = useState(Date.now());
  const [frame, setFrame] = useState(0);
  const [blink, setBlink] = useState(false);

  const showing = feeling && feeling.until > now ? feeling.face : null;
  const asleep = call === 'off' && now - lastActive > 120_000;
  const resting = call === 'off' ? (asleep ? 'sleeping' : 'rest') : muted ? 'muted' : call === 'speaking' ? 'talking' : call;
  const face = showing ?? resting;
  const frames: string[] = FACES[face] ?? ['(◕‿◕)'];

  useEffect(() => {
    const tick = window.setInterval(() => {
      setNow(Date.now());
      setFrame((f) => f + 1);
    }, SPEED[face] ?? 600);
    return () => window.clearInterval(tick);
  }, [face]);
  // Blinks now and then while resting or listening.
  useEffect(() => {
    if (face !== 'rest') return;
    let off = 0;
    const timer = window.setInterval(() => {
      setBlink(true);
      off = window.setTimeout(() => setBlink(false), 170);
    }, 3800 + Math.random() * 1500);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(off);
    };
  }, [face]);

  const shown = (blink && face === 'rest' ? '(–‿–)' : frames[frame % frames.length]) ?? '(◕‿◕)';

  // The face's size: as big as the resting face fits (70% of the width, a third of the height),
  // and smaller only for a wider face, so every face stays whole on the screen and none jumps.
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 360, h: 640 });
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    // The room inside the padding (it changes when the buttons open and the face moves aside).
    const look = () => {
      const st = getComputedStyle(el);
      const px = (v: string) => Number.parseFloat(v) || 0;
      setRoom({ w: el.clientWidth - px(st.paddingLeft) - px(st.paddingRight), h: el.clientHeight - px(st.paddingTop) - px(st.paddingBottom) });
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const widest = Math.max(...frames.map(widthAt100));
  const base = Math.min((room.w * 0.7 * 100) / widthAt100('(◕‿◕)'), room.h * 0.34);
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
    onTouchStart: (e: React.TouchEvent) => (startY.current = e.touches[0]?.clientY ?? null),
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

  const caption = readable(answer).slice(0, 220);
  const glow = GLOW[face] ?? '#7fd3ff';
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
      <button type="button" className={`companion-face face-${face}`} onClick={tapFace} aria-label={call === 'off' ? fill(t.compTap, { agent }) : agent} style={{ fontSize: `${Math.round(size)}px` }}>
        <span aria-hidden="true">{shown}</span>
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
