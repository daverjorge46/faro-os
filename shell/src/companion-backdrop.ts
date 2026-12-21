/**
 * The animated screen's background when the owner asks for one ("ponte el fondo azul", "un fondo
 * de lluvia", "estrellas moradas y rosas"): colours, a scene (the weather, the sea, space…) or a
 * pattern, drawn softly behind the face so it always stays easy to read. "auto" goes back to the
 * sky of the hour. Kept on this phone.
 */

export interface Backdrop {
  /** One to three colours, darkened when drawn so the face and its words stay readable. */
  colors: string[];
  /** Up to three sceneries drawn over the colours, one over another, separated by spaces ('' for colour alone). */
  scene: string;
  /** Emojis floating softly over it all (up to four). */
  glyphs?: string[];
}

export const SCENES = [
  'rain', 'snow', 'storm', 'sun', 'clouds', 'fog', 'wind', 'stars', 'space', 'fireflies', 'aurora',
  'bubbles', 'hearts', 'confetti', 'leaves', 'waves', 'dots', 'stripes', 'sunset', 'ocean', 'forest',
  'city', 'moon', 'mountains', 'desert', 'beach', 'rainbow', 'fireworks', 'balloons', 'meteors', 'fish', 'lighthouse', 'flowers', 'birds', 'planets',
] as const;

const SCENE_WORDS: Record<string, string> = {
  lluvia: 'rain', llueve: 'rain', lluvioso: 'rain', nieve: 'snow', nevando: 'snow', tormenta: 'storm', rayos: 'storm',
  sol: 'sun', soleado: 'sun', sunny: 'sun', nubes: 'clouds', nublado: 'clouds', cloudy: 'clouds', cloud: 'clouds', niebla: 'fog',
  viento: 'wind', estrellas: 'stars', star: 'stars', noche: 'stars', night: 'stars', espacio: 'space', galaxia: 'space', galaxy: 'space',
  luciernagas: 'fireflies', 'luciérnagas': 'fireflies', aurora: 'aurora', burbujas: 'bubbles', bubble: 'bubbles', corazones: 'hearts', heart: 'hearts',
  confeti: 'confetti', fiesta: 'confetti', party: 'confetti', hojas: 'leaves', otoño: 'leaves', autumn: 'leaves', olas: 'waves', mar: 'ocean', sea: 'ocean',
  oceano: 'ocean', 'océano': 'ocean', puntos: 'dots', rayas: 'stripes', atardecer: 'sunset', puesta: 'sunset', bosque: 'forest', selva: 'forest',
  nocturna: 'stars', nocturno: 'stars', ciudad: 'city', edificios: 'city', edificio: 'city', rascacielos: 'city', skyline: 'city', buildings: 'city', building: 'city',
  luna: 'moon', 'montañas': 'mountains', 'montaña': 'mountains', mountain: 'mountains', sierra: 'mountains', desierto: 'desert', dunas: 'desert', cactus: 'desert',
  playa: 'beach', palmera: 'beach', palmeras: 'beach', arcoiris: 'rainbow', 'arcoíris': 'rainbow', fuegos: 'fireworks', artificiales: 'fireworks', firework: 'fireworks',
  globos: 'balloons', balloon: 'balloons', shooting: 'meteors', fugaces: 'meteors', meteoros: 'meteors', meteor: 'meteors', cometa: 'meteors', cometas: 'meteors',
  peces: 'fish', pez: 'fish', acuario: 'fish', aquarium: 'fish', underwater: 'fish', faro: 'lighthouse', flores: 'flowers', flower: 'flowers', 'jardín': 'flowers', jardin: 'flowers', garden: 'flowers',
  'pájaros': 'birds', pajaros: 'birds', aves: 'birds', bird: 'birds', planetas: 'planets', planet: 'planets', planeta: 'planets',
};

/** The colours a scene brings when none were asked for. */
const SCENE_COLORS: Record<string, string[]> = {
  rain: ['#3a4f6b', '#0b121c'], storm: ['#2c3346', '#07090f'], snow: ['#5b7397', '#101828'], sun: ['#e0902f', '#5a2a10'],
  clouds: ['#4d6582', '#111a26'], fog: ['#5a636e', '#14181d'], wind: ['#3f6c7a', '#0c1a20'], stars: ['#1c2a66', '#03050b'],
  space: ['#2b1b5a', '#020208'], fireflies: ['#173a2a', '#040c08'], aurora: ['#127a6a', '#120a30'], bubbles: ['#1d6a9a', '#061a2c'],
  hearts: ['#9a2f5e', '#24081a'], confetti: ['#5a2d8a', '#120720'], leaves: ['#8a4a1e', '#1e0f06'], waves: ['#1b5f8f', '#04121f'],
  dots: ['#3b3f8f', '#0a0b22'], stripes: ['#3a5a8a', '#0a1222'], sunset: ['#d8653a', '#4a1650'], ocean: ['#1e6fa8', '#03192b'],
  forest: ['#2f6b3a', '#06140a'],
  city: ['#3a2a6e', '#06081a'], moon: ['#22346e', '#04060f'], mountains: ['#3d5f9a', '#0a1022'], desert: ['#d8803a', '#3a1640'], beach: ['#2a9ac8', '#0a2a4a'],
  rainbow: ['#4a8fd0', '#12284a'], fireworks: ['#1a1f52', '#03040c'], balloons: ['#3f8fd8', '#10264a'], meteors: ['#1c2a66', '#03050b'], fish: ['#1479a8', '#031c30'],
  lighthouse: ['#27407a', '#050a18'], flowers: ['#4aa0c8', '#10283a'], birds: ['#e08a4a', '#3a1a4a'], planets: ['#2b1b5a', '#020208'],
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
  const scenes: string[] = [];
  const glyphs: string[] = [];
  const add = (scene: string) => {
    if (!scenes.includes(scene) && scenes.length < 3) scenes.push(scene);
  };
  for (const word of words) {
    // An emoji (or a few together): it floats over the background.
    if (/\p{Extended_Pictographic}/u.test(word)) {
      for (const g of word.match(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu) ?? []) if (glyphs.length < 4 && !glyphs.includes(g)) glyphs.push(g);
      continue;
    }
    // Spanish plurals and feminine forms: "moradas", "rosas", "azules", "verdes".
    const w = COLOR_WORDS[word] || SCENE_WORDS[word] || (SCENES as readonly string[]).includes(word) ? word : [word.replace(/es$/, ''), word.replace(/s$/, ''), word.replace(/as$/, 'o'), word.replace(/a$/, 'o')].find((x) => COLOR_WORDS[x] || SCENE_WORDS[x]) ?? word;
    if (/^#[0-9a-f]{6}$/.test(w) || /^#[0-9a-f]{3}$/.test(w)) colors.push(w);
    else if (COLOR_WORDS[w]) colors.push(COLOR_WORDS[w]!);
    else if ((SCENES as readonly string[]).includes(w)) add(w);
    else if (SCENE_WORDS[w]) add(SCENE_WORDS[w]!);
  }
  if (!colors.length && !scenes.length && !glyphs.length) return null;
  // With no colour asked for, the colours of the scenery that sets the place (the ground) or else the first.
  const lead = scenes.find((sc) => ['city', 'mountains', 'desert', 'beach', 'lighthouse', 'flowers', 'forest', 'ocean', 'fish'].includes(sc)) ?? scenes[0] ?? '';
  const backdrop: Backdrop = { colors: (colors.length ? colors : SCENE_COLORS[lead] ?? ['#1e2a66', '#05060f']).slice(0, 3), scene: scenes.join(' ') };
  if (glyphs.length) backdrop.glyphs = glyphs;
  return backdrop;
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
  // Its own colours, bright in the middle and only a little deeper at the edges (they were mostly
  // black: the scenes looked like night at any hour).
  return [`color-mix(in srgb, ${a} 92%, #000)`, `color-mix(in srgb, ${b.colors[2] ?? c} 55%, #000)`];
}

/** A [[screen clear]] or [[screen background …]] mark in a written answer. */
export const SCREEN_MARK = /\[\[\s*screen\s+([^\]]{1,80})\]\]/giu;

/** What the screen marks of an answer ask, in order ("clear", or "background <spec>"). */
export function screenMarksIn(text: string): string[] {
  return [...text.matchAll(SCREEN_MARK)].map((m) => (m[1] ?? '').trim()).filter(Boolean);
}

/**
 * The owner plainly asks for a background in what they type ("pon de fondo una ciudad de noche",
 * "change the background to a beach"): what to draw, so the screen changes at once whatever the
 * agent then answers. Null when it is not such a request (or is about music or apps in the background).
 */
export function backdropAskedIn(text: string): Backdrop | 'auto' | null {
  const said = text.toLowerCase().normalize('NFC');
  if (said.length > 220 || !/(^|[^\p{L}])(fondo|background|wallpaper)([^\p{L}]|$)/u.test(said)) return null;
  if (/m[uú]sica|music|ruido|noise|segundo plano|app/u.test(said)) return null;
  if (!/(^|[^\p{L}])(pon|ponme|pone|poner|cambia|cambiar|c[aá]mbiame|quiero|quisiera|puedes|podr[ií]as|haz|hazme|dibuja|dib[uú]jame|usa|vuelve|quita|change|set|put|make|draw|use|give|can you|could you|i want|show)([^\p{L}]|$)/u.test(said)) return null;
  const words = said.replace(/(^|[^\p{L}])(fondo|background|wallpaper|pantalla|animada|screen)(?=[^\p{L}]|$)/gu, ' ');
  return parseBackdrop(words.replace(/[^\p{L}\p{N}\p{Extended_Pictographic}\u200D\uFE0F#\s]/gu, ' '));
}

/**
 * The tone of the hour laid over a chosen background: the same drawing, only its colours change
 * slowly through the day (cool and dark at night, warm at dawn, clear by day, rosy at dusk).
 * A colour to mix in, how much, and how bright the drawing looks.
 */
export function hourTone(date: Date): { tint: string; amount: number; light: number } {
  const h = date.getHours() + date.getMinutes() / 60;
  // Key moments of the day, blended smoothly between them.
  const keys: Array<[number, [number, number, number], number, number]> = [
    [0, [40, 56, 130], 0.26, 0.9],
    [5, [50, 60, 130], 0.24, 0.92],
    [6.5, [255, 150, 100], 0.24, 0.98],
    [9, [140, 200, 255], 0.12, 1.06],
    [15, [130, 195, 255], 0.1, 1.06],
    [18, [255, 130, 110], 0.24, 1],
    [19.5, [170, 90, 180], 0.24, 0.95],
    [21, [44, 56, 130], 0.26, 0.92],
    [24, [40, 56, 130], 0.26, 0.9],
  ];
  let i = 0;
  while (i < keys.length - 2 && h >= keys[i + 1]![0]) i++;
  const [h0, c0, a0, l0] = keys[i]!;
  const [h1, c1, a1, l1] = keys[i + 1]!;
  const k = Math.min(1, Math.max(0, (h - h0) / (h1 - h0)));
  const ease = k * k * (3 - 2 * k);
  const mix = (a: number, b: number) => a + (b - a) * ease;
  const rgb = c0.map((v, j) => Math.round(mix(v, c1[j]!)));
  return { tint: `rgb(${rgb.join(',')})`, amount: mix(a0, a1), light: mix(l0, l1) };
}

/** The sky of a chosen background at this time of day: its own colours, toned by the hour. */
export function backdropSkyAt(b: Backdrop, date: Date): [string, string] {
  const [a, c] = backdropSky(b);
  const { tint, amount } = hourTone(date);
  const pct = Math.round(amount * 100);
  return [`color-mix(in srgb, ${a} ${100 - pct}%, ${tint})`, `color-mix(in srgb, ${c} ${100 - Math.round(pct / 2)}%, ${tint})`];
}
