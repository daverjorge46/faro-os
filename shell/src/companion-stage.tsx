import { KAOMOJI, pickKaomoji } from './kaomoji.ts';
import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { COLORS, SHAPES, THINGS, parseShow, resolveThing, type ShowSpec } from './companion-shows.ts';
import { WeatherScene, parseWeather, type WeatherKind } from './companion-scenes.tsx';

/**
 * The Companion's stage: what the agent shows (an animal, three red stars, the letter A) and the
 * cards it brings back from its work (the weather, the mail, a list, a note). The living face steps
 * into a corner meanwhile and keeps reacting. Everything moves with CSS only (light on the phone).
 */

/**
 * An emoji that moves by itself when Google's animated version exists (blinks, flaps, wags):
 * fetched by Faro's server once and kept there. The still emoji shows at once and gives way to
 * the animated one as soon as it has loaded, so nothing jumps or flashes.
 */
const animatedSeen = new Map<string, string | null>();
function animatedCode(e: string): string {
  return [...e].map((c) => c.codePointAt(0)!.toString(16)).join('_');
}
export function LiveEmoji({ e }: { e: string }) {
  const code = animatedCode(e);
  const [src, setSrc] = useState<string | null>(() => animatedSeen.get(code) ?? null);
  useEffect(() => {
    if (animatedSeen.has(code)) return;
    const url = `/faro/api/emoji/anim/${code}`;
    const img = new Image();
    img.onload = () => {
      animatedSeen.set(code, url);
      setSrc(url);
    };
    img.onerror = () => animatedSeen.set(code, null);
    img.src = url;
  }, [code]);
  return src ? <img className="stage-anim" src={src} alt={e} draggable={false} /> : <>{e}</>;
}

/** Something the agent shows, drawn big in the middle. */
export function ShowStage({ spec: asked }: { spec: ShowSpec }) {
  // Whatever name it came with (Spanish, plural, with an article), the same picture.
  const spec = { ...asked, thing: resolveThing(asked.thing) ?? asked.thing };
  const color = spec.color && COLORS[spec.color] ? COLORS[spec.color]!.hex : undefined;
  const count = Math.max(1, Math.min(10, Math.round(spec.count ?? 1)));
  if (spec.thing === 'letter' || spec.thing === 'number' || spec.thing === 'word') {
    const raw = (spec.text ?? '').trim().slice(0, 12);
    const text = spec.thing === 'letter' ? raw.slice(0, 1).toUpperCase() : raw;
    return (
      <div className="stage-text" style={{ '--ink': color ?? '#7fd3ff', fontSize: `min(${text.length > 4 ? 22 : text.length > 1 ? 34 : 56}vw, 40vh)` } as React.CSSProperties}>
        {[...text].map((ch, i) => (
          <span key={`${ch}-${i}`} style={{ animationDelay: `${i * 0.12}s` }}>
            {ch}
          </span>
        ))}
      </div>
    );
  }
  // A kaomoji: a face or little animal drawn with letters, big, glowing and alive.
  if (spec.thing === 'kaomoji' && spec.text) {
    return <KaomojiStage id={spec.text} color={color} />;
  }
  const shape = SHAPES[spec.thing];
  // Any emoji of the phone (a comb, another dog): drawn the same size and with the same life.
  const thing = spec.thing === 'emoji' && spec.text ? { e: spec.text, move: 'float' as const, glow: '#9fd8ff' } : THINGS[spec.thing];
  if (!shape && !thing) return null;
  const glow = color ?? thing?.glow ?? shape ?? '#7fd3ff';
  const big = count === 1 ? 'one' : count <= 3 ? 'few' : 'many';
  return (
    <div className={`stage-things ${big}`} style={{ '--glow': glow } as React.CSSProperties}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="stage-pop" style={{ animationDelay: `${i * 0.15}s` }}>
          <span className={`stage-thing move-${thing?.move ?? 'beat'}`} style={{ animationDelay: `${-i * 0.37}s` }}>
            {thing ? <LiveEmoji e={thing.e} /> : <Shape kind={spec.thing} color={color ?? shape!} />}
          </span>
        </span>
      ))}
    </div>
  );
}

function KaomojiStage({ id, color }: { id: string; color?: string }) {
  // Drawn once per showing (not on every render), the owner's favourites first.
  const [drawn] = useState(() => (KAOMOJI[id] ? pickKaomoji(id) : id));
  // As big as fits: measured once drawn (the letters of kaomoji differ much in width).
  const box = useRef<HTMLDivElement | null>(null);
  const ink = useRef<HTMLSpanElement | null>(null);
  const [size, setSize] = useState(0);
  useLayoutEffect(() => {
    const frame = box.current?.parentElement ?? box.current;
    if (!frame || !ink.current) return;
    const room = { w: Math.min(frame.clientWidth || window.innerWidth, window.innerWidth) * 0.9, h: window.innerHeight * 0.34 };
    const at = 100;
    // Layout size, not the drawn one (the pop-in animation scales it).
    const width = ink.current.offsetWidth;
    const height = ink.current.offsetHeight;
    if (width > 0 && height > 0) setSize(Math.max(24, Math.floor(at * Math.min(room.w / width, room.h / height))));
  }, [drawn]);
  return (
    <div ref={box} className="stage-kaomoji" style={{ '--ink': color ?? '#ffd27f', fontSize: `${size || 100}px`, visibility: size ? 'visible' : 'hidden' } as React.CSSProperties}>
      <span className="stage-pop">
        <span ref={ink} className="stage-thing move-float">{drawn}</span>
      </span>
    </div>
  );
}

function Shape({ kind, color }: { kind: string; color: string }) {
  const path: Record<string, React.ReactNode> = {
    circle: <circle cx="50" cy="50" r="40" />,
    color: <circle cx="50" cy="50" r="40" />,
    square: <rect x="12" y="12" width="76" height="76" rx="10" />,
    triangle: <path d="M50 10 L92 86 L8 86 Z" strokeLinejoin="round" />,
    star: <path d="M50 6 L62 38 L96 38 L68 58 L79 92 L50 72 L21 92 L32 58 L4 38 L38 38 Z" strokeLinejoin="round" />,
    heart: <path d="M50 88 C10 60 4 34 22 20 C36 9 48 18 50 28 C52 18 64 9 78 20 C96 34 90 60 50 88 Z" />,
    diamond: <path d="M50 6 L90 50 L50 94 L10 50 Z" strokeLinejoin="round" />,
  };
  return (
    <svg className="stage-shape" viewBox="0 0 100 100" style={{ color }} aria-hidden="true">
      <g fill="currentColor" stroke="currentColor" strokeWidth="4">
        {path[kind] ?? path.circle}
      </g>
    </svg>
  );
}

/** A card from the agent's work: what the voice tells, also to read on the screen. */
export interface Card {
  kind: 'weather' | 'mail' | 'chat' | 'list' | 'note' | 'video' | 'game';
  icon?: string;
  title?: string;
  text?: string;
  items?: Array<{ title: string; sub?: string }>;
  /** Weather: the sky (sun, rain…), the temperature, the place. */
  sky?: string;
  temp?: number;
  place?: string;
  /** Game: the cards to touch (an animal, a letter, "star red"…), and the right one if there is one. */
  options?: string[];
  answer?: string;
  /** Video: the YouTube video's id (it plays on the screen). */
  video?: string;
}

const SKY_ICON: Record<WeatherKind, string> = { sun: '☀️', partly: '🌤️', cloudy: '☁️', rain: '🌧️', storm: '⛈️', snow: '❄️', fog: '🌫️', wind: '💨', night: '🌙' };
const CARD_ICON: Record<Card['kind'], string> = { weather: '🌤️', mail: '✉️', chat: '💬', list: '📋', note: '📝', video: '📺', game: '🎲' };

/** A card's fields from untrusted JSON (a [[card …]] mark or the phone): only what is drawn, kept short. */
export function cleanCard(raw: unknown): Card | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const kind = (['weather', 'mail', 'chat', 'list', 'note', 'video', 'game'] as const).find((k) => k === r.kind) ?? 'note';
  const items = Array.isArray(r.items)
    ? r.items
        .slice(0, 6)
        .map((it) => (typeof it === 'string' ? { title: str(it, 120) } : it && typeof it === 'object' ? { title: str((it as Record<string, unknown>).title, 90), sub: str((it as Record<string, unknown>).sub, 120) || undefined } : null))
        .filter((it): it is { title: string; sub: string | undefined } => !!it && !!it.title)
    : [];
  const card: Card = { kind, icon: str(r.icon, 8) || undefined, title: str(r.title, 60) || undefined, text: str(r.text, 400) || undefined, items: items.length ? items : undefined };
  if (kind === 'weather') {
    card.sky = str(r.sky, 20) || undefined;
    card.temp = typeof r.temp === 'number' && Number.isFinite(r.temp) ? Math.round(r.temp) : undefined;
    card.place = str(r.place, 40) || undefined;
  }
  if (kind === 'game') {
    const options = Array.isArray(r.options) ? r.options.filter((o): o is string => typeof o === 'string').map((o) => o.trim().slice(0, 24)).filter(Boolean).slice(0, 6) : [];
    if (options.length < 2) return null;
    card.options = options;
    const answer = str(r.answer, 24);
    if (answer) card.answer = answer;
    return card;
  }
  if (kind === 'video') {
    const id = youtubeId(str(r.video, 300) || str(r.url, 300));
    if (!id) return null;
    card.video = id;
    return card;
  }
  if (!card.title && !card.text && !card.items && kind !== 'weather') return null;
  return card;
}

/** A YouTube video's id from its link (watch, youtu.be, shorts, embed) or the id itself; '' otherwise. */
export function youtubeId(link: string): string {
  const s = link.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/i.exec(s);
  return m?.[1] ?? '';
}

/** A [[card {…}]] mark in a written answer (its JSON), and the answer without it. */
export const CARD_MARK = /\[\[\s*card\s+(\{[\s\S]{0,3000}?\})\s*\]\]/giu;

export function cardsIn(text: string): { card: Card | null; text: string } {
  let card: Card | null = null;
  for (const match of text.matchAll(CARD_MARK)) {
    try {
      card = cleanCard(JSON.parse(match[1] ?? '')) ?? card;
    } catch {
      /* a mark that is not JSON: ignored */
    }
  }
  return { card, text: text.replace(CARD_MARK, '').trim() };
}

/** A video playing inside the Companion, in a soft glowing frame like a little old TV. */
function VideoCard({ card, onClose, closeLabel, hold }: { card: Card; onClose: () => void; closeLabel: string; hold: boolean }) {
  // A call on: the video waits (the microphone would hear it), and plays when the call ends.
  const frame = useRef<HTMLIFrameElement>(null);
  const held = useRef(hold);
  const origin = 'https://www.youtube-nocookie.com';
  // Fixed when it opens: changing it would reload the video.
  const src = useRef(`${origin}/embed/${card.video}?autoplay=${hold ? 0 : 1}&playsinline=1&rel=0&modestbranding=1&enablejsapi=1`).current;
  // What the player says about itself (YouTube's iframe messages): playing or not, where, any error.
  const state = useRef({ playing: !hold, at: 0 });
  const [blocked, setBlocked] = useState(false);
  const command = (func: string, args: unknown[] = []) => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), origin);
  useEffect(() => {
    if (hold === held.current) return;
    held.current = hold;
    command(hold ? 'pauseVideo' : 'playVideo');
  }, [hold]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow) return;
      let data: { event?: string; info?: unknown } = {};
      try {
        data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      const info = data.info as { playerState?: number; currentTime?: number } | number | undefined;
      if (data.event === 'onError') {
        // 101 / 150: its owner does not allow it outside YouTube; 100: gone.
        setBlocked(true);
        window.dispatchEvent(new CustomEvent('faro:video-blocked', { detail: { title: card.title ?? '', video: card.video ?? '' } }));
        return;
      }
      if (info && typeof info === 'object') {
        if (typeof info.playerState === 'number') state.current.playing = info.playerState === 1 || info.playerState === 3;
        if (typeof info.currentTime === 'number') state.current.at = info.currentTime;
      }
    };
    window.addEventListener('message', onMessage);
    // Faro's own player buttons (under the screen) drive this video while it is up.
    const onKey = (e: Event) => {
      const action = (e as CustomEvent).detail as string;
      if (action === 'toggle' || action === 'play' || action === 'pause') {
        const play = action === 'play' || (action === 'toggle' && !state.current.playing);
        command(play ? 'playVideo' : 'pauseVideo');
        state.current.playing = play;
      } else if (action === 'next' || action === 'previous') {
        command('seekTo', [Math.max(0, state.current.at + (action === 'next' ? 15 : -15)), true]);
      }
    };
    window.addEventListener('faro:tv', onKey);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('faro:tv', onKey);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Asks the player to report its state (YouTube's iframe API starts talking after "listening").
  const listen = () => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: card.video, channel: 'widget' }), origin);
  return (
    <section className="stage-tv" aria-label={card.title ?? 'YouTube'}>
      <div className="stage-tv-screen">
        <iframe ref={frame} src={src} onLoad={listen} title={card.title ?? 'YouTube'} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        <span className="stage-tv-glass" aria-hidden="true" />
      </div>
      <footer>
        {card.title && <strong>{card.title}</strong>}
        {blocked && card.video && (
          <a className="stage-tv-open" href={`https://www.youtube.com/watch?v=${card.video}`} target="_blank" rel="noreferrer">
            YouTube ↗
          </a>
        )}
        <button type="button" className="stage-card-close" onClick={onClose} aria-label={closeLabel}>
          ✕
        </button>
      </footer>
    </section>
  );
}

/** One card of a game, drawn as what it names: an animal, a coloured shape, a letter or a word. */
function GameTile({ option }: { option: string }) {
  const named = option.trim().toLowerCase();
  // A picture, with its name small under it (it helps to learn to read the word too).
  const label = option.trim().length <= 14 ? <span className="game-label">{option.trim()}</span> : null;
  // A colour alone ("rojo", "blue"): a ball of that colour.
  const colour = Object.values(COLORS).find((c) => c.es.includes(named) || c.en.includes(named));
  if (colour) return <><span className="game-pic"><Shape kind="circle" color={colour.hex} /></span>{label}</>;
  // The whole option first ("el león", "oso polar"), then its first word with a colour or a number;
  // anything else the phone has an emoji for ("peine", "castillo").
  const whole = resolveThing(option);
  const spec = whole ? { thing: whole } : (parseShow(option) ?? { thing: option });
  const color = spec.color && COLORS[spec.color] ? COLORS[spec.color]!.hex : undefined;
  if (spec.thing === 'emoji' && spec.text && option.trim().length > 2) return <><span className="game-pic">{spec.text}</span>{label}</>;
  const thing = THINGS[spec.thing];
  if (thing) return <><span className="game-pic">{thing.e}</span>{label}</>;
  if (SHAPES[spec.thing]) return <><span className="game-pic"><Shape kind={spec.thing} color={color ?? SHAPES[spec.thing]!} /></span>{label}</>;
  return <span className={`game-text${option.trim().length <= 2 ? ' big' : ''}`} style={color ? { color } : undefined}>{option.trim()}</span>;
}

/**
 * A touch game: big cards to tap (made for small fingers). The right one shines and stars fly;
 * a wrong one wiggles kindly. What was touched goes back to the agent, who carries the game on.
 */
function GameCard({ card, onClose, closeLabel, onPick }: { card: Card; onClose: () => void; closeLabel: string; onPick?: (option: string, right: boolean | null) => void }) {
  const [picked, setPicked] = useState<{ option: string; right: boolean | null } | null>(null);
  const norm = (v: string) => v.trim().toLowerCase();
  const pick = (option: string) => {
    if (picked?.right) return;
    const right = card.answer ? norm(option) === norm(card.answer) : null;
    navigator.vibrate?.(right === false ? [30, 60, 30] : 40);
    setPicked({ option, right });
    onPick?.(option, right);
  };
  const options = card.options ?? [];
  return (
    <section className={`stage-game n${options.length}`} aria-label={card.title ?? 'Game'}>
      <header>
        {card.title && <h2>{card.title}</h2>}
        <button type="button" className="stage-card-close" onClick={onClose} aria-label={closeLabel}>
          ✕
        </button>
      </header>
      <div className="stage-game-grid">
        {options.map((option, i) => {
          const state = picked?.option === option ? (picked.right === false ? ' wrong' : picked.right ? ' right' : ' chosen') : '';
          return (
            <button key={`${option}-${i}`} type="button" className={`stage-game-tile${state}`} style={{ animationDelay: `${i * 0.08}s` }} onClick={() => pick(option)} aria-label={option}>
              <GameTile option={option} />
              {state === ' right' && (
                <span className="stage-game-stars" aria-hidden="true">
                  ✦ ✦ ✦
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function CardView({ card, weatherLabel, onClose, closeLabel, callOn = false, onPick }: { card: Card; weatherLabel: (kind: WeatherKind) => string; onClose: () => void; closeLabel: string; callOn?: boolean; onPick?: (option: string, right: boolean | null) => void }) {
  if (card.kind === 'game') return <GameCard key={JSON.stringify(card.options) + (card.title ?? '')} card={card} onClose={onClose} closeLabel={closeLabel} onPick={onPick} />;
  if (card.kind === 'video' && card.video) return <VideoCard card={card} onClose={onClose} closeLabel={closeLabel} hold={callOn} />;
  const sky = card.kind === 'weather' ? parseWeather(`${card.sky ?? ''} ${card.temp ?? ''}`) : null;
  const kind = sky?.kind ?? (card.kind === 'weather' ? 'sun' : null);
  return (
    <section className={`stage-card card-${card.kind}`} aria-live="polite">
      <header>
        <span className="stage-card-icon" aria-hidden="true">
          {card.icon ?? (kind ? SKY_ICON[kind] : CARD_ICON[card.kind])}
        </span>
        <h2>{card.title ?? (card.kind === 'weather' ? card.place : '') ?? ''}</h2>
        <button type="button" className="stage-card-close" onClick={onClose} aria-label={closeLabel}>
          ✕
        </button>
      </header>
      {kind && (
        <div className="stage-card-weather">
          <WeatherScene kind={kind} temp={card.temp ?? sky?.temp ?? null} label={card.place && card.title ? card.place : weatherLabel(kind)} />
        </div>
      )}
      {card.text && <p className="stage-card-text">{card.text}</p>}
      {card.items && (
        <ul>
          {card.items.map((it, i) => (
            <li key={`${it.title}-${i}`} style={{ animationDelay: `${0.15 + i * 0.12}s` }}>
              {(card.kind === 'mail' || card.kind === 'chat') && (
                <span className="stage-card-dot" aria-hidden="true">
                  {(it.title.trim()[0] ?? '?').toUpperCase()}
                </span>
              )}
              <span className="stage-card-row">
                <strong>{it.title}</strong>
                {it.sub && <span>{it.sub}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
