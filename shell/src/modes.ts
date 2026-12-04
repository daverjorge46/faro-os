/**
 * Ways the agent can talk, for fun: each one is a conversation of its own, opened with the mode's
 * instructions (hidden from view) and deleted when the owner leaves it, so none of it stays in
 * the agent's history. The instructions are in English; the agent answers in the owner's language.
 */

export interface Mode {
  id: string;
  icon: string;
  /** For children: kind, simple, nothing scary. */
  kids?: boolean;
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
  'Do not save anything from this conversation to memory or files, and do not use the phone, send messages or change anything unless the owner clearly asks for a real task; if they do, step out of the role for that task. ' +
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

export const modeById = (id: string | null | undefined): Mode | undefined => MODES.find((m) => m.id === id);

/** The key of a mode's own conversation. */
export const modeSession = (id: string) => `${MODE_PREFIX}${id}`;

/** The mode a conversation key belongs to, if it is one. */
export const modeOfSession = (key: string): Mode | undefined => {
  const at = key.lastIndexOf(MODE_PREFIX);
  return at < 0 ? undefined : modeById(key.slice(at + MODE_PREFIX.length));
};

/** The hidden first message that puts the agent in the mode. */
export function modeOpening(mode: Mode, lang: 'en' | 'es'): string {
  const hello = lang === 'es' ? 'The owner speaks Spanish.' : 'The owner speaks English.';
  return `${MODE_MARK} ${COMMON}${mode.prompt} ${hello} Now greet the owner in one or two short sentences, in character.`;
}
