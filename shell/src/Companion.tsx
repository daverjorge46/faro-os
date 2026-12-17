import { type ShowSpec, type Shown, showsIn, shownFor } from './companion-shows.ts';
import { prefs } from './prefs.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';
import type { CarCall } from './CarMode.tsx';
import { fill, lang, t } from './i18n.ts';
import { readable } from './care.ts';
import { Icon } from './Icons.tsx';
import { modeSession } from './modes.ts';
import { MusicLayer, WeatherScene, parseWeather, weatherFromSky } from './companion-scenes.tsx';
import { LiveFace, type Move } from './companion-face.tsx';

interface PhoneApp {
  keepAwake?(on: boolean): void;
  immersive?(on: boolean): void;
  startCallIn?(session: string, ask: string): void;
  companion?(on: boolean): void;
  sky?(): string;
  musicPlaying?(): boolean;
  media?(action: string): void;
}

/**
 * The faces: a chosen set of kaomoji. Each is a short sequence of frames (eyes that roll while
 * thinking, arms that flex while working, a blink now and then). All frames are drawn once and the
 * phone's own animation shows them in turn (only their opacity changes, on the face's own layer):
 * no timers and no redrawing, so the face is lively without slowing the voice down.
 */
/** Frames shown in turn, seconds per frame, the face's movement (a CSS class), its glow (and ink). */
type Face = Shown;
const R = '(◔‿◔)';
const FACES: Record<string, Face> = {
  // At rest: looks around, blinks now and then.
  rest: { frames: [R, R, R, '( ◔‿◔)', R, R, '(◔‿◔ )', R, '(–‿–)'], beat: 0.7, move: 'float', glow: '#7fd3ff' },
  // Listening: wide eyes, leaning in, a slow blink.
  listening: { frames: ['ʘ‿ʘ', 'ʘ‿ʘ', 'ʘ‿ʘ', 'ʘ‿ʘ', 'ʘ‿ʘ', '(–‿–)'], beat: 0.6, move: 'lean', glow: '#6fe3c4' },
  // Waiting for the answer: eyes rolling round, then a puzzled glance.
  thinking: { frames: ['(◔_◔)', '(◑_◑)', '(◒_◒)', '(◐_◐)', '(◓_◓)', 'O_o', 'o_O'], beat: 0.32, move: 'still', glow: '#b9a6ff' },
  // Doing a task: flexing, busy.
  working: { frames: ['ᕙ(◔‿◔)ᕗ', 'ᕦ(◔‿◔)ᕤ', 'ᕙ(◔‿◔)ᕗ', 'ᕦ(◔‿◔)ᕤ', '( •̀ᴗ•́ )و'], beat: 0.38, move: 'bounce', glow: '#7fe0a8' },
  talking: { frames: [R, '(◔◡◔)', R, '(◔▿◔)'], beat: 0.22, move: 'bob', glow: '#7fd3ff' },
  muted: { frames: ['(θ‿θ)', '(θ‿θ)', '(θ‿θ)', '(–‿–)'], beat: 0.8, move: 'still', glow: '#9aa4b8' },
  sleeping: { frames: ['(–‿–) z', '(–‿–) zZ', '(–‿–) zZz'], beat: 0.9, move: 'float', glow: '#6c7894' },
  happy: { frames: ['(✷‿✷)', '(◠‿◠)'], beat: 0.4, move: 'bounce', glow: '#ffd36e' },
  love: { frames: ['( ◜‿◝ )♡', '( ◜‿◝ ) ♡'], beat: 0.45, move: 'beat', glow: '#ff8fb8' },
  amazed: { frames: ['(*_*)', '(*o*)'], beat: 0.4, move: 'beat', glow: '#ffd36e' },
  surprised: { frames: ['(☉｡☉)!', 'O_o', '(☉｡☉)!'], beat: 0.35, move: 'still', glow: '#8fd8ff' },
  wink: { frames: ['(◠‿◕)', R], beat: 0.5, move: 'float', glow: '#ffd36e' },
  excited: { frames: ['＼(°o°)／', '／(°o°)＼'], beat: 0.25, move: 'bounce', glow: '#ffb347' },
  dance: { frames: ['ƪ(˘⌣˘)ʃ', 'ʃ(˘⌣˘)ƪ'], beat: 0.45, move: 'sway', glow: '#c99bff' },
  proud: { frames: ['ᕙ(͡°‿ ͡°)ᕗ', 'ᕦ(͡°‿ ͡°)ᕤ'], beat: 0.4, move: 'bounce', glow: '#7fe0a8' },
  hug: { frames: ['⊂(◉‿◉)つ', '⊂(◕‿◕)つ'], beat: 0.5, move: 'beat', glow: '#ffa8c8' },
  shrug: { frames: ['¯\\_(ツ)_/¯', '_/(ツ)\\_'], beat: 0.5, move: 'still', glow: '#c9d3e6' },
  confused: { frames: ['¯\\(°_o)/¯', '¯\\(o_°)/¯'], beat: 0.5, move: 'still', glow: '#b9a6ff' },
  cheer: { frames: ['¯\\(◉‿◉)/¯', '＼(◉‿◉)／'], beat: 0.3, move: 'bounce', glow: '#ffd36e' },
  unimpressed: { frames: ['ಠ_ಠ', 'ಠ_ಠ', 'ಠ‿ಠ'], beat: 0.6, move: 'still', glow: '#ff9d7a' },
  sleepy: { frames: ['(–‿–) z', '(–‿–) zZ', '(–‿–) zZz'], beat: 0.9, move: 'float', glow: '#6c7894' },
  tickle: { frames: ['(≧▽≦)', '(✷‿✷)'], beat: 0.18, move: 'bounce', glow: '#ffd36e' },
  // Asked for ("put a sad face"), also for practising feelings.
  sad: { frames: ['(︶︹︶)', '(︶︹︶)', '(–︹–)'], beat: 0.9, move: 'still', glow: '#6f9cff' },
  crying: { frames: ['(╥﹏╥)', '(T_T)'], beat: 0.6, move: 'still', glow: '#6fb8ff' },
  angry: { frames: ['(╬ಠ益ಠ)', '(ಠ益ಠ╬)'], beat: 0.35, move: 'bob', glow: '#ff5c5c' },
  scared: { frames: ['(°ロ°)', '(⊙_⊙;)'], beat: 0.25, move: 'bob', glow: '#b9a6ff' },
  shy: { frames: ['(⁄ ⁄•⁄ω⁄•⁄ ⁄)', '(⁄ ⁄–⁄ω⁄–⁄ ⁄)'], beat: 0.7, move: 'lean', glow: '#ff9ec7' },
  silly: { frames: ['(◔ڡ◔)', '(◕ڡ◔)', '(◔ڡ◕)'], beat: 0.35, move: 'sway', glow: '#ffd36e' },
  calm: { frames: ['(︶‿︶)', '(︶‿︶)', '(–‿–)'], beat: 1.2, move: 'float', glow: '#8fe3d0' },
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
  { icon: '🎨', label: t.compShapes, say: t.compShapesSay },
  { icon: '🐾', label: t.compAnimals, say: t.compAnimalsSay },
];

/** The part of the day, for the background's colours (the phone also gives the weather). */
type Part = 'dawn' | 'day' | 'dusk' | 'night';
const partNow = (hour = new Date().getHours()): Part => (hour >= 5 && hour < 8 ? 'dawn' : hour >= 8 && hour < 17 ? 'day' : hour >= 17 && hour < 21 ? 'dusk' : 'night');
/** Dark enough that the face and its words stay easy to read: the centre and the edge of the glow. */
const SKY: Record<Part, [string, string]> = {
  dawn: ['#6a3326', '#140a0e'],
  day: ['#14527e', '#061322'],
  dusk: ['#5e1f52', '#120716'],
  night: ['#18245c', '#03050b'],
};
const WEATHER_TINT: Record<string, string> = { rain: '#3a4656', storm: '#2a2f3c', cloudy: '#3a4250', fog: '#3e444d', snow: '#5a6f8c' };

const FONT = "'Noto Sans', 'Noto Sans Symbols', 'Noto Sans Kannada', 'Segoe UI Symbol', system-ui, sans-serif";
let ruler: CanvasRenderingContext2D | null = null;
/** How wide a face is at 100px: measured once per face, so it always fits on the screen. */
const MONO = "'Noto Sans Mono', 'DejaVu Sans Mono', ui-monospace, monospace";
const widthAt100 = (text: string, mono = false) => {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return text.length * 60;
  ruler.font = `100px ${mono ? MONO : FONT}`;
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
  working = false,
  answer,
  onCall,
  onMute,
  onSay,
  onExit,
  onChat,
  onModes,
  modeIcon,
}: {
  agent: string;
  call: CarCall;
  muted: boolean;
  /** The agent is doing a task (its face shows it busy). */
  working?: boolean;
  answer: string;
  onCall: () => void;
  onMute: () => void;
  onSay: (text: string) => void;
  onExit: () => void;
  /** Straight to the chat (leaving the Companion until Faro opens again). */
  onChat: () => void;
  /** Opens the behaviour modes (as the chat header's button). */
  onModes?: () => void;
  /** The emoji of the mode in use, if any. */
  modeIcon?: string;
}) {
  const app = (window as unknown as { FaroPhone?: PhoneApp }).FaroPhone;
  const session = modeSession('companion');
  useEffect(() => {
    app?.keepAwake?.(true);
    app?.immersive?.(true);
    app?.companion?.(true);
    return () => {
      // Still the default view: Faro Phone keeps opening it for calls.
      if (prefs().startView !== 'companion') app?.companion?.(false);
      app?.keepAwake?.(false);
      app?.immersive?.(false);
    };
  }, [app]);

  // A feeling the voice chose (or a tap), shown for a few seconds over the face of the moment.
  // The sky outside: the part of the day here, and the weather from Faro Phone when it has it.
  const [sky, setSky] = useState<{ part: Part; weather: string; symbol: string; temp: number | null }>(() => ({ part: partNow(), weather: '', symbol: '', temp: null }));
  useEffect(() => {
    const read = () => {
      let from: Partial<{ weather: string; symbol: string; temp: number | null }> = {};
      try {
        from = JSON.parse(app?.sky?.() ?? '{}') as typeof from;
      } catch {
        /* no phone: the part of the day only */
      }
      setSky({ part: partNow(), weather: from.weather ?? '', symbol: from.symbol ?? '', temp: typeof from.temp === 'number' ? from.temp : null });
    };
    read();
    const timer = window.setInterval(read, 5 * 60_000);
    return () => window.clearInterval(timer);
  }, [app]);
  const [skyA, skyB] = SKY[sky.part];
  const skyCentre = WEATHER_TINT[sky.weather] ? `color-mix(in srgb, ${skyA} 55%, ${WEATHER_TINT[sky.weather]})` : skyA;

  const [feeling, setFeeling] = useState('');
  const feelTimer = useRef(0);
  const feel = (face: string, ms = 4500) => {
    window.clearTimeout(feelTimer.current);
    setFeeling(face);
    feelTimer.current = window.setTimeout(() => setFeeling(''), ms);
  };
  // What the agent works on (mail, weather…): a small sign circles the face until it is done.
  const [task, setTask] = useState('');
  useEffect(() => {
    const onFace = (e: Event) => {
      const face = String((e as CustomEvent).detail ?? '');
      if (face === 'taskdone') {
        setTask('');
        feel('happy', 1800);
      } else if (face.startsWith('task')) setTask(face.slice(4));
      else if (FACES[face]) feel(face, face === 'dance' ? 9000 : 4500);
    };
    window.addEventListener('faro:face', onFace);
    return () => {
      window.removeEventListener('faro:face', onFace);
      window.clearTimeout(feelTimer.current);
    };
  }, []);

  // Something asked to be seen (a cat, three red stars, the letter A, a sad face), for a while:
  // from the call's voice (faro:show) or from a [[show …]] mark in a written answer.
  const [shownSpec, setShownSpec] = useState<ShowSpec | null>(null);
  const showTimer = useRef(0);
  const showNow = (spec: ShowSpec | null) => {
    if (!spec || (spec.thing !== 'weather' && !shownFor(spec, FACES))) return;
    window.clearTimeout(showTimer.current);
    setShownSpec(spec);
    showTimer.current = window.setTimeout(() => setShownSpec(null), spec.thing === 'weather' ? 16_000 : spec.count || spec.text ? 14_000 : 10_000);
  };
  useEffect(() => {
    const onShow = (e: Event) => {
      const d = (e as CustomEvent).detail as Partial<ShowSpec> | undefined;
      if (d && typeof d.thing === 'string') showNow({ thing: d.thing, color: d.color || undefined, text: d.text || undefined, count: Number(d.count) || 1 });
    };
    window.addEventListener('faro:show', onShow);
    return () => {
      window.removeEventListener('faro:show', onShow);
      window.clearTimeout(showTimer.current);
    };
  }, []);
  const written = showsIn(answer ?? '');
  const writtenKey = written.spec ? JSON.stringify(written.spec) : '';
  useEffect(() => {
    if (written.spec) showNow(written.spec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writtenKey]);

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

  // Music playing on the phone (any app): notes and bars behind a dancing face, and big controls.
  const [music, setMusic] = useState(() => !!app?.musicPlaying?.());
  useEffect(() => {
    if (!app?.musicPlaying) return;
    const tick = window.setInterval(() => setMusic(!!app.musicPlaying?.()), 2000);
    return () => window.clearInterval(tick);
  }, [app]);
  const mediaKey = (action: string) => {
    touch();
    app?.media?.(action);
    window.setTimeout(() => setMusic(!!app?.musicPlaying?.()), 700);
  };
  const dancing = music && call === 'off';

  // The time and the day, big, for anyone who looks at the screen from across the room.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 20_000);
    return () => window.clearInterval(tick);
  }, []);

  // The weather asked for (or a tap on the sky): what the phone knows, unless the agent said otherwise.
  const weatherAsked = shownSpec?.thing === 'weather' ? parseWeather(shownSpec.text) : null;
  const weatherKind = weatherAsked ? (weatherAsked.kind ?? weatherFromSky(sky.weather, sky.part === 'night')) : null;
  const weatherTemp = weatherAsked ? (weatherAsked.temp ?? sky.temp) : null;

  useEffect(() => {
    if (!working && call === 'off') setTask('');
  }, [working, call]);
  const resting = call === 'off' ? (working ? 'working' : asleep ? 'sleeping' : 'rest') : muted ? 'muted' : call === 'speaking' ? 'talking' : working && call !== 'listening' ? 'working' : call;
  const face = feeling || (dancing && resting === 'rest' ? 'dance' : resting);
  const shownLook = shownSpec && shownSpec.thing !== 'weather' ? shownFor(shownSpec, FACES) : null;
  const look: Face = shownLook ?? FACES[face] ?? (FACES.rest as Face);
  const lookKey = shownSpec ? `show-${JSON.stringify(shownSpec)}` : face;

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
  const lines = Math.max(...look.frames.map((f) => f.split('\n').length));
  const art = !!look.art || lines > 1;
  const widest = Math.max(...look.frames.flatMap((f) => f.split('\n')).map((line) => widthAt100(line, art)));
  const base = Math.min((room.w * 0.7 * 100) / widthAt100(R), room.h * 0.34);
  // What is shown fills more of the screen (one big star, a little cat of several lines).
  const size = shownLook
    ? Math.max(28, Math.min((room.w * 0.82 * 100) / widest, (room.h * 0.58) / (lines * 1.15)))
    : Math.max(28, Math.min(base, (room.w * 0.86 * 100) / widest));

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

  // The games, music and the rest: only from the options button (no swipes, so nothing opens by accident).
  const [more, setMore] = useState(false);

  // The way out, like the simple view's: one tap asks, a second tap within a few seconds leaves.
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(false), 4000);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const caption = readable(written.text);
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
    <div className={`companion${more ? ' more' : ''}`} style={{ '--glow': glow, '--sky-a': skyCentre, '--sky-b': skyB } as React.CSSProperties} role="dialog" aria-modal="true" aria-label={t.compTitle}>
      {dancing && <MusicLayer />}
      <div className="companion-clock" aria-hidden="true">
        <strong>{now.toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' })}</strong>
        <span>{now.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>
      {(sky.symbol || sky.temp !== null) && (
        <button type="button" className="companion-sky" onClick={() => { touch(); showNow({ thing: 'weather' }); }} aria-label={t.compWeatherShow}>
          {sky.symbol} {sky.temp !== null ? `${sky.temp}°` : ''}
        </button>
      )}
      <div className="companion-stage" ref={stage}>
      {weatherKind ? (
        <button type="button" className="companion-scene-button" onClick={() => { touch(); setShownSpec(null); }} aria-label={t.close}>
          <WeatherScene kind={weatherKind} temp={weatherTemp} label={t.compWeather[weatherKind]} />
        </button>
      ) : !shownLook ? (
        <button type="button" className="companion-face live" onClick={tapFace} aria-label={call === 'off' ? fill(t.compTap, { agent }) : agent}>
          <LiveFace face={face} move={(look.move as Move) || 'float'} color={glow} talking={call === 'speaking' && !muted} task={working || call === 'thinking' ? task : ''} width={Math.round(room.w)} height={Math.round(Math.min(room.h * 0.62, room.w / 1.25))} />
        </button>
      ) : (
      <button
        type="button"
        className={`companion-face move-${look.move}${art ? ' art' : ''}`}
        onClick={tapFace}
        aria-label={call === 'off' ? fill(t.compTap, { agent }) : agent}
        style={{ fontSize: `${Math.round(size)}px`, ...(look.ink ? { color: look.ink } : {}) }}
      >
        {look.frames.map((frame, i, all) => (
          <span
            key={`${lookKey}-${i}`}
            className={all.length > 1 ? `face-frame n${all.length}` : 'face-frame'}
            aria-hidden="true"
            // Frame i shows during the i-th beat of the loop.
            style={all.length > 1 ? { animationDuration: `${look.beat * all.length}s`, animationDelay: `${-((all.length - i) % all.length) * look.beat}s` } : undefined}
          >
            {frame}
          </span>
        ))}

      </button>
      )}
      <p className="companion-line" aria-live="polite">{line}</p>
      {caption && call === 'off' && !asleep && <p className="companion-caption">{caption}</p>}
      </div>

      {/* The controls: one column of round buttons on the right, where the thumb is (lower right
          when upright, middle right when sideways), so the face keeps the centre. */}
      {dancing && (
        <div className="companion-media" role="group" aria-label={t.compMusic}>
          <button type="button" onClick={() => mediaKey('previous')} aria-label={t.mediaPrevious}>⏮︎</button>
          <button type="button" className="main" onClick={() => mediaKey('toggle')} aria-label={t.mediaPause}>⏸︎</button>
          <button type="button" onClick={() => mediaKey('next')} aria-label={t.mediaNext}>⏭︎</button>
        </div>
      )}
      <nav className="companion-rail" aria-label={t.compTitle}>
        <span className="companion-rail-item">
          {leaving && <span className="companion-rail-hint">{t.simpleExitSure}</span>}
          <button type="button" className={`companion-round${leaving ? ' sure' : ''}`} onClick={() => { touch(); if (leaving) onExit(); else setLeaving(true); }} aria-label={leaving ? t.simpleExitSure : t.compExit} title={t.compExit}>
            <Icon name="home" size={24} />
          </button>
        </span>
        <button type="button" className="companion-round" onClick={() => { touch(); onChat(); }} aria-label={t.compChat} title={t.compChat}>
          <Icon name="messages" size={24} />
        </button>
        {onModes && (
          <button type="button" className={`companion-round${modeIcon ? ' on' : ''}`} onClick={() => { touch(); setMore(false); onModes(); }} aria-label={t.modesTitle} title={t.modesTitle}>
            {modeIcon ? <span className="companion-mode-icon" aria-hidden="true">{modeIcon}</span> : <Icon name="sparkles" size={24} />}
          </button>
        )}
        <button type="button" className={`companion-round${more ? ' on' : ''}`} onClick={() => { touch(); setMore(!more); }} aria-expanded={more} aria-label={more ? t.close : t.compMore} title={t.compMore}>
          <Icon name={more ? 'close' : 'sliders'} size={24} />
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
