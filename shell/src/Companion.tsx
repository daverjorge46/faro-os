import { type ShowSpec, canShow, showsIn } from './companion-shows.ts';
import { modeSession } from './modes.ts';
import { CardView, ShowStage, cardsIn, cleanCard, type Card } from './companion-stage.tsx';
import { prefs } from './prefs.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';
import type { CarCall } from './CarMode.tsx';
import { fill, lang, t } from './i18n.ts';
import { readable } from './care.ts';
import { Icon } from './Icons.tsx';
import { MusicLayer, WeatherScene, parseWeather, weatherFromSky } from './companion-scenes.tsx';
import { LiveFace } from './companion-face.tsx';
import { direct } from './companion-director.ts';
import { AgentMenu, MODE_LOOKS, PlayMenu } from './companion-menus.tsx';
import { usePower } from './Power.tsx';
import { Orb } from './Orb.tsx';
import { useBack } from './back.ts';
import { railColumns } from './companion-columns.ts';
import { pickKaomoji } from './kaomoji.ts';

/** The feelings that may bring a kaomoji beside the face, and which one. */
const KAOMOJI_FOR_FACE: Record<string, string> = { laugh: 'laugh', celebrate: 'party', inlove: 'love', love: 'love', happy: 'happy', excited: 'party', dance: 'dance', surprised: 'surprised', amazed: 'star', wink: 'wink', proud: 'proud', sad: 'sad', oops: 'shy', sleeping: 'sleepy' };
import { fingerprint, firstTime } from './companion-once.ts';
import { FACES, type Look as Face } from './companion-poses.ts';
import { type Backdrop, backdropSkyAt, hourTone, parseBackdrop, saveBackdrop, savedBackdrop, screenMarksIn } from './companion-backdrop.ts';
import { BackdropScene } from './companion-background.tsx';
import type { TurnResult } from './companion-result.ts';
import { CompanionResultPanel, CompanionResultReopen } from './companion-result-view.tsx';
import { type CareCall, CareCallScreen } from './companion-call.tsx';
import { closest, familyFaces, look as lookOnce, startEye, stopEye, syncFamily, whoIs } from './face-family.ts';

interface PhoneApp {
  keepAwake?(on: boolean): void;
  immersive?(on: boolean): void;
  startCallIn?(session: string, ask: string): void;
  callState?(): string;
  companion?(on: boolean): void;
  sky?(): string;
  musicPlaying?(): boolean;
  nowPlaying?(): string;
  watchFaces?(on: boolean): string;
  gaze?(): string;
  media?(action: string): void;
}

/** The faces the Companion makes: how the whole face moves, and its glow. The face itself is drawn live (companion-face.tsx). */

/** The part of the day, for the background's colours (the phone also gives the weather). */
type Part = 'dawn' | 'day' | 'dusk' | 'night';
const partNow = (hour = new Date().getHours()): Part => (hour >= 5 && hour < 8 ? 'dawn' : hour >= 8 && hour < 17 ? 'day' : hour >= 17 && hour < 21 ? 'dusk' : 'night');
/** The sky of the hour: light enough to feel like day (or a clear night), with the face still easy to read. */
const SKY: Record<Part, [string, string]> = {
  dawn: ['#b8653f', '#3e1c24'],
  day: ['#2b84c4', '#123b60'],
  dusk: ['#90408a', '#2c1236'],
  night: ['#2d3f8e', '#0b1230'],
};
const WEATHER_TINT: Record<string, string> = { rain: '#3a4656', storm: '#2a2f3c', cloudy: '#3a4250', fog: '#3e444d', snow: '#5a6f8c' };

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
  working: chatWorking = false,
  answer,
  result = null,
  resultClosed = false,
  onResultClose = () => undefined,
  onResultOpen = () => undefined,
  onCall,
  onMute,
  onSay,
  onExit,
  onChat,
  onModes,
  modeIcon,
  modeKey,
  avatar,
  onProfile,
  onTasks,
  onLibrary,
  request,
  behind = false,
  onChildHere,
  incoming = null,
  onIncomingDone = () => undefined,
}: {
  agent: string;
  call: CarCall;
  muted: boolean;
  /** The agent is doing a task (its face shows it busy). */
  working?: boolean;
  answer: string;
  /** What the agent's last turn made to look at (pictures, files), shown between the face and the buttons. */
  result?: TurnResult | null;
  /** The owner closed it: only a small button to see it again shows. */
  resultClosed?: boolean;
  onResultClose?: () => void;
  onResultOpen?: () => void;
  onCall: () => void;
  onMute: () => void;
  onSay: (text: string) => void;
  onExit: () => void;
  /** The written conversation, opened over the animated screen (the one chat, with its history and editor). */
  onChat: () => void;
  /** The written conversation is open over it: the screen stays (its call and its person) but out of sight and reach. */
  behind?: boolean;
  /** Whether a child is in front (from the camera): the conversation closes for them. */
  onChildHere?: (child: boolean) => void;
  /** Opens the behaviour modes (as the chat header's button). */
  onModes?: () => void;
  /** The agent calling the owner by itself (Care), until answered. */
  incoming?: CareCall | null;
  onIncomingDone?: () => void;
  /** The emoji of the mode in use, if any. */
  modeIcon?: string;
  /** The conversation of the mode chosen (its own role), if one is: calls from here go to it. */
  modeKey?: string;
  /** Asks the engine (the agent's automations, in its menu). */
  request?: <T>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;
  /** The agent's picture, and opening its profile (name, picture, model), as in the normal view. */
  avatar?: string;
  onProfile?: () => void;
  /** Tasks and the Library, opened over the animated screen (small buttons beside the call). */
  onTasks?: () => void;
  onLibrary?: () => void;
}) {
  const app = (window as unknown as { FaroPhone?: PhoneApp }).FaroPhone;
  // The chat's own conversation (main, or the mode chosen): what is said and done here shows in its chat.
  // The call's conversation: the mode chosen, or else the animated screen's own name for it, which
  // the server takes as the agent's main conversation (the phone only starts calls in a mode's name),
  // so what is said and done here shows in the chat too.
  const session = modeKey || modeSession('companion');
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
  // A background the owner asked for (a colour, a scene, a design) instead of the sky of the hour.
  const [backdrop, setBackdrop] = useState<Backdrop | null>(() => savedBackdrop());

  const [feeling, setFeeling] = useState('');
  const feelTimer = useRef(0);
  // A feeling asked for ("ponte triste") is held while it shows: the faces that follow the voice's
  // words (a laugh, "muy bien") do not replace it.
  const askedUntil = useRef(0);
  const feel = (face: string, ms = 4500, asked = false) => {
    if (!asked && Date.now() < askedUntil.current) return;
    if (asked) askedUntil.current = Date.now() + ms;
    window.clearTimeout(feelTimer.current);
    setFeeling(face);
    feelTimer.current = window.setTimeout(() => setFeeling(''), ms);
    popKaomoji(face);
  };
  // Now and then (not every time, and not often), a kaomoji pops up beside the face for a feeling:
  // an extra touch over the live face, never instead of it.
  const [pop, setPop] = useState<{ k: string; at: number } | null>(null);
  const popAt = useRef(0);
  const popKaomoji = (face: string) => {
    const id = KAOMOJI_FOR_FACE[face];
    if (!id || Date.now() - popAt.current < 45_000 || Math.random() > 0.4) return;
    popAt.current = Date.now();
    const k = pickKaomoji(id);
    if (!k) return;
    setPop({ k, at: popAt.current });
    window.setTimeout(() => setPop((now) => (now?.at === popAt.current ? null : now)), 2900);
  };
  // What the agent works on (mail, weather…): a small sign circles the face until it is done.
  const [task, setTask] = useState('');
  useEffect(() => {
    const onFace = (e: Event) => {
      const face = String((e as CustomEvent).detail ?? '');
      // The voice turned the camera on or off ("mírame", "deja de mirarme").
      if (face === 'cameraon' || face === 'cameraoff') {
        window.dispatchEvent(new CustomEvent('faro:camera-set', { detail: face === 'cameraon' }));
        return;
      }
      if (face === 'taskdone') {
        setTask('');
        feel('celebrate', 2600);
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
  const shownAt = useRef(0);
  const showNow = (spec: ShowSpec | null) => {
    if (!spec || !canShow(spec, FACES)) return;
    // A feeling is the living face itself making it, big.
    if (FACES[spec.thing]) return feel(spec.thing, 9000, true);
    window.clearTimeout(showTimer.current);
    // Something new to see replaces a card that was there.
    setCard(null);
    // Each showing starts fresh (another kaomoji, the pop-in again), even of the same thing.
    shownAt.current = Date.now();
    setShownSpec(spec);
    showTimer.current = window.setTimeout(() => setShownSpec(null), spec.thing === 'weather' ? 16_000 : (spec.count ?? 1) > 1 || spec.text ? 14_000 : 11_000);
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
  const written = showsIn(cardsIn(answer ?? '').text);
  const writtenCard = cardsIn(answer ?? '').card;
  // What the last answer showed before this screen opened (an elephant from an earlier game) is
  // not drawn again: only a new answer's [[show …]] is.
  // Each answer's marks act once on this device: what was seen is not shown again when the screen
  // reopens or the conversation loads again (companion-once.ts).
  const answerPrint = fingerprint(answer ?? '');
  const openedWith = useRef(answerPrint);
  useEffect(() => {
    if (openedWith.current === answerPrint) firstTime(`show:${answerPrint}`);
    if (written.spec && firstTime(`show:${answerPrint}`)) showNow(written.spec);
    openedWith.current = '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answerPrint]);

  // A card from the agent's work (the weather, the mail, a list…): on the stage until closed, or a
  // while after the voice stopped talking about it.
  const [card, setCard] = useState<Card | null>(null);
  const cardTimer = useRef(0);
  const showCard = (next: Card | null) => {
    if (!next) return;
    window.clearTimeout(showTimer.current);
    setShownSpec(null);
    setCard(next);
  };
  // "Limpia la pantalla", "cambia el fondo a azul / lluvia / estrellas moradas", "fondo normal".
  const screenDo = (what: string) => {
    const [verb = '', ...rest] = what.trim().split(/\s+/);
    if (/^(clear|clean|close|limpia|cierra)/i.test(verb)) {
      window.clearTimeout(showTimer.current);
      window.clearTimeout(cardTimer.current);
      setCard(null);
      setShownSpec(null);
      setFeeling('');
      setHello('');
      return;
    }
    if (/^(background|fondo|bg)$/i.test(verb)) {
      const next = parseBackdrop(rest.join(' '));
      if (next === null) return;
      const chosen = next === 'auto' ? null : next;
      setBackdrop(chosen);
      saveBackdrop(chosen);
    }
  };
  // The background was changed from what the owner typed (Chat does it at once).
  useEffect(() => {
    const onBackdrop = () => setBackdrop(savedBackdrop());
    window.addEventListener('faro:backdrop', onBackdrop);
    return () => window.removeEventListener('faro:backdrop', onBackdrop);
  }, []);
  useEffect(() => {
    const onCard = (e: Event) => {
      const raw = (e as CustomEvent).detail as { kind?: unknown; do?: unknown } | undefined;
      if (raw && raw.kind === 'screen' && typeof raw.do === 'string') return screenDo(raw.do.slice(0, 100));
      showCard(cleanCard(raw));
    };
    window.addEventListener('faro:card', onCard);
    return () => window.removeEventListener('faro:card', onCard);
  }, []);
  const writtenScreen = screenMarksIn(answer ?? '').join('|');
  // Only a new answer's marks: an old answer's "[[screen background …]]" applied again each time the
  // screen opened, undoing the background just chosen in Settings.
  const openedWithScreen = useRef(answerPrint);
  useEffect(() => {
    if (openedWithScreen.current === answerPrint) firstTime(`screen:${answerPrint}`);
    if (writtenScreen && firstTime(`screen:${answerPrint}`)) for (const what of writtenScreen.split('|')) screenDo(what);
    openedWithScreen.current = '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answerPrint]);
  // The same for a card: an old answer's card does not come back each time the screen opens.
  const openedWithCard = useRef(answerPrint);
  useEffect(() => {
    if (openedWithCard.current === answerPrint) firstTime(`card:${answerPrint}`);
    if (writtenCard && firstTime(`card:${answerPrint}`)) showCard(writtenCard);
    openedWithCard.current = '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answerPrint]);
  useEffect(() => {
    window.clearTimeout(cardTimer.current);
    // A video stays until it is closed; the rest goes a while after the voice stopped telling it.
    if (!card || call === 'speaking' || card.kind === 'video' || card.kind === 'game') return;
    cardTimer.current = window.setTimeout(() => setCard(null), 45_000);
    return () => window.clearTimeout(cardTimer.current);
  }, [card, call]);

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
  // What the agent put on (the name asked for), and when music last sounded: the player stays a
  // while after a pause, so play is one touch away.
  const [playingWhat, setPlayingWhat] = useState(() => app?.nowPlaying?.() ?? '');
  const [musicAt, setMusicAt] = useState(() => (app?.musicPlaying?.() ? Date.now() : 0));
  // When the music was paused from Faro's own player (it stays a minute after that).
  const [pausedHereAt, setPausedHereAt] = useState(0);
  // That minute over, the player goes (nothing else would redraw the screen to take it away).
  useEffect(() => {
    if (!pausedHereAt) return;
    const timer = window.setTimeout(() => setPausedHereAt(0), Math.max(0, 60_000 - (Date.now() - pausedHereAt)));
    return () => window.clearTimeout(timer);
  }, [pausedHereAt]);
  const readMusic = () => {
    const on = !!app?.musicPlaying?.();
    setMusic(on);
    if (on) setMusicAt(Date.now());
    setPlayingWhat(app?.nowPlaying?.() ?? '');
  };
  useEffect(() => {
    if (!app?.musicPlaying) return;
    const tick = window.setInterval(readMusic, 2000);
    return () => window.clearInterval(tick);
  }, [app]);
  // A video its owner does not allow outside YouTube: in a call the voice is told, so it finds
  // another (the card itself offers to open it in YouTube).
  useEffect(() => {
    const blocked = (e: Event) => {
      const d = (e as CustomEvent).detail as { title?: string } | undefined;
      if ((app?.callState?.() ?? call) === 'off') return;
      const text = `(The video "${(d?.title ?? '').slice(0, 80)}" cannot play on the screen: its owner allows it only on YouTube. Say so in a few words and put another video of the same on the screen.)`;
      void fetch('/faro/api/voice/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) }).catch(() => undefined);
    };
    window.addEventListener('faro:video-blocked', blocked);
    return () => window.removeEventListener('faro:video-blocked', blocked);
  }, [call]); // eslint-disable-line react-hooks/exhaustive-deps
  const mediaKey = (action: string) => {
    touch();
    if (action === 'toggle' || action === 'pause') setPausedHereAt(music ? Date.now() : 0);
    // A video on the screen: the buttons drive it (play, pause, back and forward 15 s). The phone's
    // media keys do not reach a video playing inside Faro.
    if (card?.kind === 'video') {
      window.dispatchEvent(new CustomEvent('faro:tv', { detail: action }));
      window.setTimeout(readMusic, 700);
      return;
    }
    app?.media?.(action);
    window.setTimeout(readMusic, 700);
  };
  const dancing = music && call === 'off';

  // The time and the day, big, for anyone who looks at the screen from across the room.
  const [now, setNow] = useState(() => new Date());
  // The chosen background stays still; only its colours follow the hour of the day.
  const [skyA, skyB] = backdrop ? backdropSkyAt(backdrop, now) : SKY[sky.part];
  const skyCentre = !backdrop && WEATHER_TINT[sky.weather] ? `color-mix(in srgb, ${skyA} 55%, ${WEATHER_TINT[sky.weather]})` : skyA;
  const drawLight = backdrop ? hourTone(now).light : 1;
  // The player shows only while something plays (music, or a video on the screen). Paused from its
  // own button it stays a minute, so play is one touch away; otherwise it goes when the sound stops.
  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 20_000);
    return () => window.clearInterval(tick);
  }, []);

  // The weather asked for (or a tap on the sky): what the phone knows, unless the agent said otherwise.
  const weatherAsked = shownSpec?.thing === 'weather' ? parseWeather(shownSpec.text) : null;
  const weatherKind = weatherAsked ? (weatherAsked.kind ?? weatherFromSky(sky.weather, sky.part === 'night')) : null;
  const weatherTemp = weatherAsked ? (weatherAsked.temp ?? sky.temp) : null;

  // What the agent is working on (asked by voice, it goes on after the call): shown while it lasts,
  // so the agent is seen at work instead of asleep. Asked of Faro every few seconds while shown.
  const [work, setWork] = useState<Array<{ what: string; since: number; kind: string }>>([]);
  useEffect(() => {
    let gone = false;
    const look = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch('/faro/api/voice/work');
        const body = response.ok ? ((await response.json()) as { items?: Array<{ what: string; since: number; kind: string }> }) : null;
        if (!gone && body) setWork(Array.isArray(body.items) ? body.items : []);
      } catch {
        /* offline: keep what was known */
      }
    };
    void look();
    const timer = window.setInterval(() => void look(), 4000);
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, []);
  const working = chatWorking || work.length > 0;
  useEffect(() => {
    if (working) setAsleep(false);
  }, [working]);
  useEffect(() => {
    if (!working && call === 'off') setTask('');
  }, [working, call]);
  // What the screen shows, decided in one place (companion-director.ts, with its tests).
  const view = direct({
    call,
    muted,
    working,
    asleep,
    music,
    feeling,
    shown: !!shownSpec,
    card: card?.kind ?? null,
    pausedHere: pausedHereAt > 0 && Date.now() - pausedHereAt < 60_000,
  });
  const face = view.face;
  const player = view.player;
  // Something asked for is on the screen right now (the camera rests meanwhile).
  const onScreen = useRef(false);
  onScreen.current = !!feeling || !!shownSpec || !!card;
  const look: Face = FACES[face] ?? FACES.rest!;
  // Something on the stage (a thing shown, the weather, a card): the face steps into a corner.
  const staged = view.staged;

  // The room the face has (it changes when the buttons open or the phone turns).
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 360, h: 640 });
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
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
    // In a call the big buttons go to the call's voice, as if said aloud: it tells the story, plays
    // and draws on this screen itself. Only if the voice cannot take it does the chat get it.
    // The phone's own call state, read now (the one on screen is polled and can be a moment old).
    const callNow = app?.callState?.() ?? call;
    if (callNow !== 'off') {
      if (!ask) return undefined;
      void fetch('/faro/api/voice/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: ask }) })
        .then((r) => (r.ok ? r.json() : { told: false }))
        .then((r: { told?: boolean }) => {
          if (r.told) return;
          // Faro has no call: it starts one with this request (never the written chat, which
          // cannot tell the story or play on this screen).
          if (app?.startCallIn) app.startCallIn(session, ask);
          else onSay(ask);
        })
        .catch(() => onSay(ask));
      return undefined;
    }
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
  // The way of talking in use, as its soft icon (the modes' menu draws them the same).
  const modeLook = modeIcon && modeKey ? MODE_LOOKS[modeKey.replace(/^.*faro-mode-/, '')] : undefined;
  // The row (or rows) of buttons: the menus open just above it, never over it.
  const rail = useRef<HTMLElement>(null);
  const [railH, setRailH] = useState(68);
  // Its width too: sideways it stands on the right, and what is shown keeps clear of it.
  const [railW, setRailW] = useState(0);
  useLayoutEffect(() => {
    const el = rail.current;
    if (!el) return;
    const measure = () => {
      setRailH(el.offsetHeight);
      setRailW(el.offsetWidth);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // The agent's menu: its work, automations, shortcuts and its on/off switch.
  const [hub, setHub] = useState(false);
  const [power, setPower] = usePower();
  // The chat inside the animated screen: the face moves up, the conversation slides in below.
  // The back gesture closes its menus and the written chat first.
  useBack(more || hub, () => {
    setMore(false);
    setHub(false);
  });

  // The eyes follow the person in front (the front camera, only on the phone, only when chosen).
  const [lookAtMe, setLookAtMe] = useState(() => {
    try {
      return localStorage.getItem('faro.companion.look') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const set = (e: Event) => {
      const on = !!(e as CustomEvent).detail;
      setLookAtMe(on);
      try {
        localStorage.setItem('faro.companion.look', on ? '1' : '0');
      } catch {
        /* private mode */
      }
    };
    window.addEventListener('faro:camera-set', set);
    return () => window.removeEventListener('faro:camera-set', set);
  }, []);
  const toggleLook = () => {
    const next = !lookAtMe;
    setLookAtMe(next);
    try {
      localStorage.setItem('faro.companion.look', next ? '1' : '0');
    } catch {
      /* private mode */
    }
  };
  // The family this phone recognises (Options → Family), and who is in front now.
  const [family, setFamily] = useState(() => familyFaces());
  useEffect(() => {
    const again = () => setFamily(familyFaces());
    window.addEventListener('faro:family', again);
    // In Faro Phone, level the family with the copy kept on Faro (a reinstalled app gets it back).
    if (app) void syncFamily();
    return () => window.removeEventListener('faro:family', again);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The camera button on: with family added (menu → Family faces), it also recognises them.
  const recognising = (() => {
    try {
      return lookAtMe && !!app?.watchFaces && family.length > 0 && localStorage.getItem('faro.family.consent') === '1';
    } catch {
      return false;
    }
  })();
  const gazeNow = useRef('');
  const [person, setPerson] = useState<{ name: string; minor: boolean } | null>(null);
  const [hello, setHello] = useState('');
  // What the camera is doing, shown small under the face while it is on (so it never fails silently).
  const [eyeState, setEyeState] = useState('');
  useEffect(() => {
    if (!recognising) return void setEyeState('');
    let stopped = false;
    // The last few good looks (who each one was, '' when nobody saved): a person counts only when
    // nearly all of them agree, so it never flips between two people.
    const votes: string[] = [];
    let current = '';
    const greeted = new Map<string, number>();
    let lastSeen = Date.now();
    let away = Date.now();
    let present = false;
    const tell = (p: { name: string; minor: boolean; note: string } | null) =>
      void fetch('/faro/api/voice/who', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p ?? { name: '' }) }).catch(() => undefined);
    void (async () => {
      setEyeState(t.eyeStarting);
      try {
        await startEye();
      } catch {
        setEyeState(t.eyeFailed);
        return;
      }
      setEyeState(t.eyeNobody);
      while (!stopped) {
        // While a face, a drawing, a card or a video is on the screen it looks less often (looking is
        // heavy on a phone and made what was shown stutter), but it never stops: it used to rest the
        // whole time a card stayed up, or whenever the face followed the voice, and so stopped
        // recognising anyone. It also looks less once it knows who is there.
        if (!document.hidden) {
          const sight = await lookOnce().catch(() => null);
          gazeNow.current = sight ? `${sight.x},${sight.y}` : '';
          if (sight) {
            lastSeen = Date.now();
            if (!present && Date.now() - away > 30_000) {
              setAsleep(false);
              feel('happy', 2500);
            }
            present = true;
            setLastActive(Date.now());
            if (!sight.print || !sight.clear) {
              setEyeState(current ? fill(t.eyeKnown, { name: family.find((f) => f.id === current)?.name ?? '' }) : t.eyeCloser);
            } else {
              const found = whoIs(sight.print, family);
              const near = closest(sight.print, family);
              votes.push(found?.id ?? '');
              if (votes.length > 5) votes.shift();
              const count = (id: string) => votes.filter((v) => v === id).length;
              const pct = String(Math.round(near.score * 100));
              // Sure enough: clearly them (a high likeness) twice running when nobody is known yet;
              // otherwise four of the last five good looks. Changing from one known person to another
              // always takes four, so it never flips between two people.
              const quick = !current && near.score >= 0.7 && count(found?.id ?? '-') >= 2 && votes.slice(-2).every((v) => v === found?.id);
              if (found && current !== found.id && (quick || count(found.id) >= 4)) {
                current = found.id;
                setPerson({ name: found.name, minor: found.minor });
                tell({ name: found.name, minor: found.minor, note: found.note });
                // Greeted once, not again for ten minutes.
                if (Date.now() - (greeted.get(found.id) ?? 0) > 600_000) {
                  greeted.set(found.id, Date.now());
                  setHello(fill(t.compHello, { name: found.name }));
                  window.setTimeout(() => setHello(''), 5000);
                  feel(found.minor ? 'excited' : 'happy', 2500);
                }
              } else if (current && count('') >= 4) {
                // Someone not saved has been in front for a while: nobody known is there now.
                current = '';
                setPerson(null);
                tell(null);
              }
              const who = family.find((f) => f.id === current);
              setEyeState(who ? fill(t.eyeKnown, { name: who.name }) + ` (${pct}%)` : found ? t.eyeFace : fill(t.eyeStranger, { pct }));
            }
          } else {
            if (present) away = Date.now();
            present = false;
            setEyeState(t.eyeNobody);
            votes.length = 0;
            // Nobody in front for a minute: nobody known is there any more.
            if (current && Date.now() - lastSeen > 60_000) {
              current = '';
              setPerson(null);
              tell(null);
            }
          }
        }
        await new Promise((r) => setTimeout(r, onScreen.current ? 3_500 : current ? 2_000 : 900));
      }
    })();
    return () => {
      stopped = true;
      gazeNow.current = '';
      stopEye();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recognising, family]);
  const childHere = !!person?.minor;
  const childNow = useRef(onChildHere);
  childNow.current = onChildHere;
  useEffect(() => childNow.current?.(childHere), [childHere]);

  useEffect(() => {
    if (!lookAtMe || !app?.watchFaces || recognising) return;
    const sync = () => app.watchFaces?.(!document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('faro:camera', sync);
    // Someone comes in front after a while away: it wakes up and is glad to see them.
    let away = Date.now();
    let present = false;
    const look = window.setInterval(() => {
      const seen = !!app.gaze?.();
      if (seen && !present && Date.now() - away > 30_000) {
        setAsleep(false);
        setLastActive(Date.now());
        feel('happy', 2500);
      }
      if (!seen && present) away = Date.now();
      if (seen) setLastActive(Date.now());
      present = seen;
    }, 700);
    return () => {
      window.clearInterval(look);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('faro:camera', sync);
      app.watchFaces?.(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookAtMe, app, recognising]);

  // Touching the face: stroking it makes it glad; holding it in a call turns the microphone off or on.
  // A stroke is answered differently each time (never the same face twice running), and it grows
  // while the stroking goes on: a slow, long stroke makes it purr and then melt; a quick rub
  // tickles it and then makes it silly.
  const touchState = useRef({ x: 0, y: 0, moved: 0, at: 0, held: false, timer: 0, pet: 0, last: '' });
  const petted = (st: { moved: number; at: number; pet: number; last: string }) => {
    const quick = st.moved / Math.max(1, Date.now() - st.at) > 1.1;
    if (st.pet === 0) {
      const faces = ['love', 'hug', 'shy', 'wink', 'happy', 'calm', 'silly', 'proud'].filter((f) => f !== st.last);
      const face = faces[Math.floor(Math.random() * faces.length)] ?? 'love';
      st.last = face;
      navigator.vibrate?.(15);
      feel(face, 2600);
    } else if (st.pet === 1) {
      navigator.vibrate?.(quick ? [10, 30, 10, 30, 10] : 25);
      feel(quick ? 'tickle' : 'purr', 3200);
    } else {
      navigator.vibrate?.(quick ? [15, 25, 15] : [30, 60, 30]);
      feel(quick ? 'silly' : 'love', 3600);
    }
    st.pet += 1;
  };
  const faceTouch = {
    onPointerDown: (e: React.PointerEvent) => {
      const st = touchState.current;
      st.x = e.clientX;
      st.y = e.clientY;
      st.moved = 0;
      st.at = Date.now();
      st.held = false;
      st.pet = 0;
      window.clearTimeout(st.timer);
      st.timer = window.setTimeout(() => {
        if (touchState.current.moved < 20 && call !== 'off') {
          touchState.current.held = true;
          navigator.vibrate?.([20, 40, 20]);
          onMute();
          feel('calm', 1800);
        }
      }, 650);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const st = touchState.current;
      if (!st.at) return;
      st.moved += Math.hypot(e.clientX - st.x, e.clientY - st.y);
      st.x = e.clientX;
      st.y = e.clientY;
      if (st.moved > 90 && !st.held) {
        st.held = true;
        window.clearTimeout(st.timer);
        petted(st);
      } else if ((st.pet === 1 && st.moved > 700) || (st.pet === 2 && st.moved > 1700)) petted(st);
    },
    onPointerUp: () => {
      window.clearTimeout(touchState.current.timer);
      touchState.current.at = 0;
    },
  };
  // Swiping across the screen (right to left or left to right) clears what is on it: a card, a
  // video, a story's pictures. It slides out the way the finger went.
  const [sweep, setSweep] = useState<'' | 'left' | 'right'>('');
  const swipe = useRef({ x: 0, y: 0, at: 0, swallow: 0 });
  const sweepTouch = {
    onPointerDownCapture: (e: React.PointerEvent) => {
      swipe.current = { ...swipe.current, x: e.clientX, y: e.clientY, at: Date.now() };
    },
    onPointerUpCapture: (e: React.PointerEvent) => {
      const st = swipe.current;
      const dx = e.clientX - st.x;
      const dy = e.clientY - st.y;
      const quick = Date.now() - st.at < 700;
      st.at = 0;
      if (!staged || sweep || more || hub || !quick || Math.abs(dx) < 80 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
      st.swallow = Date.now();
      touch();
      navigator.vibrate?.(18);
      setSweep(dx < 0 ? 'left' : 'right');
      window.setTimeout(() => {
        screenDo('clear');
        setSweep('');
      }, 260);
    },
    // The finger lifted on a card or a picture after a swipe: that is not a tap on it.
    onClickCapture: (e: React.MouseEvent) => {
      if (Date.now() - swipe.current.swallow < 400) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
  };
  // A stroke or a hold is not a tap.
  const tapIfTap = () => {
    if (touchState.current.held) {
      touchState.current.held = false;
      return;
    }
    tapFace();
  };

  // The way out: one tap asks, a second tap within a few seconds leaves.
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(false), 4000);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const caption = readable(written.text);
  // A result to look at takes the caption's place (its words come with it) until it is closed;
  // anything on the stage (a card, the weather, a thing shown) comes first.
  const showingResult = !!result && !resultClosed && !staged;
  const glow = look.glow;
  const doing = work[0];
  const workLine = doing
    ? `${doing.what ? fill(t.compWorkingOn, { agent, what: doing.what }) : fill(t.compWorking, { agent })}${work.length > 1 ? ` (+${work.length - 1})` : ''} · ${Math.max(1, Math.round((now.getTime() - doing.since) / 60_000))} min`
    : working
      ? fill(t.compWorking, { agent })
      : '';
  const line = {
    work: workLine,
    asleep: t.compAsleep,
    tap: fill(t.compTap, { agent }),
    muted: fill(t.appCallMuted, { agent }),
    listening: t.carListening,
    thinking: fill(t.carThinking, { agent }),
    none: '',
  }[view.caption];

  // The agent is calling: it wakes up, glad, and the options make way.
  useEffect(() => {
    if (!incoming) return;
    setAsleep(false);
    setLastActive(Date.now());
    setMore(false);
    setHub(false);
    feel('happy', 4000, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming?.id]);
  // The sheets opened over the animated screen (the modes) take its glow too.
  useEffect(() => {
    document.documentElement.style.setProperty('--comp-glow', glow);
  }, [glow]);
  // How many buttons sit in the top group (for its columns).
  const topCount = 1 + (app?.watchFaces ? 1 : 0) + (onModes ? 1 : 0) + 1 + (onTasks && !childHere ? 1 : 0) + (onLibrary && !childHere ? 1 : 0);
  return (
    <div {...sweepTouch} inert={behind} className={`companion${behind ? ' behind' : ''}${sweep ? ` sweep-${sweep}` : ''}${more || hub ? ' more' : ''}${staged ? ' staged' : ''}${player ? ' with-player' : ''}${showingResult ? ' with-result' : ''}`} style={{ '--glow': glow, '--sky-a': skyCentre, '--sky-b': skyB, '--rail-h': `${railH}px`, '--rail-w': `${railW}px` } as React.CSSProperties} role="dialog" aria-modal="true" aria-label={t.compTitle}>
      {backdrop && (backdrop.scene || backdrop.glyphs?.length) && <BackdropScene backdrop={backdrop} light={drawLight} />}
      {dancing && <MusicLayer />}
      {staged && (
        <button type="button" className="companion-mini" onClick={tapFace} aria-label={agent}>
          <LiveFace face={face === 'rest' ? 'happy' : face} move={look.move} color={glow} talking={call === 'speaking' && !muted} task={working || call === 'thinking' ? task || 'work' : ''} width={132} height={96} listening={call === 'listening' && !muted} follow={lookAtMe || recognising} gaze={recognising ? () => gazeNow.current : undefined} />
        </button>
      )}
      {/* The agent's picture, top left: a touch opens its profile, as in the normal view. */}
      {onProfile && !childHere && (
        <button type="button" className="companion-avatar" onClick={() => { touch(); setMore(false); setHub(false); onProfile(); }} aria-label={fill(t.profileTitle, { agent })} title={fill(t.profileTitle, { agent })}>
          <Orb avatar={avatar ?? ''} className="online" />
        </button>
      )}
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
      {card ? (
        <CardView card={card} weatherLabel={(k) => t.compWeather[k]} onClose={() => { touch(); setCard(null); }} closeLabel={t.close} callOn={call !== 'off'} onPick={(option, right) => {
          setLastActive(Date.now());
          feel(right === false ? 'calm' : right ? 'cheer' : 'happy', 2200, true);
          // What was touched goes to the call's voice (it carries the game on), or else to the chat.
          const said = `${option}${right === true ? ' (right)' : right === false ? ' (wrong)' : ''}`;
          const written = fill(right === true ? t.compGameRight : right === false ? t.compGameWrong : t.compGamePicked, { choice: option });
          // The call had ended: it starts again with what was touched, so the voice goes on with the game
          // (the written chat never takes over a game: it cannot show anything here).
          if (call === 'off') return talk(written);
          void fetch('/faro/api/voice/tap', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: said }) })
            .then((r) => (r.ok ? r.json() : { told: false }))
            .then((r: { told?: boolean }) => { if (!r.told) onSay(written); })
            .catch(() => onSay(written));
        }} />
      ) : weatherKind ? (
        <button type="button" className="companion-scene-button" onClick={() => { touch(); setShownSpec(null); }} aria-label={t.close}>
          <WeatherScene kind={weatherKind} temp={weatherTemp} label={t.compWeather[weatherKind]} />
        </button>
      ) : shownSpec ? (
        <button type="button" className="companion-scene-button" onClick={() => { touch(); setShownSpec(null); }} aria-label={t.close}>
          <ShowStage key={shownAt.current} spec={shownSpec} />
        </button>
      ) : (
        <button type="button" className={`companion-face live${showingResult ? ' compact' : ''}`} onClick={tapIfTap} {...faceTouch} onPointerCancel={faceTouch.onPointerUp} aria-label={call === 'off' ? fill(t.compTap, { agent }) : agent}>
          <LiveFace face={face} move={look.move} color={glow} talking={call === 'speaking' && !muted} task={working || call === 'thinking' ? task || 'work' : ''} width={Math.round(room.w)} height={Math.round(showingResult ? Math.min(room.h * 0.16, 110, room.w / 2.6) : Math.min(room.h * 0.62, room.w / 1.25))} listening={call === 'listening' && !muted} follow={lookAtMe || recognising} gaze={recognising ? () => gazeNow.current : undefined} />
        </button>
      )}
      {pop && !staged && (
        <span key={pop.at} className="companion-kaomoji-pop" aria-hidden="true">
          {pop.k}
        </span>
      )}
      <p className="companion-line" aria-live="polite">{staged || (showingResult && view.caption === 'tap') ? '' : hello || line}</p>
      {showingResult && result && !more && !hub && <CompanionResultPanel result={result} agent={agent} onClose={() => { touch(); onResultClose(); }} onChat={() => { touch(); setMore(false); setHub(false); onChat(); }} />}
      {result && resultClosed && !staged && <CompanionResultReopen result={result} onOpen={() => { touch(); setMore(false); setHub(false); onResultOpen(); }} />}
      {lookAtMe && app?.watchFaces && (
        <p className="companion-eye-state">
          📷 {family.length === 0 ? t.eyeNoFamily : eyeState || t.eyeFollow}
        </p>
      )}
      {caption && call === 'off' && !asleep && !staged && !showingResult && <p className="companion-caption" tabIndex={0} inert={more || hub}>{caption}</p>}
      </div>

      {/* The controls: one column of round buttons on the right, where the thumb is (lower right
          when upright, middle right when sideways), so the face keeps the centre. */}
      {player && (
        <div className="companion-media" role="group" aria-label={t.compMusic}>
          <p className="companion-media-what">{music ? '🎵' : '⏸︎'} {playingWhat || (music ? t.compPlaying : t.compPaused)}</p>
          <div className="companion-media-keys">
            <button type="button" onClick={() => mediaKey('previous')} aria-label={t.mediaPrevious}>⏮︎</button>
            <button type="button" className="main" onClick={() => mediaKey('toggle')} aria-label={t.mediaPause}>{music ? '⏸︎' : '▶︎'}</button>
            <button type="button" onClick={() => mediaKey('next')} aria-label={t.mediaNext}>⏭︎</button>
          </div>
        </div>
      )}
      {/* Two groups: what is used now and then on top (laid out so no button is left alone on a row),
          and Chat, Talk and Shortcuts together underneath. With Play or Shortcuts open, the sheet takes
          their place: only a call's Mute and Hang up stay in reach. */}
      <nav className={`companion-rail grouped${more || hub ? ` sheet-open${call === 'off' ? ' no-call' : ''}` : ''}`} ref={rail} aria-label={t.compTitle} style={{ '--top-cols': railColumns(topCount) } as React.CSSProperties}>
        <div className={`companion-rail-top${topCount === 5 && !app?.watchFaces ? ' no-camera' : ''}`} inert={more || hub}>
        <span className="companion-rail-item companion-labeled">
          {leaving && <span className="companion-rail-hint">{t.simpleExitSure}</span>}
          <button type="button" className={`companion-round${leaving ? ' sure' : ''}`} onClick={() => { touch(); setMore(false); setHub(false); if (leaving) onExit(); else setLeaving(true); }} aria-label={leaving ? t.simpleExitSure : t.compLabels.home} title={t.compExit}>
            <Icon name="home" size={24} soft />
            <RailLabel text={leaving ? t.simpleExitSure : t.compLabels.home} />
          </button>
        </span>
        {app?.watchFaces && (
          <span className="companion-labeled"><button type="button" className={`companion-round${lookAtMe ? ' on' : ''}`} onClick={() => { touch(); toggleLook(); }} aria-pressed={lookAtMe} aria-label={t.compLabels.camera} title={lookAtMe ? t.compCamera : t.compCameraOff}>
            <Icon name={lookAtMe ? 'camera' : 'cameraOff'} size={24} />
            <RailLabel text={t.compLabels.camera} />
          </button></span>
        )}
        {onModes && (
          <span className="companion-labeled"><button type="button" className={`companion-round${modeIcon ? ' on' : ''}`} onClick={() => { touch(); setMore(false); onModes(); }} aria-label={t.compLabels.modes} title={t.modesTitle}>
            {modeLook ? <span style={{ color: modeLook.color, display: 'grid' }}><Icon name={modeLook.icon} size={24} soft /></span> : modeIcon ? <span className="companion-mode-icon" aria-hidden="true">{modeIcon}</span> : <Icon name="sparkles" size={24} soft />}
            <RailLabel text={t.compLabels.modes} />
          </button></span>
        )}
        <span className="companion-labeled"><button type="button" className={`companion-round${more ? ' on' : ''}`} onClick={() => { touch(); setHub(false); setMore(!more); }} aria-expanded={more} aria-label={more ? t.close : t.compPlayButton} title={t.compPlayButton}>
          <Icon name={more ? 'close' : 'playful'} size={24} soft />
          <RailLabel text={more ? t.close : t.compPlayButton} />
          </button></span>
        {onTasks && !childHere && (
          <span className="companion-labeled"><button type="button" className="companion-round" onClick={() => { touch(); setMore(false); setHub(false); onTasks(); }} aria-label={t.navPlans} title={t.navPlans}>
            <Icon name="plans" size={24} soft />
            <RailLabel text={t.navPlans} />
          </button></span>
        )}
        {onLibrary && !childHere && (
          <span className="companion-labeled"><button type="button" className="companion-round" onClick={() => { touch(); setMore(false); setHub(false); onLibrary(); }} aria-label={t.navLibrary} title={t.navLibrary}>
            <Icon name="library" size={24} soft />
            <RailLabel text={t.navLibrary} />
          </button></span>
        )}
        </div>
        <div className="companion-rail-main">
        {!childHere && <span className="companion-labeled"><button type="button" className="companion-round open-chat" onClick={() => { touch(); setMore(false); setHub(false); onChat(); }} aria-label={t.compLabels.chat} title={t.compChat}>
          <Icon name="messages" size={24} soft />
          <RailLabel text={t.compLabels.chat} />
          </button></span>}
        {call !== 'off' && (
          <span className="companion-labeled"><button type="button" className={`companion-round call-mic${muted ? ' muted' : ''}`} onClick={() => { touch(); onMute(); }} aria-pressed={muted} aria-label={t.compLabels.mic} title={muted ? t.compUnmute : t.compMute}>
            <Icon name={muted ? 'micOff' : 'mic'} size={24} />
            <RailLabel text={t.compLabels.mic} />
          </button></span>
        )}
        <span className="companion-labeled"><button
          type="button"
          className={`companion-round ${call === 'off' ? 'talk' : 'hangup'}`}
          onClick={() => {
            touch();
            if (call === 'off') talk();
            else onCall();
          }}
          aria-label={call === 'off' ? t.compLabels.talk : t.compLabels.hangUp}
          title={call === 'off' ? fill(t.compTap, { agent }) : t.compHangUp}
        >
          <Icon name={call === 'off' ? 'phone' : 'hangup'} size={26} />
          <RailLabel text={call === 'off' ? t.compLabels.talk : t.compLabels.hangUp} />
          </button></span>
        {/* The agent's own things (its work, automations, shortcuts, its switch): not with a child in front. */}
        {!childHere && (
          <span className="companion-labeled"><button type="button" className={`companion-round${hub ? ' on' : ''}`} onClick={() => { touch(); setMore(false); setHub(!hub); }} aria-expanded={hub} aria-label={hub ? t.close : t.compLabels.shortcuts} title={fill(t.compAgentButton, { agent })}>
            <Icon name={hub ? 'close' : 'apps'} size={24} soft />
            <RailLabel text={hub ? t.close : t.compLabels.shortcuts} />
          </button></span>
        )}
        </div>
      </nav>
      {incoming && (
        <CareCallScreen
          key={incoming.id}
          call={incoming}
          agent={agent}
          onTalk={(ask) => {
            setAsleep(false);
            talk(ask);
          }}
          onWritten={onChat}
          onDone={onIncomingDone}
        />
      )}
      {more && !incoming && (
        <PlayMenu
          onClose={() => setMore(false)}
          onPick={(say) => {
            touch();
            setMore(false);
            talk(say);
          }}
        />
      )}
      {hub && !incoming && !childHere && (
        <AgentMenu
          agent={agent}
          work={work}
          request={request}
          power={power}
          onPower={setPower}
          onClose={() => setHub(false)}
          onPick={(say) => {
            touch();
            setHub(false);
            talk(say);
          }}
        />
      )}

    </div>
  );
}

/** The word under a round button: nobody has to guess what an icon does. The button carries the same name. */
function RailLabel({ text }: { text: string }) {
  return (
    <span className="companion-label" aria-hidden="true">
      {text}
    </span>
  );
}

