/**
 * Cards for the Companion screen: what the agent brings back from its work (the weather, the mail,
 * a list, a note), to read on the screen while the voice tells it. The agent can write one itself
 * as a [[card {…}]] mark; otherwise one is made from the answer and what was asked.
 */

export interface Card {
  kind: 'weather' | 'mail' | 'chat' | 'list' | 'note' | 'video' | 'game';
  icon?: string;
  title?: string;
  text?: string;
  items?: Array<{ title: string; sub?: string }>;
  sky?: string;
  temp?: number;
  place?: string;
  /** Game: the cards to touch (an animal, a letter, "star red"…), and the right one if there is one. */
  options?: string[];
  answer?: string;
  /** Video: the YouTube video's id (it plays on the screen). */
  video?: string;
}

const CARD_MARK = /\[\[\s*card\s+(\{[\s\S]{0,3000}?\})\s*\]\]/giu;
const SHOW_MARK = /\[\[\s*show\s+[^\]]{1,60}\]\]/giu;
const SCREEN_MARK = /\[\[\s*screen\s+([^\]]{1,80})\]\]/giu;

/** What the [[screen clear]] / [[screen background …]] marks of an answer ask, cleaned and in order. */
export function screenMarksIn(text: string): string[] {
  return [...text.matchAll(SCREEN_MARK)]
    .map((m) => (m[1] ?? '').replace(/[^\p{L}\p{N}\p{Extended_Pictographic}\u200D\uFE0F#\s,]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter((what) => /^(clear|background)\b/i.test(what));
}

/** An answer without its screen marks ([[card …]], [[show …]], [[screen …]]): for the voice and for reading. */
export const withoutScreenMarks = (text: string): string => text.replace(CARD_MARK, ' ').replace(SHOW_MARK, ' ').replace(SCREEN_MARK, ' ').replace(/[ \t]{2,}/g, ' ').trim();

/** A card's fields from untrusted JSON: only what the screen draws, kept short. */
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
  const card: Card = { kind };
  const icon = str(r.icon, 8);
  const title = str(r.title, 60);
  const text = str(r.text, 400);
  if (icon) card.icon = icon;
  if (title) card.title = title;
  if (text) card.text = text;
  if (items.length) card.items = items.map((it) => (it.sub ? { title: it.title, sub: it.sub } : { title: it.title }));
  if (kind === 'weather') {
    const sky = str(r.sky, 20);
    const place = str(r.place, 40);
    if (sky) card.sky = sky;
    if (place) card.place = place;
    if (typeof r.temp === 'number' && Number.isFinite(r.temp)) card.temp = Math.round(r.temp);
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
    const id = youtubeId(str(r.url, 300) || str(r.video, 300));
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

/** The last [[card {…}]] the agent wrote in an answer, or null. */
export function cardMarkIn(text: string): Card | null {
  let card: Card | null = null;
  for (const match of text.matchAll(CARD_MARK)) {
    try {
      card = cleanCard(JSON.parse(match[1] ?? '')) ?? card;
    } catch {
      /* not JSON: no card */
    }
  }
  return card;
}

const SKY_WORDS: Array<[string, RegExp]> = [
  ['storm', /tormenta|thunder|storm|truenos/i],
  ['snow', /nieve|nevad|snow/i],
  ['rain', /lluvi|llover|llueve|chubasc|rain|shower|drizzle|llovizna/i],
  ['fog', /niebla|neblina|fog|mist/i],
  ['partly', /parcialmente|intervalos|algunas nubes|partly|some clouds/i],
  ['cloudy', /nublad|nubes|cloud|overcast/i],
  ['sun', /soleado|despejad|sol\b|sunny|clear/i],
  ['wind', /viento|ventos|wind/i],
];

const first = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** Sentences of an answer, as short rows (at most five). */
function rows(text: string): string[] {
  return text
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((s) => s.replace(/^[-•*\d.)\s]+/, '').trim())
    .filter((s) => s.length > 3)
    .slice(0, 5)
    .map((s) => (s.length > 120 ? `${s.slice(0, 117)}…` : s));
}

/**
 * A card made from an answer and what was asked (kind: mail, weather, calendar… as taskKind says),
 * when the agent wrote none. Null for short or empty answers (the voice is enough then).
 */
export function guessCard(request: string, kind: string, answer: string): Card | null {
  const text = withoutScreenMarks(answer).replace(/\s+/g, ' ').trim();
  if (text.length < 40) return null;
  const title = first(request.replace(/\s+/g, ' ').trim()).slice(0, 60);
  // A video found for the screen: it plays there.
  const video = /v[ií]deo|youtube|ver |watch|play|pon(me)? /i.test(request) ? youtubeId(/https?:\/\/\S*youtu\S+/i.exec(answer)?.[0] ?? '') : '';
  if (video) return { kind: 'video', title, video };
  if (kind === 'weather') {
    const temp = /(-?\d{1,3})\s*(?:°|grados|degrees)/i.exec(text);
    const sky = SKY_WORDS.find(([, words]) => words.test(text))?.[0];
    const place = /\b(?:en|in)\s+([A-ZÁÉÍÓÚÑ][\wáéíóúñ.-]*(?:[ ,]+[A-ZÁÉÍÓÚÑ][\wáéíóúñ.-]*){0,3})/u.exec(request)?.[1];
    const card: Card = { kind: 'weather', title: place ?? title, text: text.length > 260 ? `${text.slice(0, 257)}…` : text };
    if (sky) card.sky = sky;
    if (temp) card.temp = Number(temp[1]);
    if (place) card.place = place;
    return card;
  }
  const list = rows(text);
  if (kind === 'mail') return { kind: 'mail', title, items: list.map((r) => ({ title: r })) };
  if (kind === 'message') return { kind: 'chat', icon: '💬', title, items: list.map((r) => ({ title: r })) };
  const icon: Record<string, string> = { calendar: '📅', web: '🔎', message: '💬', file: '📄', music: '🎵', home: '🏠', phone: '📱' };
  if (list.length >= 3) return { kind: 'list', icon: icon[kind] ?? '📋', title, items: list.map((r) => ({ title: r })) };
  return { kind: 'note', icon: icon[kind] ?? '💬', title, text: text.length > 400 ? `${text.slice(0, 397)}…` : text };
}

/** How the agent writes a card (for its notes and for requests from a call). */
export const CARD_HINT =
  'The owner may be looking at the Companion screen. For a touch game (often for a child: which one is the cat, find the letter A, how many stars, what colour), show cards to touch with [[card {"kind":"game","title":"¿Dónde está el gato?","options":["cat","dog","lion"],"answer":"cat"}]]: options are animals or things by English name, a shape with a colour like "star red", a letter, a number or a short word; 2 to 6 of them. What is touched comes back to you; praise or encourage, then the next round. ' +
  'To clear that screen (they ask to close the video or what is shown, limpia la pantalla), add [[screen clear]]. To change its background (they ask for a background, a landscape, a city behind you, "pon de fondo…"; it is drawn behind your face and stays until changed), add [[screen background …]] with up to three colours in English, up to THREE sceneries drawn one over another, and up to four emojis that float over it. Sceneries: city (a skyline at night with lit windows), moon, mountains, desert, beach, lighthouse, flowers, forest, ocean, waves, sunset, sun, stars, space, planets, meteors (shooting stars), aurora, rainbow, fireworks, clouds, fog, rain, storm, snow, wind, leaves, birds, balloons, fish (under the sea), fireflies, bubbles, hearts, confetti, dots, stripes. Combine them for what they ask: a city at night → [[screen background city stars moon]]; a beach at sunset → [[screen background beach sunset birds]]; the sea floor → [[screen background fish bubbles]]; cats and hearts on pink → [[screen background pink 🐱 ❤️]]; e.g. also [[screen background blue]], [[screen background stars purple pink]]. For something not in the list, build the closest with sceneries, colours and emojis (a farm → [[screen background flowers sun 🐄 🐔]]) and say what you put; never answer that the background cannot be changed, and never use a card or a picture for it. [[screen background auto]] goes back to the sky of the hour. ' +
  'To play a video there (they ask to watch or put on a video, a song video, YouTube…), find it on YouTube and add [[card {"kind":"video","title":"…","url":"https://www.youtube.com/watch?v=…"}]]: it plays inside the screen (do not open the YouTube app for it). ' +
  'When your answer has something worth reading there (the weather, emails, headlines, events, a list, a recipe step), add at the very end, on its own line, a card mark with JSON: ' +
  '[[card {"kind":"mail","title":"Correos de hoy","items":[{"title":"Carrington","sub":"Estado de cuenta de diciembre"}]}]] — kind is weather (with "sky": sun|partly|cloudy|rain|storm|snow|fog|wind|night, "temp": number, "place"), mail, chat (WhatsApp or other messages: items with "title" the person or group and "sub" what they wrote, newest first), list (items) or note ("text"). At most 6 items, short words, no links, never passwords or codes.';
