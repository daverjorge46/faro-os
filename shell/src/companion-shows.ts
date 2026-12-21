/**
 * What the Companion can show when asked: animals and things as big, lively pictures (the phone's
 * own colour emoji) that fly, swim, hop or spin; shapes and colours drawn in glowing colour; and a
 * letter, number or word written large. Faces (happy, sad…) are the Companion's own living face.
 */

import { showThingFor } from './modes.ts';

export type Move = 'float' | 'bob' | 'sway' | 'bounce' | 'beat' | 'still' | 'lean' | 'fly' | 'swim' | 'spin' | 'hop';

/** An animal or thing: its picture, how it moves, the glow around it. */
export interface Thing {
  e: string;
  move: Move;
  glow: string;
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

const T = (e: string, move: Move, glow: string): Thing => ({ e, move, glow });

/** Animals and things the screen knows (names in English; the server maps Spanish names to them). */
export const THINGS: Record<string, Thing> = {
  // Animals.
  cat: T('🐱', 'float', '#ffd36e'), dog: T('🐶', 'hop', '#ffb86b'), bear: T('🐻', 'float', '#d9a066'), rabbit: T('🐰', 'hop', '#ffc6e0'),
  mouse: T('🐭', 'bob', '#c9d3e6'), pig: T('🐷', 'hop', '#ff9ec7'), cow: T('🐮', 'float', '#e8ecf5'), fish: T('🐠', 'swim', '#6fd6ff'),
  bird: T('🐦', 'fly', '#7fe0a8'), owl: T('🦉', 'lean', '#d9b27a'), frog: T('🐸', 'hop', '#7fe07f'), monkey: T('🐵', 'sway', '#d9a066'),
  butterfly: T('🦋', 'fly', '#c99bff'), duck: T('🦆', 'swim', '#ffe066'), chick: T('🐥', 'hop', '#ffe066'), chicken: T('🐔', 'bob', '#ff9f43'),
  penguin: T('🐧', 'sway', '#dff4ff'), turtle: T('🐢', 'swim', '#7fe07f'), snail: T('🐌', 'swim', '#d9b27a'), bee: T('🐝', 'fly', '#ffd36e'),
  ladybug: T('🐞', 'bob', '#ff5c5c'), spider: T('🕷️', 'bob', '#b48cff'), whale: T('🐳', 'swim', '#5aa9ff'), octopus: T('🐙', 'float', '#ff8fc8'),
  crab: T('🦀', 'sway', '#ff7b5c'), shark: T('🦈', 'swim', '#a7b0c0'), dolphin: T('🐬', 'swim', '#6fd6ff'), snake: T('🐍', 'sway', '#7fe07f'),
  dinosaur: T('🦖', 'hop', '#7fe07f'), horse: T('🐴', 'hop', '#c98b5a'), sheep: T('🐑', 'float', '#f4f7ff'), elephant: T('🐘', 'sway', '#c9d3e6'),
  lion: T('🦁', 'float', '#ffb347'), tiger: T('🐯', 'float', '#ff9f43'), fox: T('🦊', 'lean', '#ff9f43'), wolf: T('🐺', 'still', '#c9d3e6'),
  panda: T('🐼', 'float', '#f4f7ff'), koala: T('🐨', 'lean', '#c9d3e6'), hedgehog: T('🦔', 'bob', '#d9a066'), squirrel: T('🐿️', 'hop', '#c98b5a'),
  bat: T('🦇', 'fly', '#b48cff'), parrot: T('🦜', 'fly', '#5fe08a'), unicorn: T('🦄', 'float', '#ff8fc8'), worm: T('🐛', 'swim', '#ff9ec7'),
  giraffe: T('🦒', 'sway', '#ffd36e'), zebra: T('🦓', 'hop', '#f4f7ff'), kangaroo: T('🦘', 'hop', '#d9a066'), camel: T('🐫', 'sway', '#d9b27a'),
  deer: T('🦌', 'hop', '#c98b5a'), goat: T('🐐', 'hop', '#e8ecf5'), rooster: T('🐓', 'bob', '#ff7b5c'), turkey: T('🦃', 'bob', '#c98b5a'),
  swan: T('🦢', 'swim', '#f4f7ff'), flamingo: T('🦩', 'sway', '#ff8fc8'), peacock: T('🦚', 'sway', '#5fe08a'), eagle: T('🦅', 'fly', '#d9b27a'),
  crocodile: T('🐊', 'swim', '#7fe07f'), lizard: T('🦎', 'swim', '#7fe07f'), hippo: T('🦛', 'float', '#c9a6d9'), rhino: T('🦏', 'float', '#c9d3e6'),
  gorilla: T('🦍', 'beat', '#a7b0c0'), sloth: T('🦥', 'lean', '#d9b27a'), otter: T('🦦', 'swim', '#c98b5a'), seal: T('🦭', 'swim', '#a7b0c0'),
  beaver: T('🦫', 'bob', '#c98b5a'), raccoon: T('🦝', 'lean', '#c9d3e6'), hamster: T('🐹', 'bob', '#ffc68a'), ant: T('🐜', 'swim', '#ff7b5c'),
  // Nature and weather.
  sun: T('☀️', 'beat', '#ffd36e'), moon: T('🌙', 'float', '#e6e9ff'), cloud: T('☁️', 'sway', '#e8ecf5'), rain: T('🌧️', 'still', '#6fb8ff'),
  snow: T('❄️', 'spin', '#dff4ff'), flower: T('🌸', 'sway', '#ff9ec7'), tree: T('🌳', 'sway', '#5fe08a'), rainbow: T('🌈', 'float', '#ff8fc8'),
  fire: T('🔥', 'beat', '#ff9f43'), lightning: T('⚡', 'beat', '#ffe066'), leaf: T('🍃', 'fly', '#5fe08a'), mushroom: T('🍄', 'float', '#ff5c5c'),
  mountain: T('🏔️', 'still', '#c9d3e6'), wave: T('🌊', 'sway', '#5aa9ff'), planet: T('🪐', 'spin', '#ffb86b'), volcano: T('🌋', 'beat', '#ff7b5c'),
  cactus: T('🌵', 'sway', '#5fe08a'), palm: T('🌴', 'sway', '#5fe08a'), sunflower: T('🌻', 'sway', '#ffd36e'), rose: T('🌹', 'sway', '#ff5c5c'),
  snowman: T('⛄', 'float', '#dff4ff'), earth: T('🌍', 'spin', '#5aa9ff'), comet: T('☄️', 'fly', '#ffb86b'), seashell: T('🐚', 'float', '#ffc6e0'),
  // Things around us.
  house: T('🏠', 'float', '#ffb86b'), music: T('🎵', 'bob', '#c99bff'), ball: T('⚽', 'hop', '#e8ecf5'), car: T('🚗', 'swim', '#ff5c5c'),
  bus: T('🚌', 'swim', '#ffe066'), train: T('🚂', 'swim', '#5aa9ff'), plane: T('✈️', 'fly', '#e8ecf5'), boat: T('⛵', 'sway', '#5aa9ff'),
  rocket: T('🚀', 'fly', '#ff9f43'), bike: T('🚲', 'swim', '#5fe08a'), truck: T('🚚', 'swim', '#ff9f43'), tractor: T('🚜', 'swim', '#5fe08a'),
  firetruck: T('🚒', 'swim', '#ff5c5c'), ambulance: T('🚑', 'swim', '#f4f7ff'), police: T('🚓', 'swim', '#5aa9ff'), helicopter: T('🚁', 'fly', '#ffd36e'),
  motorcycle: T('🏍️', 'swim', '#ff5c5c'), umbrella: T('☂️', 'sway', '#b48cff'), apple: T('🍎', 'float', '#ff5c5c'), banana: T('🍌', 'sway', '#ffe066'),
  cake: T('🎂', 'float', '#ff8fc8'), icecream: T('🍦', 'float', '#ff9ec7'), cookie: T('🍪', 'spin', '#c98b5a'), coffee: T('☕', 'still', '#c98b5a'),
  pizza: T('🍕', 'spin', '#ffb347'), carrot: T('🥕', 'sway', '#ff9f43'), strawberry: T('🍓', 'float', '#ff5c5c'), grapes: T('🍇', 'float', '#b48cff'),
  watermelon: T('🍉', 'float', '#5fe08a'), bread: T('🍞', 'float', '#d9a066'), egg: T('🥚', 'bob', '#f4f7ff'), cheese: T('🧀', 'float', '#ffe066'),
  milk: T('🥛', 'still', '#f4f7ff'), candy: T('🍬', 'spin', '#ff8fc8'), lollipop: T('🍭', 'spin', '#ff8fc8'), donut: T('🍩', 'spin', '#ff9ec7'),
  gift: T('🎁', 'hop', '#ff5c5c'), balloon: T('🎈', 'float', '#ff5c5c'), clock: T('⏰', 'bob', '#e8ecf5'), book: T('📖', 'float', '#ffb86b'),
  pencil: T('✏️', 'sway', '#ffe066'), phone: T('📱', 'bob', '#7fe0a8'), key: T('🔑', 'sway', '#ffd36e'), crown: T('👑', 'beat', '#ffd36e'),
  ghost: T('👻', 'float', '#e6e9ff'), robot: T('🤖', 'bob', '#7fd3ff'), smile: T('😊', 'beat', '#ffd36e'), guitar: T('🎸', 'sway', '#ff9f43'),
  drum: T('🥁', 'beat', '#ff5c5c'), piano: T('🎹', 'bob', '#f4f7ff'), basketball: T('🏀', 'hop', '#ff9f43'), kite: T('🪁', 'fly', '#ff8fc8'),
  teddy: T('🧸', 'float', '#d9a066'), scissors: T('✂️', 'sway', '#c9d3e6'), glasses: T('👓', 'still', '#c9d3e6'), hat: T('🎩', 'bob', '#a7b0c0'),
  shoe: T('👟', 'hop', '#5aa9ff'), shirt: T('👕', 'sway', '#5aa9ff'), bed: T('🛏️', 'still', '#b48cff'), chair: T('🪑', 'still', '#c98b5a'),
  door: T('🚪', 'still', '#c98b5a'), bulb: T('💡', 'beat', '#ffe066'), computer: T('💻', 'still', '#c9d3e6'), tv: T('📺', 'still', '#c9d3e6'),
  camera: T('📷', 'bob', '#c9d3e6'), magnet: T('🧲', 'sway', '#ff5c5c'), alien: T('👽', 'float', '#7fe07f'), ufo: T('🛸', 'fly', '#7fd3ff'),
  astronaut: T('🧑‍🚀', 'float', '#e6e9ff'), party: T('🎉', 'beat', '#ffd36e'), fireworks: T('🎆', 'beat', '#c99bff'), trophy: T('🏆', 'beat', '#ffd36e'),
  medal: T('🥇', 'sway', '#ffd36e'), bell: T('🔔', 'sway', '#ffd36e'),
};

/** Shapes and colours: drawn in glowing colour (the colour asked for, or their own). */
export const SHAPES: Record<string, string> = {
  circle: '#5aa9ff', square: '#5fe08a', triangle: '#ffe066', star: '#ffe066', heart: '#ff5c5c', diamond: '#b48cff', color: '#5aa9ff',
};

export const SHOW_THINGS = [...Object.keys(THINGS), ...Object.keys(SHAPES)];

/** Whether the screen can show this (faces are the caller's: `faces` lists them). */
export function canShow(spec: ShowSpec, faces: Record<string, unknown>): boolean {
  if (spec.thing === 'weather' || faces[spec.thing]) return true;
  if (spec.thing === 'letter' || spec.thing === 'number' || spec.thing === 'word') return !!(spec.text ?? '').trim();
  return !!THINGS[spec.thing] || !!SHAPES[spec.thing];
}

/** A [[show …]] mark written in an answer: "[[show star yellow 3]]", "[[show letter A]]". */
export const SHOW_MARK = /\[\[\s*show\s+([^\]]{1,60})\]\]/giu;

/**
 * The thing a name means, in Spanish or English, singular or plural, with or without an article
 * ("el león", "lions", "jirafa"): the same words the server knows (core/src/modes.ts), so a game's
 * options, a [[show …]] and the voice's show tool all draw the same picture.
 */
export function resolveThing(name: string): string | null {
  const plain = name.toLowerCase().trim().replace(/^(el|la|los|las|un|una|unos|unas|the|a|an)\s+/u, '');
  if (THINGS[plain] || SHAPES[plain]) return plain;
  return showThingFor(plain);
}

export function parseShow(inside: string): ShowSpec | null {
  const words = inside.trim().split(/\s+/);
  const first = (words.shift() ?? '').toLowerCase();
  const thing = resolveThing(first) ?? first;
  if (!thing) return null;
  const spec: ShowSpec = { thing };
  const rest: string[] = [];
  for (const word of words) {
    const w = word.toLowerCase();
    const color = Object.entries(COLORS).find(([id, c]) => id === w || c.es.includes(w) || c.en.includes(w))?.[0];
    if (thing === 'weather') rest.push(word);
    else if (color && !spec.color && thing !== 'word') spec.color = color;
    else if (/^\d{1,2}$/.test(w) && thing !== 'number' && thing !== 'word' && !spec.count) spec.count = Number(w);
    else rest.push(word);
  }
  if (thing === 'letter' || thing === 'number' || thing === 'word' || thing === 'weather') spec.text = rest.join(' ');
  return spec;
}

/** The last [[show …]] in an answer, and the answer without any of them. */
export function showsIn(text: string): { spec: ShowSpec | null; text: string } {
  let spec: ShowSpec | null = null;
  for (const match of text.matchAll(SHOW_MARK)) spec = parseShow(match[1] ?? '') ?? spec;
  return { spec, text: text.replace(SHOW_MARK, '').replace(/[ \t]{2,}/g, ' ').trim() };
}
