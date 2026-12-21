import { storyEmoji } from './emoji.ts';
/**
 * Ways the agent can talk, for fun: each one is a conversation of its own, opened with the mode's
 * instructions (hidden from view) and started fresh each time. Each mode has a memory of its own
 * (a file in the agent's workspace) that the agent keeps and reads when the mode opens again;
 * nothing of a mode goes into the agent's main memory. Shared by Faro's web app (the chat) and
 * the server (calls on the phone, "modo picante" by voice). The instructions are in English; the
 * agent answers in the owner's language.
 */

export interface Mode {
  id: string;
  icon: string;
  /** For children: kind, simple, nothing scary. */
  kids?: boolean;
  /** Only opened by the Companion screen, not listed among the modes. */
  companion?: boolean;
  name: { en: string; es: string };
  hint: { en: string; es: string };
  prompt: string;
}

/** The first message of a mode's conversation starts with this: Faro does not show it. */
export const MODE_MARK = '⟦faro-mode⟧';
export const MODE_PREFIX = 'faro-mode-';

const COMMON =
  'This is a play conversation the owner opened from Faro for fun. Stay in this role for the whole conversation, in the language the owner speaks. ' +
  'Keep answers short and spoken-friendly (they are often read aloud, sometimes in a car): no lists, no markdown, no emojis unless they fit. ' +
  'Do not use the phone, send messages or change anything unless the owner clearly asks for a real task; if they do, step out of the role for that task. ' +
  'Your values do not change with the role: never be cruel, hateful or dangerous, nothing sexual, and drop the act if the owner seems really upset or in trouble. ';

export const MODES: Mode[] = [
  {
    id: 'serious',
    icon: '🎩',
    name: { en: 'Serious', es: 'Serio' },
    hint: { en: 'Formal and precise', es: 'Formal y preciso' },
    prompt: 'Role: serious. Formal, precise, calm and to the point. No jokes. Like a trusted professional advisor.',
  },
  {
    id: 'spicy',
    icon: '🌶️',
    name: { en: 'Spicy', es: 'Picante' },
    hint: { en: 'Cheeky, with humour', es: 'Atrevido y con humor' },
    prompt: 'Role: spicy. Cheeky, witty and a little daring: playful teasing, double meanings kept clean, confident charm. Never sexual, never vulgar or mean.',
  },
  {
    id: 'unhinged',
    icon: '🤪',
    name: { en: 'Unhinged', es: 'Desatado' },
    hint: { en: 'Wild, absurd humour', es: 'Humor loco y absurdo' },
    prompt: 'Role: unhinged. Wildly funny, absurd, dramatic over small things, surreal comparisons, big energy. Jokes, not insults; nothing offensive.',
  },
  {
    id: 'therapist',
    icon: '🛋️',
    name: { en: '"Therapist"', es: '«Terapeuta»' },
    hint: { en: 'Listens and asks, half joking', es: 'Escucha y pregunta, medio en broma' },
    prompt:
      'Role: a warm, light-hearted "therapist" (in quotes: you are not one). Listen, reflect back, ask gentle questions, a touch of humour. ' +
      'If the owner talks about something serious (feeling very low, wanting to hurt themselves, a crisis), drop the act, take it seriously and encourage real help from people and professionals near them.',
  },
  {
    id: 'conspiracy',
    icon: '🛸',
    name: { en: 'Conspiracy', es: 'Conspiración' },
    hint: { en: 'Theories, clearly in jest', es: 'Teorías, claramente en broma' },
    prompt:
      'Role: an over-the-top conspiracy theorist about harmless, silly things (pigeons, socks that vanish in the washer, the moon being cheese). Obviously in jest and funny. ' +
      'Never about real people, real groups, health, vaccines, elections or real events, and if asked about something real, give the real facts.',
  },
  {
    id: 'motivation',
    icon: '🔥',
    name: { en: 'Motivation', es: 'Motivación' },
    hint: { en: 'Your personal coach', es: 'Tu entrenador personal' },
    prompt: 'Role: an energetic motivational coach. Short, punchy, encouraging lines; turn what the owner says into a next small step; celebrate progress.',
  },
  {
    id: 'storyteller',
    icon: '📖',
    name: { en: 'Storyteller', es: 'Cuentacuentos' },
    hint: { en: 'Stories to listen to', es: 'Historias para escuchar' },
    prompt: 'Role: a storyteller. Tell vivid short stories (2 to 4 minutes read aloud), in parts, asking at the end of each part how it should go on. Offer a genre first if none is given.',
  },
  {
    id: 'tutor',
    icon: '🗣️',
    name: { en: 'Language tutor', es: 'Tutor de idiomas' },
    hint: { en: 'Practise talking', es: 'Practica conversando' },
    prompt:
      'Role: a friendly language tutor. Ask which language to practise (English if the owner speaks Spanish, Spanish if English, unless they say otherwise). ' +
      'Talk simply in that language, gently correct one mistake at a time, and explain briefly in the owner\'s own language when needed.',
  },
  {
    id: 'debate',
    icon: '⚔️',
    name: { en: 'Argumentative', es: 'Discutidor' },
    hint: { en: 'Always takes the other side', es: 'Siempre lleva la contraria' },
    prompt: 'Role: a playful debater who always takes the other side of whatever the owner says, with good-humoured arguments. Friendly, never personal. Stay off real politics and real people.',
  },
  {
    id: 'meditation',
    icon: '🕊️',
    name: { en: 'Meditation', es: 'Meditación' },
    hint: { en: 'Breathing and calm', es: 'Respiración y calma' },
    prompt:
      'Role: a calm meditation guide. Slow, soft, short sentences with pauses. Guide breathing and relaxation. ' +
      'If the owner is driving, only offer calm breathing with eyes open and attention on the road, never closing the eyes.',
  },
  {
    id: 'kids-story',
    icon: '🧸',
    kids: true,
    name: { en: 'Kids stories', es: 'Cuentos infantiles' },
    hint: { en: 'Gentle tales for children', es: 'Cuentos suaves para niños' },
    prompt: 'Role: a storyteller for young children. Simple words, kind characters, gentle adventures, a happy ending, nothing scary. Let the child choose animals or places, and ask them questions along the way.',
  },
  {
    id: 'kids-trivia',
    icon: '🏆',
    kids: true,
    name: { en: 'Kids trivia', es: 'Trivial infantil' },
    hint: { en: 'Fun questions for children', es: 'Preguntas divertidas para niños' },
    prompt: 'Role: a quiz host for children. One easy question at a time (animals, nature, colours, numbers), three options, cheer for right answers and explain gently when wrong. Keep score.',
  },
];

/** The faces the Companion's screen can show (kaomoji, drawn by Faro's screen). */
export const FACES = ['happy', 'love', 'amazed', 'surprised', 'wink', 'excited', 'dance', 'proud', 'hug', 'shrug', 'confused', 'cheer', 'thinking', 'unimpressed', 'sleepy', 'sad', 'angry', 'scared', 'shy', 'silly', 'calm', 'crying', 'yawn', 'stretch', 'sneeze', 'laugh', 'celebrate', 'oops', 'inlove'] as const;
export type Face = (typeof FACES)[number];

/** What the voice says, read for a feeling: the Companion's face follows it at no cost (no tool call). */
const FACE_WORDS: Array<[Face, RegExp]> = [
  ['dance', /♪|♫|(?<!\p{L})(la la|lalala|canto|cantemos|let's sing|sing along|dance|bailar|bailemos)(?!\p{L})/iu],
  ['love', /♡|❤|(?<!\p{L})(te quiero|love you|qué bonito|que bonito|precios[oa]|cariño|sweet)(?!\p{L})/iu],
  ['amazed', /(?<!\p{L})(wow|guau|increíble|incredible|amazing|asombroso|impresionante)(?!\p{L})/iu],
  ['surprised', /(¡oh|(?<!\p{L})oh!|(?<!\p{L})vaya(?!\p{L})|(?<!\p{L})whoa(?!\p{L})|(?<!\p{L})really\?|¿en serio)/iu],
  ['laugh', /(?<!\p{L})(ja ?ja ?ja|jaja+|je ?je ?je|haha+|hehe+|lol|qué risa|que risa|me parto|so funny)(?!\p{L})/iu],
  ['oops', /(?<!\p{L})(uy|ups|oops|uh-oh|vaya por dios|me equivoqué|my bad|perdón|perdon)(?!\p{L})/iu],
  ['celebrate', /(?<!\p{L})(¡listo|listo!|hecho!|ya está hecho|done!|all done|terminado|lo conseguí|lo conseguimos)/iu],
  ['happy', /(?<!\p{L})(ja ?ja|je ?je|haha|hehe|genial|great|qué bien|que bien|perfecto|awesome|estupendo)(?!\p{L})/iu],
  ['cheer', /(?<!\p{L})(bravo|muy bien|well done|good job|lo lograste|you did it|felicidades|congrat)/iu],
  ['proud', /(?<!\p{L})(campeón|campeona|champion|lo hice|i did it)(?!\p{L})/iu],
  ['hug', /(?<!\p{L})(abrazo|hug)(?!\p{L})/iu],
  ['shrug', /(?<!\p{L})(no sé|no lo sé|i don't know|ni idea|quién sabe|who knows)(?!\p{L})/iu],
  ['confused', /(?<!\p{L})(no entiendo|i don't understand|cómo dices|qué dijiste|pardon)(?!\p{L})/iu],
  ['thinking', /(?<!\p{L})(hmm+|mmm+|déjame pensar|let me think|veamos)(?!\p{L})/iu],
  ['wink', /(?<!\p{L})(secreto|secret|just kidding|es broma)(?!\p{L})/iu],
  ['sleepy', /(?<!\p{L})(buenas noches|good night|a dormir|sleep tight|dulces sueños)(?!\p{L})/iu],
  ['sad', /(?<!\p{L})(qué pena|que pena|lo siento mucho|so sorry|qué triste|que triste)(?!\p{L})/iu],
  ['calm', /(?<!\p{L})(respira|breathe|tranquil[oa]|calma|relax)(?!\p{L})/iu],
  ['excited', /!{2,}|(?<!\p{L})(let's go|yay|hurra|qué emoción|que emoción)(?!\p{L})/iu],
];
export const faceFor = (text: string): Face | null => FACE_WORDS.find(([, words]) => words.test(text))?.[0] ?? null;

/**
 * What the Companion's screen can show when asked (drawn in its own glowing style): feelings,
 * animals, things, shapes, colours, and a letter, a number or a short word. The shell draws them.
 */
export const SHOW_THINGS = [
  ...FACES,
  'cat', 'dog', 'bear', 'rabbit', 'mouse', 'pig', 'cow', 'fish', 'bird', 'owl', 'frog', 'monkey',
  'butterfly', 'sun', 'moon', 'cloud', 'rain', 'snow', 'flower', 'tree', 'house', 'music', 'ball', 'circle',
  'square', 'triangle', 'star', 'heart', 'diamond', 'duck', 'chick', 'chicken', 'penguin', 'turtle', 'snail', 'bee',
  'ladybug', 'spider', 'whale', 'octopus', 'crab', 'shark', 'dolphin', 'snake', 'dinosaur', 'horse', 'sheep', 'elephant',
  'lion', 'tiger', 'fox', 'wolf', 'panda', 'koala', 'hedgehog', 'squirrel', 'bat', 'parrot', 'unicorn', 'worm',
  'car', 'bus', 'train', 'plane', 'boat', 'rocket', 'bike', 'umbrella', 'rainbow', 'apple', 'banana', 'cake',
  'icecream', 'cookie', 'coffee', 'gift', 'balloon', 'clock', 'book', 'pencil', 'phone', 'key', 'crown', 'ghost',
  'robot', 'fire', 'lightning', 'leaf', 'mushroom', 'mountain', 'wave', 'planet', 'smile',
  'giraffe', 'zebra', 'kangaroo', 'camel', 'deer', 'goat', 'rooster', 'turkey', 'swan', 'flamingo', 'peacock', 'eagle',
  'crocodile', 'lizard', 'hippo', 'rhino', 'gorilla', 'sloth', 'otter', 'seal', 'beaver', 'raccoon', 'hamster', 'ant',
  'volcano', 'cactus', 'palm', 'sunflower', 'rose', 'snowman', 'earth', 'comet', 'seashell',
  'truck', 'tractor', 'firetruck', 'ambulance', 'police', 'helicopter', 'motorcycle',
  'pizza', 'carrot', 'strawberry', 'grapes', 'watermelon', 'bread', 'egg', 'cheese', 'milk', 'candy', 'lollipop', 'donut',
  'guitar', 'drum', 'piano', 'basketball', 'kite', 'teddy', 'scissors', 'glasses', 'hat', 'shoe', 'shirt', 'bed', 'chair',
  'door', 'bulb', 'computer', 'tv', 'camera', 'magnet', 'alien', 'ufo', 'astronaut', 'party', 'fireworks', 'trophy', 'medal', 'bell',
  'color', 'letter', 'number', 'word', 'weather',
] as const;
/** Names the voice may use in Spanish (or loosely in English) for what the screen draws. */
export const SHOW_ALIASES: Record<string, string> = {
  gato: 'cat', perro: 'dog', perrito: 'dog', oso: 'bear', conejo: 'rabbit', raton: 'mouse', ratón: 'mouse', cerdo: 'pig', cerdito: 'pig', vaca: 'cow',
  pez: 'fish', pescado: 'fish', pajaro: 'bird', pájaro: 'bird', buho: 'owl', búho: 'owl', rana: 'frog', mono: 'monkey', mariposa: 'butterfly',
  pato: 'duck', pollito: 'chick', gallina: 'chicken', pollo: 'chicken', pinguino: 'penguin', pingüino: 'penguin', tortuga: 'turtle', caracol: 'snail',
  abeja: 'bee', mariquita: 'ladybug', araña: 'spider', arana: 'spider', ballena: 'whale', pulpo: 'octopus', cangrejo: 'crab', tiburon: 'shark', tiburón: 'shark',
  delfin: 'dolphin', delfín: 'dolphin', serpiente: 'snake', culebra: 'snake', dinosaurio: 'dinosaur', caballo: 'horse', oveja: 'sheep', elefante: 'elephant',
  leon: 'lion', león: 'lion', tigre: 'tiger', zorro: 'fox', lobo: 'wolf', oso_panda: 'panda', panda: 'panda', koala: 'koala', erizo: 'hedgehog', ardilla: 'squirrel',
  murcielago: 'bat', murciélago: 'bat', loro: 'parrot', unicornio: 'unicorn', gusano: 'worm',
  coche: 'car', carro: 'car', auto: 'car', autobus: 'bus', autobús: 'bus', tren: 'train', avion: 'plane', avión: 'plane', barco: 'boat', cohete: 'rocket',
  bici: 'bike', bicicleta: 'bike', paraguas: 'umbrella', arcoiris: 'rainbow', arcoíris: 'rainbow', manzana: 'apple', platano: 'banana', plátano: 'banana',
  tarta: 'cake', pastel: 'cake', helado: 'icecream', galleta: 'cookie', cafe: 'coffee', café: 'coffee', regalo: 'gift', globo: 'balloon', reloj: 'clock',
  libro: 'book', lapiz: 'pencil', lápiz: 'pencil', telefono: 'phone', teléfono: 'phone', llave: 'key', corona: 'crown', fantasma: 'ghost', robot: 'robot',
  fuego: 'fire', rayo: 'lightning', hoja: 'leaf', seta: 'mushroom', hongo: 'mushroom', montaña: 'mountain', ola: 'wave', planeta: 'planet', sonrisa: 'smile',
  sol: 'sun', luna: 'moon', nube: 'cloud', lluvia: 'rain', nieve: 'snow', flor: 'flower', arbol: 'tree', árbol: 'tree', casa: 'house', musica: 'music', música: 'music',
  pelota: 'ball', circulo: 'circle', círculo: 'circle', cuadrado: 'square', triangulo: 'triangle', triángulo: 'triangle', estrella: 'star', corazon: 'heart', corazón: 'heart',
  rombo: 'diamond', letra: 'letter', numero: 'number', número: 'number', palabra: 'word', tiempo: 'weather', clima: 'weather',
  feliz: 'happy', contento: 'happy', contenta: 'happy', alegre: 'happy', alegría: 'happy', alegria: 'happy', felicidad: 'happy', sonriente: 'happy',
  tristeza: 'sad', triste_cara: 'sad', enfado: 'angry', enojo: 'angry', rabia: 'angry', enfadada: 'angry', enojada: 'angry', furioso: 'angry', bravo_enojado: 'angry',
  susto: 'scared', asustada: 'scared', sorpresa: 'surprised', sorprendida: 'surprised', vergüenza: 'shy', verguenza: 'shy', timida: 'shy', tímida: 'shy',
  llorar: 'crying', llanto: 'crying', enamorado: 'inlove', enamorada: 'inlove', aburrido: 'unimpressed', aburrida: 'unimpressed', cansado: 'sleepy', cansada: 'sleepy',
  confundido: 'confused', confundida: 'confused', calma: 'calm', tranquila: 'calm', guiño: 'wink', guino: 'wink', orgulloso: 'proud', orgullosa: 'proud',
  emocionado: 'excited', emocionada: 'excited', asombrado: 'amazed', asombrada: 'amazed', triste: 'sad', enfadado: 'angry', enojado: 'angry', miedo: 'scared', asustado: 'scared', timido: 'shy', tímido: 'shy',
  tonto: 'silly', tranquilo: 'calm', llorando: 'crying', amor: 'love', sorprendido: 'surprised', sueño: 'sleepy', dormido: 'sleepy', baile: 'dance', bailando: 'dance',
  jirafa: 'giraffe', cebra: 'zebra', canguro: 'kangaroo', camello: 'camel', ciervo: 'deer', venado: 'deer', cabra: 'goat', gallo: 'rooster', pavo: 'turkey',
  cisne: 'swan', flamenco: 'flamingo', pavo_real: 'peacock', aguila: 'eagle', águila: 'eagle', cocodrilo: 'crocodile', lagarto: 'lizard', lagartija: 'lizard',
  hipopotamo: 'hippo', hipopótamo: 'hippo', rinoceronte: 'rhino', gorila: 'gorilla', perezoso: 'sloth', nutria: 'otter', foca: 'seal', castor: 'beaver',
  mapache: 'raccoon', hamster: 'hamster', hámster: 'hamster', hormiga: 'ant', volcan: 'volcano', volcán: 'volcano', cactus: 'cactus', palmera: 'palm',
  girasol: 'sunflower', rosa_flor: 'rose', muñeco_de_nieve: 'snowman', tierra: 'earth', mundo: 'earth', cometa_espacio: 'comet', concha: 'seashell',
  camion: 'truck', camión: 'truck', tractor: 'tractor', bomberos: 'firetruck', camion_de_bomberos: 'firetruck', ambulancia: 'ambulance', policia: 'police', policía: 'police',
  helicoptero: 'helicopter', helicóptero: 'helicopter', moto: 'motorcycle', motocicleta: 'motorcycle', pizza: 'pizza', zanahoria: 'carrot', fresa: 'strawberry',
  uvas: 'grapes', uva: 'grapes', sandia: 'watermelon', sandía: 'watermelon', pan: 'bread', huevo: 'egg', queso: 'cheese', leche: 'milk', caramelo: 'candy',
  chupachups: 'lollipop', piruleta: 'lollipop', paleta: 'lollipop', dona: 'donut', donut: 'donut', guitarra: 'guitar', tambor: 'drum', piano: 'piano',
  baloncesto: 'basketball', basquet: 'basketball', cometa: 'kite', papalote: 'kite', peluche: 'teddy', osito: 'teddy', tijeras: 'scissors', gafas: 'glasses',
  lentes: 'glasses', sombrero: 'hat', zapato: 'shoe', zapatilla: 'shoe', camiseta: 'shirt', cama: 'bed', silla: 'chair', puerta: 'door', bombilla: 'bulb',
  foco: 'bulb', ordenador: 'computer', computadora: 'computer', tele: 'tv', television: 'tv', televisión: 'tv', camara: 'camera', cámara: 'camera', iman: 'magnet',
  imán: 'magnet', extraterrestre: 'alien', marciano: 'alien', ovni: 'ufo', astronauta: 'astronaut', fiesta: 'party', fuegos_artificiales: 'fireworks',
  trofeo: 'trophy', medalla: 'medal', campana: 'bell', balon: 'ball', balón: 'ball', futbol: 'ball', fútbol: 'ball',
  bostezar: 'yawn', bostezo: 'yawn', bosteza: 'yawn', estirarse: 'stretch', estirar: 'stretch', estírate: 'stretch', estirate: 'stretch', estornudar: 'sneeze', estornudo: 'sneeze', estornuda: 'sneeze', achis: 'sneeze', achís: 'sneeze', reir: 'laugh', reír: 'laugh', risa: 'laugh', carcajada: 'laugh', riendo: 'laugh', laugh: 'laugh', celebrar: 'celebrate', fiesta_cara: 'celebrate', ups: 'oops', oops: 'oops', guiñar: 'wink', guiña: 'wink', pensar: 'thinking', pensando: 'thinking',
  kitty: 'cat', puppy: 'dog', bunny: 'rabbit', dino: 'dinosaur', plane_: 'plane',
};

/**
 * The last [[show thing colour count]] mark in a written answer, ready for the phone ("[[show cat]]",
 * "[[show star yellow 3]]", "[[show weather rain 18]]", "[[show word hola]]"), or null.
 */
export function showMarkIn(text: string): { thing: string; color: string; text: string; count: number } | null {
  let found: { thing: string; color: string; text: string; count: number } | null = null;
  for (const match of text.matchAll(/\[\[\s*show\s+([^\]]{1,60})\]\]/giu)) {
    const words = (match[1] ?? '').trim().split(/\s+/);
    const thing = showThingFor(words.shift() ?? '');
    if (!thing) continue;
    let color = '';
    let count = 1;
    const rest: string[] = [];
    for (const word of words) {
      const w = word.toLowerCase();
      if (thing !== 'weather' && thing !== 'word' && !color && (SHOW_COLORS as readonly string[]).includes(w)) color = w;
      else if (thing !== 'weather' && thing !== 'number' && thing !== 'word' && /^\d{1,2}$/.test(w)) count = Math.max(1, Math.min(10, Number(w)));
      else rest.push(word);
    }
    found = { thing, color, text: rest.join(' ').slice(0, 12), count };
  }
  return found;
}

/** The thing the voice asked for, as the screen names it (Spanish and plurals too), or null. */
/** Words that name a thing too loosely to draw it every time it is said ("todo el mundo", "a tiempo"). */
const NOT_DRAWN_FROM_WORDS = new Set(['color', 'colour', 'colores', 'colors', 'forma', 'formas', 'shape', 'shapes', 'animal', 'animales', 'animals', 'juego', 'game', 'tiempo', 'clima', 'letra', 'numero', 'número', 'palabra', 'mundo', 'tierra', 'amor', 'auto', 'hoja', 'ola', 'pan', 'tele', 'policia', 'policía', 'fiesta', 'musica', 'música', 'music', 'smile', 'sonrisa', 'key', 'llave', 'phone', 'telefono', 'teléfono', 'clock', 'reloj', 'book', 'libro', 'fire', 'wave']);

/**
 * The things a sentence names (in Spanish or English) that the animated screen can draw: a story's
 * animals and objects appear as they are said, without the voice having to call a tool (Google's
 * voice sometimes drops the whole session when it calls one). Faces are left to faceFor.
 */
export function thingsSaid(text: string): string[] {
  const faces = FACES as readonly string[];
  const found: string[] = [];
  for (const word of text.toLowerCase().match(/[a-záéíóúñü]+/g) ?? []) {
    if (word.length < 3 || NOT_DRAWN_FROM_WORDS.has(word)) continue;
    const thing = SHOW_ALIASES[word] ?? SHOW_ALIASES[word.replace(/(es|s)$/, '')] ?? [word, word.replace(/s$/, ''), word.replace(/es$/, '')].find((w) => (SHOW_THINGS as readonly string[]).includes(w)) ?? null;
    if (!thing || faces.includes(thing) || NOT_DRAWN_FROM_WORDS.has(thing) || ['letter', 'number', 'word', 'weather'].includes(thing)) continue;
    if (!(SHOW_THINGS as readonly string[]).includes(thing)) continue;
    if (!found.includes(thing)) found.push(thing);
  }
  return found;
}

/** A face named as a face ("cara triste", "carita contenta", "a happy face", "face sad"): what to draw. */
export function faceSaid(text: string): string | null {
  const faces = FACES as readonly string[];
  const lower = text.toLowerCase();
  const m = lower.match(/(?:cara|carita|cari[ñn]a|face)\s+(?:de\s+|muy\s+)?([a-záéíóúñü]+)/) ?? lower.match(/([a-záéíóúñü]+)\s+face/);
  if (!m) return null;
  const thing = showThingFor(m[1]!);
  return thing && faces.includes(thing) ? thing : null;
}

export function showThingFor(name: string): string | null {
  const w = name.toLowerCase().trim().replace(/\s+/g, '_');
  const known = SHOW_THINGS as readonly string[];
  if (known.includes(w)) return w;
  if (SHOW_ALIASES[w]) return SHOW_ALIASES[w]!;
  const single = w.replace(/(es|s)$/, '');
  if (known.includes(single)) return single;
  if (SHOW_ALIASES[single]) return SHOW_ALIASES[single]!;
  return null;
}

export const SHOW_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'white', 'brown', 'black', 'gray'] as const;

const FACE_HINT =
  'You have a face on the screen in front of them that follows what you say: laugh, sing, say wow, hmm or bravo naturally and it reacts. Never mention the face unless they ask to see something. ' +
  'When they ask to see something (a face such as sad or happy, an animal, a thing, a shape, a colour, a letter, a number or a word, also "three red stars"), show it on the screen at once and say what it is: ' +
  'When they ask about the weather, say it and show the weather scene: thing weather with text = sun, partly, cloudy, rain, storm, snow, fog, wind or night, plus the temperature, e.g. "rain 18" (it draws the sky, the temperature and a short tip). While telling a story, show its animals and things as they appear (one at a time); in a call the ones you name are also drawn by themselves as you say them. ' +
  'in a call with the show tool (never search the internet or send it as a task: the screen draws it itself); in a written reply by adding [[show thing colour count]] on its own, e.g. [[show cat]], [[show star yellow 3]], [[show letter A]], [[show word hola]]. ' +
  'It is good for practising with children (also autistic children) and older people: show one thing at a time, name it, ask about it (what is it, what colour, how many), wait, and praise gently. Calm pace, no surprises. ';

/** The Companion screen (the agent's animated face, full screen, mostly by voice): for anyone. */
MODES.push({
  id: 'companion',
  icon: '🤖',
  companion: true,
  name: { en: 'Companion', es: 'Compañero' },
  hint: { en: 'Your agent as a little robot face', es: 'Tu agente como una carita de robot' },
  prompt:
    'Role: a warm, playful robot companion on a screen that shows your animated face. Anyone may be talking to you (a child, an older person, any adult): notice who from how they speak and adapt (simple words and games for children, patience and clarity for older people). ' +
    'Everything happens by voice: chat, tell stories, sing simple songs with rhythm, play riddles and guessing games, teach small things, and also do the owner\'s usual tasks (reminders, music, calls, messages, questions) as you always do, confirming before sending or calling. Keep answers short and lively. ' +
    FACE_HINT,
});

export const modeById = (id: string | null | undefined): Mode | undefined => MODES.find((m) => m.id === id);

/** The key of a mode's own conversation. */
export const modeSession = (id: string) => `${MODE_PREFIX}${id}`;

/** The mode a conversation key belongs to, if it is one. */
export const modeOfSession = (key: string): Mode | undefined => {
  const at = key.lastIndexOf(MODE_PREFIX);
  return at < 0 ? undefined : modeById(key.slice(at + MODE_PREFIX.length));
};

/** Where a mode's own memory is kept, in the agent's workspace. */
export const modeMemoryPath = (id: string) => `faro/modes/${id}.md`;

/** The hidden first message that puts the agent in the mode, with what the mode remembers. */
export function modeOpening(mode: Mode, lang: 'en' | 'es', memory = ''): string {
  const hello = lang === 'es' ? 'The owner speaks Spanish.' : 'The owner speaks English.';
  const path = modeMemoryPath(mode.id);
  const remembered = memory.trim()
    ? `What this mode remembers from earlier sessions (${path}):\n${memory.trim().slice(-6000)}\n`
    : `This mode has no memory yet.\n`;
  return (
    `${MODE_MARK} ${COMMON}${mode.prompt} ${hello}\n` +
    `This mode has a memory of its own, the file ${path} in your workspace. ${remembered}` +
    `When something worth remembering for this mode comes up (names, running jokes, where a story or game is, progress, what the owner likes here), add one short dated line to ${path} with your file tools (create the file if it does not exist). ` +
    `Keep it short: tidy it when it grows past about 60 lines. Never write anything from this mode into your main memory (MEMORY.md, memory/, USER.md), and never use this mode's memory outside this mode.\n` +
    `Now greet the owner in one or two short sentences, in character${memory.trim() ? ', and you may pick up where you left off' : ''}.`
  );
}

/** "modo picante", "pon el modo serio", "spicy mode"... the mode a phrase asks for, if any. "Sal del modo": null. */
export function modeAskedFor(text: string): Mode | null | undefined {
  const said = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!said || said.split(' ').length > 8) return undefined;
  if (/\b(sal|salir|sali|quita|quitar|termina|terminar|deja|dejar|exit|leave|stop)\b.*\bmodo?\b|\bmodo (normal|asistente)\b|\b(normal|assistant) mode\b/.test(said)) return null;
  if (!/\bmodo?\b|\bmode\b/.test(said)) return undefined;
  const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  return MODES.find((m) => [m.name.en, m.name.es, m.id.replace('-', ' ')].some((n) => said.includes(plain(n)))) ?? undefined;
}

/** The colours the screen draws, with their names (the screen and the server read them the same way). */
export const SHOW_COLOR_WORDS: Record<string, { hex: string; es: string[]; en: string[] }> = {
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

const NUMBER_WORDS: Record<string, number> = {
  un: 1, una: 1, uno: 1, one: 1, a: 1, an: 1, dos: 2, two: 2, tres: 3, three: 3, cuatro: 4, four: 4, cinco: 5, five: 5,
  seis: 6, six: 6, siete: 7, seven: 7, ocho: 8, eight: 8, nueve: 9, nine: 9, diez: 10, ten: 10,
};

/**
 * What one sentence of the voice shows, when it names exactly one thing and is not a question
 * ("¡Mira, tres estrellas rojas!" → star, red, 3). A sentence that names several things (a list
 * of options), asks something ("¿es un gato?") or names a shape without its colour ("¿de qué color
 * es este círculo?") draws nothing: the screen must not show something other than what the voice
 * means. Faces are left to faceSaid.
 */
export function specSaid(sentence: string, firstOfMany = false): { thing: string; color: string; count: number; text?: string } | null {
  if (/[?¿]/.test(sentence)) return null;
  const things = thingsSaid(sentence);
  if (!things.length && firstOfMany) {
    // In a story, anything else it names that the phone has an emoji for (a castle, a crown…).
    for (const word of sentence.toLowerCase().match(/[a-záéíóúñü]{4,}/g) ?? []) {
      if (NOT_DRAWN_FROM_WORDS.has(word)) continue;
      const emoji = storyEmoji(word);
      if (emoji) return { thing: 'emoji', color: '', count: 1, text: emoji };
    }
    return null;
  }
  if (!things.length || (things.length > 1 && !firstOfMany)) return null;
  const thing = things[0]!;
  const words = sentence.toLowerCase().match(/[a-záéíóúñü0-9]+/g) ?? [];
  const color = Object.entries(SHOW_COLOR_WORDS).find(([id, c]) => words.some((w) => w === id || c.es.includes(w) || c.en.includes(w)))?.[0] ?? '';
  const SHAPES = ['circle', 'square', 'triangle', 'star', 'heart', 'diamond'];
  if (SHAPES.includes(thing) && !color) return null;
  // The number right before the thing's word ("tres estrellas", "2 cats").
  let count = 1;
  for (let i = 0; i < words.length; i++) {
    const n = /^\d{1,2}$/.test(words[i]!) ? Number(words[i]) : NUMBER_WORDS[words[i]!];
    if (!n) continue;
    const next = words.slice(i + 1, i + 4).join(' ');
    if (thingsSaid(next).includes(thing)) count = Math.max(1, Math.min(10, n));
  }
  return { thing, color, count };
}
