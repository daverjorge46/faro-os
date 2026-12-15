/**
 * What the Companion can show when asked, in its own style: glowing characters on the soft sky,
 * a few frames shown in turn (a blink, a wag, a twinkle). Animals and things are small drawings
 * made of characters (several lines), shapes and colours are big glowing symbols, and a letter,
 * number or word is written large. Nothing here is a picture: it stays light and calm.
 */

export type Move = 'float' | 'bob' | 'sway' | 'bounce' | 'beat' | 'still' | 'lean';

export interface Shown {
  frames: string[];
  beat: number;
  move: Move;
  glow: string;
  /** The colour of the characters themselves (white when not set). */
  ink?: string;
  /** Several lines: drawn as they are, smaller to fit. */
  art?: boolean;
}

export interface ShowSpec {
  thing: string;
  color?: string;
  text?: string;
  count?: number;
}

export const COLORS: Record<string, { hex: string; es: string[]; en: string[] }> = {
  red: { hex: '#ff5c5c', es: ['rojo', 'roja', 'rojos', 'rojas'], en: ['red'] },
  orange: { hex: '#ff9f43', es: ['naranja', 'naranjas', 'anaranjado'], en: ['orange'] },
  yellow: { hex: '#ffe066', es: ['amarillo', 'amarilla', 'amarillos', 'amarillas'], en: ['yellow'] },
  green: { hex: '#5fe08a', es: ['verde', 'verdes'], en: ['green'] },
  blue: { hex: '#5aa9ff', es: ['azul', 'azules'], en: ['blue'] },
  purple: { hex: '#b48cff', es: ['morado', 'morada', 'violeta', 'lila'], en: ['purple', 'violet'] },
  pink: { hex: '#ff8fc8', es: ['rosa', 'rosado', 'rosada', 'rosas'], en: ['pink'] },
  white: { hex: '#f4f7ff', es: ['blanco', 'blanca', 'blancos', 'blancas'], en: ['white'] },
  brown: { hex: '#c98b5a', es: ['marrón', 'marron', 'café'], en: ['brown'] },
  black: { hex: '#2b2f3a', es: ['negro', 'negra', 'negros', 'negras'], en: ['black'] },
  gray: { hex: '#a7b0c0', es: ['gris', 'grises'], en: ['gray', 'grey'] },
};

/** Animals and things: [frames, beat, move, glow when no colour is asked for]. */
const THINGS: Record<string, Shown> = {
  cat: { frames: [' /\\_/\\\n( o.o )\n > ^ <', ' /\\_/\\\n( -.- )\n > ^ <', ' /\\_/\\\n( o.o )\n > ^ <', ' /\\_/\\\n( ^.^ )\n > ^ <'], beat: 0.7, move: 'float', glow: '#ffd36e', art: true },
  dog: { frames: ['▼・ᴥ・▼', '▼・ᴥ・▼ノ', '▼・ᴥ・▼', '▼–ᴥ–▼'], beat: 0.45, move: 'bounce', glow: '#ffb86b' },
  bear: { frames: ['ʕ•ᴥ•ʔ', 'ʕ•ᴥ•ʔ', 'ʕ–ᴥ–ʔ', 'ʕ•ᴥ•ʔノ'], beat: 0.6, move: 'float', glow: '#d9a066' },
  rabbit: { frames: [' (\\_/)\n( •.• )\n/ >♡', ' (\\_/)\n( -.- )\n/ >♡', ' (\\_/)\n( •.• )\n/ >♡'], beat: 0.6, move: 'bounce', glow: '#ffc6e0', art: true },
  mouse: { frames: ['(•ᴗ•)ᗢ', '(•ᴗ•) ᗢ', '(–ᴗ–)ᗢ'], beat: 0.4, move: 'bob', glow: '#c9d3e6' },
  pig: { frames: ['(・(oo)・)', '(・(oo)・)', '(–(oo)–)'], beat: 0.6, move: 'bounce', glow: '#ff9ec7' },
  cow: { frames: [' (__)\n (oo)\n  \\/', ' (__)\n (oo)\n  \\/ ~', ' (__)\n (--)\n  \\/'], beat: 0.7, move: 'float', glow: '#e8ecf5', art: true },
  fish: { frames: ['><(((º>', ' ><(((º>', '  ><(((º>', ' ><(((º>'], beat: 0.4, move: 'sway', glow: '#6fd6ff' },
  bird: { frames: ['ε(・θ・)з', '(・θ・)', 'ε(・θ・)з', '(–θ–)'], beat: 0.4, move: 'bounce', glow: '#7fe0a8' },
  owl: { frames: ['{ ⊙v⊙ }', '{ ⊙v⊙ }', '{ –v– }', '{ ⊙v⊙ }'], beat: 0.6, move: 'lean', glow: '#d9b27a' },
  frog: { frames: [' @..@\n(----)\n( >__< )', ' @..@\n(----)\n( >__< )', ' -..-\n(----)\n( >__< )'], beat: 0.6, move: 'bounce', glow: '#7fe07f', art: true },
  monkey: { frames: ['@(・ェ・)@', '@(・ェ・)@ノ', '@(–ェ–)@'], beat: 0.45, move: 'sway', glow: '#d9a066' },
  butterfly: { frames: ['ƸӜƷ', 'ƸӜƷ', '|Ӝ|', 'ƸӜƷ'], beat: 0.3, move: 'float', glow: '#c99bff' },
  sun: { frames: ['☀︎', '☼', '☀︎'], beat: 0.8, move: 'beat', glow: '#ffd36e' },
  moon: { frames: ['☾', '☽', '☾'], beat: 1.2, move: 'float', glow: '#e6e9ff' },
  cloud: { frames: ['☁︎', '☁︎ ', ' ☁︎'], beat: 1, move: 'sway', glow: '#e8ecf5' },
  rain: { frames: ['☁︎\n ⁂', '☁︎\n⁂ ', '☁︎\n ⁂'], beat: 0.4, move: 'still', glow: '#6fb8ff', art: true },
  snow: { frames: ['❄︎', '❅', '❆'], beat: 0.6, move: 'float', glow: '#dff4ff' },
  flower: { frames: ['✿', '❀', '✿'], beat: 0.8, move: 'sway', glow: '#ff9ec7' },
  tree: { frames: ['  ▲\n ▲▲▲\n▲▲▲▲▲\n  ▐', '  ▲\n ▲▲▲\n▲▲▲▲▲\n  ▐'], beat: 1, move: 'sway', glow: '#5fe08a', art: true },
  house: { frames: ['  /\\\n /  \\\n |▫▫|\n |▯ |'], beat: 1, move: 'float', glow: '#ffb86b', art: true },
  music: { frames: ['♪', '♫', '♪ ♫', '♬'], beat: 0.4, move: 'bob', glow: '#c99bff' },
  ball: { frames: ['●', '●', '◉'], beat: 0.35, move: 'bounce', glow: '#ff9f43' },
  circle: { frames: ['●', '◉'], beat: 0.8, move: 'beat', glow: '#5aa9ff' },
  square: { frames: ['■', '▣'], beat: 0.8, move: 'beat', glow: '#5fe08a' },
  triangle: { frames: ['▲', '△'], beat: 0.8, move: 'beat', glow: '#ffe066' },
  star: { frames: ['★', '☆', '★', '✦'], beat: 0.5, move: 'beat', glow: '#ffe066' },
  heart: { frames: ['♥', '♡'], beat: 0.5, move: 'beat', glow: '#ff5c5c' },
  diamond: { frames: ['◆', '◇'], beat: 0.8, move: 'beat', glow: '#b48cff' },
  color: { frames: ['●', '◉'], beat: 1, move: 'beat', glow: '#5aa9ff' },
};

export const SHOW_THINGS = Object.keys(THINGS);

/** Several of a thing ("three stars"), in rows of up to five. */
function times(frame: string, count: number): string {
  if (count <= 1 || frame.includes('\n')) return frame;
  const row = (n: number) => Array.from({ length: n }, () => frame).join(' ');
  return count <= 5 ? row(count) : `${row(5)}\n${row(count - 5)}`;
}

/**
 * What to draw for a request, or null when it is not something the Companion knows. Faces (happy,
 * sad…) are looked up by the caller in its own table, with `faces`.
 */
export function shownFor(spec: ShowSpec, faces: Record<string, Shown>): Shown | null {
  const color = spec.color && COLORS[spec.color] ? COLORS[spec.color]!.hex : undefined;
  const count = Math.max(1, Math.min(10, Math.round(spec.count ?? 1)));
  if (spec.thing === 'letter' || spec.thing === 'number' || spec.thing === 'word') {
    const text = (spec.text ?? '').trim().slice(0, 12);
    if (!text) return null;
    const one = spec.thing === 'letter' ? text.slice(0, 1).toUpperCase() : text;
    return { frames: [one, one], beat: 0.9, move: 'beat', glow: color ?? '#7fd3ff', ink: color };
  }
  const face = faces[spec.thing];
  if (face) return { ...face, glow: color ?? face.glow, ink: color };
  const thing = THINGS[spec.thing];
  if (!thing) return null;
  const frames = thing.frames.map((f) => times(f, count));
  return { ...thing, frames, art: thing.art || count > 5, glow: color ?? thing.glow, ink: color ?? (spec.thing === 'color' ? thing.glow : undefined) };
}

/** A [[show …]] mark written in an answer: "[[show star yellow 3]]", "[[show letter A]]". */
export const SHOW_MARK = /\[\[\s*show\s+([^\]]{1,60})\]\]/giu;

export function parseShow(inside: string): ShowSpec | null {
  const words = inside.trim().split(/\s+/);
  const thing = (words.shift() ?? '').toLowerCase();
  if (!thing) return null;
  const spec: ShowSpec = { thing };
  const rest: string[] = [];
  for (const word of words) {
    const w = word.toLowerCase();
    const color = Object.entries(COLORS).find(([id, c]) => id === w || c.es.includes(w) || c.en.includes(w))?.[0];
    if (color && !spec.color && thing !== 'word') spec.color = color;
    else if (/^\d{1,2}$/.test(w) && thing !== 'number' && thing !== 'word' && !spec.count) spec.count = Number(w);
    else rest.push(word);
  }
  if (thing === 'letter' || thing === 'number' || thing === 'word') spec.text = rest.join(' ');
  return spec;
}

/** The last [[show …]] in an answer, and the answer without any of them. */
export function showsIn(text: string): { spec: ShowSpec | null; text: string } {
  let spec: ShowSpec | null = null;
  for (const match of text.matchAll(SHOW_MARK)) spec = parseShow(match[1] ?? '') ?? spec;
  return { spec, text: text.replace(SHOW_MARK, '').replace(/[ \t]{2,}/g, ' ').trim() };
}
