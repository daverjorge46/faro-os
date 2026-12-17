/**
 * The animated screen's background when the owner asks for one ("ponte el fondo azul", "un fondo
 * de lluvia", "estrellas moradas y rosas"): colours, a scene (the weather, the sea, space…) or a
 * pattern, drawn softly behind the face so it always stays easy to read. "auto" goes back to the
 * sky of the hour. Kept on this phone.
 */

export interface Backdrop {
  /** One to three colours, darkened when drawn so the face and its words stay readable. */
  colors: string[];
  /** A moving scene or pattern drawn over the colours ('' for colour alone). */
  scene: string;
}

export const SCENES = [
  'rain', 'snow', 'storm', 'sun', 'clouds', 'fog', 'wind', 'stars', 'space', 'fireflies', 'aurora',
  'bubbles', 'hearts', 'confetti', 'leaves', 'waves', 'dots', 'stripes', 'sunset', 'ocean', 'forest',
] as const;

const SCENE_WORDS: Record<string, string> = {
  lluvia: 'rain', llueve: 'rain', lluvioso: 'rain', nieve: 'snow', nevando: 'snow', tormenta: 'storm', rayos: 'storm',
  sol: 'sun', soleado: 'sun', sunny: 'sun', nubes: 'clouds', nublado: 'clouds', cloudy: 'clouds', cloud: 'clouds', niebla: 'fog',
  viento: 'wind', estrellas: 'stars', star: 'stars', noche: 'stars', night: 'stars', espacio: 'space', galaxia: 'space', galaxy: 'space',
  luciernagas: 'fireflies', 'luciérnagas': 'fireflies', aurora: 'aurora', burbujas: 'bubbles', bubble: 'bubbles', corazones: 'hearts', heart: 'hearts',
  confeti: 'confetti', fiesta: 'confetti', party: 'confetti', hojas: 'leaves', otoño: 'leaves', autumn: 'leaves', olas: 'waves', mar: 'ocean', sea: 'ocean',
  oceano: 'ocean', 'océano': 'ocean', puntos: 'dots', rayas: 'stripes', atardecer: 'sunset', puesta: 'sunset', bosque: 'forest', selva: 'forest',
};

/** The colours a scene brings when none were asked for. */
const SCENE_COLORS: Record<string, string[]> = {
  rain: ['#3a4f6b', '#0b121c'], storm: ['#2c3346', '#07090f'], snow: ['#5b7397', '#101828'], sun: ['#e0902f', '#5a2a10'],
  clouds: ['#4d6582', '#111a26'], fog: ['#5a636e', '#14181d'], wind: ['#3f6c7a', '#0c1a20'], stars: ['#1c2a66', '#03050b'],
  space: ['#2b1b5a', '#020208'], fireflies: ['#173a2a', '#040c08'], aurora: ['#127a6a', '#120a30'], bubbles: ['#1d6a9a', '#061a2c'],
  hearts: ['#9a2f5e', '#24081a'], confetti: ['#5a2d8a', '#120720'], leaves: ['#8a4a1e', '#1e0f06'], waves: ['#1b5f8f', '#04121f'],
  dots: ['#3b3f8f', '#0a0b22'], stripes: ['#3a5a8a', '#0a1222'], sunset: ['#d8653a', '#4a1650'], ocean: ['#1e6fa8', '#03192b'],
  forest: ['#2f6b3a', '#06140a'],
};

const COLOR_WORDS: Record<string, string> = {
  red: '#e53935', rojo: '#e53935', roja: '#e53935', orange: '#fb8c00', naranja: '#fb8c00', yellow: '#fdd835', amarillo: '#fdd835', amarilla: '#fdd835',
  green: '#43a047', verde: '#43a047', blue: '#1e88e5', azul: '#1e88e5', navy: '#1a237e', marino: '#1a237e', sky: '#4fc3f7', celeste: '#4fc3f7',
  turquoise: '#26c6da', turquesa: '#26c6da', purple: '#8e24aa', morado: '#8e24aa', morada: '#8e24aa', violeta: '#7e57c2', violet: '#7e57c2',
  lila: '#b39ddb', lilac: '#b39ddb', pink: '#ec407a', rosa: '#ec407a', rosado: '#ec407a', magenta: '#d81b60', brown: '#795548', marron: '#795548',
  'marrón': '#795548', cafe: '#795548', 'café': '#795548', gray: '#78909c', grey: '#78909c', gris: '#78909c', white: '#eceff1', blanco: '#eceff1',
  blanca: '#eceff1', black: '#101114', negro: '#101114', negra: '#101114', gold: '#ffb300', dorado: '#ffb300', silver: '#b0bec5', plateado: '#b0bec5',
  teal: '#00897b', mint: '#66bb6a', menta: '#66bb6a', coral: '#ff7043', beige: '#d7ccc8', crema: '#d7ccc8', cream: '#d7ccc8',
};

/**
 * "blue", "rain", "stars purple pink", "#ff8800 #222266 waves", "fondo de lluvia": the background
 * it means, or null for "auto" (back to the sky of the hour) or nothing understood.
 */
export function parseBackdrop(spec: string): Backdrop | null | 'auto' {
  const words = spec.toLowerCase().normalize('NFC').split(/[\s,;/+]+/).filter(Boolean);
  if (words.some((w) => ['auto', 'normal', 'default', 'reset', 'original', 'hora', 'automatico', 'automático'].includes(w))) return 'auto';
  const colors: string[] = [];
  let scene = '';
  for (const word of words) {
    // Spanish plurals and feminine forms: "moradas", "rosas", "azules", "verdes".
    const w = COLOR_WORDS[word] || SCENE_WORDS[word] || (SCENES as readonly string[]).includes(word) ? word : [word.replace(/es$/, ''), word.replace(/s$/, ''), word.replace(/as$/, 'o'), word.replace(/a$/, 'o')].find((x) => COLOR_WORDS[x] || SCENE_WORDS[x]) ?? word;
    if (/^#[0-9a-f]{6}$/.test(w) || /^#[0-9a-f]{3}$/.test(w)) colors.push(w);
    else if (COLOR_WORDS[w]) colors.push(COLOR_WORDS[w]!);
    else if ((SCENES as readonly string[]).includes(w)) scene = w;
    else if (SCENE_WORDS[w]) scene = SCENE_WORDS[w]!;
  }
  if (!colors.length && !scene) return null;
  return { colors: (colors.length ? colors : SCENE_COLORS[scene] ?? ['#1e88e5']).slice(0, 3), scene };
}

const KEY = 'faro.companion.backdrop';

export function savedBackdrop(): Backdrop | null {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Backdrop | null;
    return b && Array.isArray(b.colors) && typeof b.scene === 'string' ? b : null;
  } catch {
    return null;
  }
}

export function saveBackdrop(b: Backdrop | null): void {
  try {
    if (b) localStorage.setItem(KEY, JSON.stringify(b));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}

/** The centre and the edge of the screen's glow for these colours: dark enough to read on. */
export function backdropSky(b: Backdrop): [string, string] {
  const [a, c = a] = b.colors;
  return [`color-mix(in srgb, ${a} 62%, #000)`, `color-mix(in srgb, ${b.colors[2] ?? c} 22%, #000)`];
}

/** A [[screen clear]] or [[screen background …]] mark in a written answer. */
export const SCREEN_MARK = /\[\[\s*screen\s+([^\]]{1,80})\]\]/giu;

/** What the screen marks of an answer ask, in order ("clear", or "background <spec>"). */
export function screenMarksIn(text: string): string[] {
  return [...text.matchAll(SCREEN_MARK)].map((m) => (m[1] ?? '').trim()).filter(Boolean);
}
