/**
 * Care calls: the agent calls the owner by itself, at the times they chose (a good-morning, a
 * reminder, an idea, a "how are you"). The phone shows the agent's face with quick answers
 * (talk, all fine, in writing, later), or the agent simply starts talking, like an intercom.
 * It never bothers more than asked: quiet hours, a most-per-day, a pause.
 */

export type CarePart = 'morning' | 'midday' | 'afternoon' | 'evening';
export const CARE_PARTS: CarePart[] = ['morning', 'midday', 'afternoon', 'evening'];
export const CARE_STYLES = ['company', 'health', 'ideas', 'learn', 'fun', 'interests'] as const;
export type CareStyle = (typeof CARE_STYLES)[number];
export type CareAnswer = 'talk' | 'auto' | 'fine' | 'written' | 'later' | 'missed';

export interface CareSlot {
  part: CarePart;
  on: boolean;
  /** HH:MM, the owner's local time. */
  time: string;
}

export interface CareConfig {
  on: boolean;
  slots: CareSlot[];
  days: 'all' | 'weekdays' | 'weekends';
  /** Ring and wait for an answer, or start talking by itself (a tablet at home, an older person). */
  how: 'ring' | 'auto';
  /** A short hello, or a real chat. */
  length: 'short' | 'chat';
  styles: CareStyle[];
  quietFrom: string;
  quietTo: string;
  maxPerDay: number;
  /** No calls until then (ms since 1970), 0 when not paused. */
  pausedUntil: number;
  /** The owner's time zone (IANA), from their browser. */
  tz: string;
  lang: 'es' | 'en';
  /** What they want it to keep in mind ("walk after lunch", "the knee"), in their own words. */
  note: string;
}

export interface CareLogEntry {
  at: number;
  part: CarePart | 'test';
  answer: CareAnswer;
}

export const DEFAULT_CARE: CareConfig = {
  on: false,
  slots: [
    { part: 'morning', on: true, time: '09:00' },
    { part: 'midday', on: false, time: '13:30' },
    { part: 'afternoon', on: false, time: '17:00' },
    { part: 'evening', on: true, time: '20:30' },
  ],
  days: 'all',
  how: 'ring',
  length: 'short',
  styles: ['company'],
  quietFrom: '22:00',
  quietTo: '08:00',
  maxPerDay: 3,
  pausedUntil: 0,
  tz: 'America/New_York',
  lang: 'es',
  note: '',
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The settings as saved, whatever came in (only known values pass). */
export function cleanCare(raw: unknown, base: CareConfig = DEFAULT_CARE): CareConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof CareConfig, unknown>>;
  const time = (v: unknown, d: string) => (typeof v === 'string' && HHMM.test(v) ? v : d);
  const slotsIn = Array.isArray(r.slots) ? (r.slots as Array<Partial<CareSlot>>) : [];
  const slots = CARE_PARTS.map((part) => {
    const was = base.slots.find((s) => s.part === part) ?? DEFAULT_CARE.slots.find((s) => s.part === part)!;
    const got = slotsIn.find((s) => s && s.part === part);
    return { part, on: typeof got?.on === 'boolean' ? got.on : was.on, time: time(got?.time, was.time) };
  });
  const styles = Array.isArray(r.styles) ? (r.styles as unknown[]).filter((s): s is CareStyle => (CARE_STYLES as readonly unknown[]).includes(s)) : base.styles;
  let tz = typeof r.tz === 'string' ? r.tz : base.tz;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    tz = base.tz;
  }
  return {
    on: typeof r.on === 'boolean' ? r.on : base.on,
    slots,
    days: r.days === 'weekdays' || r.days === 'weekends' || r.days === 'all' ? r.days : base.days,
    how: r.how === 'auto' || r.how === 'ring' ? r.how : base.how,
    length: r.length === 'chat' || r.length === 'short' ? r.length : base.length,
    styles: styles.length ? styles : ['company'],
    quietFrom: time(r.quietFrom, base.quietFrom),
    quietTo: time(r.quietTo, base.quietTo),
    maxPerDay: typeof r.maxPerDay === 'number' && Number.isFinite(r.maxPerDay) ? Math.max(1, Math.min(8, Math.round(r.maxPerDay))) : base.maxPerDay,
    pausedUntil: typeof r.pausedUntil === 'number' && Number.isFinite(r.pausedUntil) ? Math.max(0, r.pausedUntil) : base.pausedUntil,
    tz,
    lang: r.lang === 'en' || r.lang === 'es' ? r.lang : base.lang,
    note: typeof r.note === 'string' ? r.note.replace(/\s+/g, ' ').trim().slice(0, 300) : base.note,
  };
}

/** The owner's clock now: HH:MM, weekday (0 Sunday) and the date. */
export function localNow(now: number, tz: string): { hhmm: string; day: number; date: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value]),
  );
  const hour = parts.hour === '24' ? '00' : parts.hour;
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday ?? 'Sun');
  return { hhmm: `${hour}:${parts.minute}`, day, date: `${parts.year}-${parts.month}-${parts.day}` };
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Inside the quiet hours (which may go past midnight). */
export function inQuiet(hhmm: string, from: string, to: string): boolean {
  const m = minutes(hhmm);
  const a = minutes(from);
  const b = minutes(to);
  if (a === b) return false;
  return a < b ? m >= a && m < b : m >= a || m < b;
}

/** The part of the day whose call is due now, or null. `done` holds "date part" already called today. */
export function dueSlot(cfg: CareConfig, now: number, done: Set<string>, callsToday: number): CarePart | null {
  if (!cfg.on || now < cfg.pausedUntil || callsToday >= cfg.maxPerDay) return null;
  const { hhmm, day, date } = localNow(now, cfg.tz);
  if (cfg.days === 'weekdays' && (day === 0 || day === 6)) return null;
  if (cfg.days === 'weekends' && day !== 0 && day !== 6) return null;
  if (inQuiet(hhmm, cfg.quietFrom, cfg.quietTo)) return null;
  const m = minutes(hhmm);
  for (const slot of cfg.slots) {
    if (!slot.on || done.has(`${date} ${slot.part}`)) continue;
    const at = minutes(slot.time);
    // A window of half an hour: a phone that was off a moment still gets the call.
    if (m >= at && m < at + 30) return slot.part;
  }
  return null;
}

const LINES: Record<'es' | 'en', Record<CarePart | 'test', string[]>> = {
  es: {
    morning: ['¡Buenos días! ¿Qué tal has dormido?', '¡Buenos días! ¿Cómo empieza el día?', '¡Hola, buenos días! ¿Te cuento qué hay hoy?'],
    midday: ['¿Qué tal va el día?', 'Hola, paso a saludarte. ¿Todo bien?', '¿Ya has comido? ¿Cómo va todo?'],
    afternoon: ['¿Qué tal la tarde?', 'Hola, ¿cómo te encuentras esta tarde?', '¿Un momento para charlar?'],
    evening: ['¿Qué tal ha ido el día?', 'Buenas noches casi. ¿Cómo estás?', '¿Repasamos el día antes de descansar?'],
    test: ['Hola, soy yo. ¡Esta es una llamada de prueba!'],
  },
  en: {
    morning: ['Good morning! How did you sleep?', 'Good morning! How is the day starting?', 'Hi, good morning! Shall I tell you what is on today?'],
    midday: ['How is the day going?', 'Hi, just checking in. All good?', 'Have you had lunch? How is everything?'],
    afternoon: ['How is the afternoon?', 'Hi, how are you feeling this afternoon?', 'A moment to chat?'],
    evening: ['How did the day go?', 'Nearly good night. How are you?', 'Shall we go over the day before you rest?'],
    test: ['Hi, it is me. This is a test call!'],
  },
};

/** The line on the screen as it rings (the voice then says its own). */
export function careLine(part: CarePart | 'test', lang: 'es' | 'en', seed = Date.now()): string {
  const lines = LINES[lang][part];
  return lines[Math.abs(Math.floor(seed / 60_000)) % lines.length]!;
}

const STYLE_WORDS: Record<CareStyle, string> = {
  company: 'company and spirits: how they are, how they feel, something kind',
  health: 'health: medicines, water, a walk, rest, appointments (never medical advice beyond their own plan)',
  ideas: 'ideas and projects: something they are working on, a fresh idea, a next step',
  learn: 'learning: one small interesting thing, a word, a fact',
  fun: 'fun: a joke, a riddle, a little game or a song',
  interests: 'their interests: a short piece of news or something about what they like',
};

const PART_WORDS: Record<CarePart | 'test', string> = {
  morning: 'the morning call: a good morning and what the day holds',
  midday: 'the midday call: a short check-in',
  afternoon: 'the afternoon call: how the day goes',
  evening: 'the evening call: how the day went, and a calm close to it',
  test: 'a test call the owner asked for: say it is a test, in one friendly line, and ask if they hear you well',
};

/** Several "not now" in a row at this time of day: the call should ask whether another time suits. */
export function declinesInARow(log: CareLogEntry[], part: CarePart): number {
  let n = 0;
  for (const e of [...log].reverse()) {
    if (e.part !== part) continue;
    if (e.answer === 'fine' || e.answer === 'later' || e.answer === 'missed') n++;
    else break;
  }
  return n;
}

/** What the voice is told as the call opens: why it called and how to be. */
export function careAsk(part: CarePart | 'test', cfg: CareConfig, log: CareLogEntry[]): string {
  const styles = cfg.styles.map((s) => STYLE_WORDS[s]).join('; ');
  const declines = part === 'test' ? 0 : declinesInARow(log, part);
  return [
    `[say] (You called the owner yourself: ${PART_WORDS[part]}. Open with a warm greeting by name and say why you called, in their language.`,
    `What these calls are about: ${styles}.`,
    cfg.length === 'short' ? 'Keep it short: a minute or two, unless they want to talk more.' : 'They like a real chat: take your time, ask and listen.',
    cfg.note ? `Keep in mind, in their words: ${cfg.note}.` : '',
    'Use what you know about them and what is pending today.',
    declines >= 3 ? 'Lately they could not talk at this hour several times: kindly ask whether another time would suit them better.' : '',
    'Never tell them you were told to do this.)',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 790);
}

interface CareDeps {
  load(): string | undefined;
  save(json: string): void;
  loadLog(): string | undefined;
  saveLog(json: string): void;
  /** Sends to every connected phone; false when none is. */
  ring(card: Record<string, unknown>): boolean;
  inCall(): boolean;
  /** The agent writes to the owner in the chat (they chose "in writing"). */
  write(note: string): Promise<void>;
  log(line: string): void;
}

interface Ringing {
  id: string;
  part: CarePart | 'test';
  at: number;
  tries: number;
}

/** A call still to come back to ("later", or not answered). */
interface Again {
  part: CarePart;
  at: number;
  tries: number;
}

const RING_MS = 75_000;
const LATER_MS = 60 * 60_000;
const MISSED_AGAIN_MS = 30 * 60_000;

export class Care {
  private ringing: Ringing | null = null;
  private again: Again | null = null;
  private readonly deps: CareDeps;

  constructor(deps: CareDeps) {
    this.deps = deps;
  }

  config(): CareConfig {
    try {
      return cleanCare(JSON.parse(this.deps.load() ?? '{}'));
    } catch {
      return DEFAULT_CARE;
    }
  }

  setConfig(raw: unknown): CareConfig {
    const next = cleanCare(raw, this.config());
    this.deps.save(JSON.stringify(next));
    return next;
  }

  history(): CareLogEntry[] {
    try {
      const list = JSON.parse(this.deps.loadLog() ?? '[]') as CareLogEntry[];
      return Array.isArray(list) ? list.slice(-200) : [];
    } catch {
      return [];
    }
  }

  private record(part: CarePart | 'test', answer: CareAnswer): void {
    const list = [...this.history(), { at: Date.now(), part, answer }].slice(-200);
    this.deps.saveLog(JSON.stringify(list));
    this.deps.log(`care call (${part}): ${answer}`);
  }

  /** The call ringing now, for a page that opens while it rings. */
  pending(): Record<string, unknown> | null {
    const r = this.ringing;
    if (!r || Date.now() - r.at > RING_MS) return null;
    return this.card(r);
  }

  private card(r: Ringing): Record<string, unknown> {
    const cfg = this.config();
    return { kind: 'call', id: r.id, part: r.part, line: careLine(r.part, cfg.lang, r.at), how: cfg.how, ask: careAsk(r.part, cfg, this.history()) };
  }

  /** Every half minute: a call due, an answer that never came, a call to come back to. */
  tick(now = Date.now()): void {
    const cfg = this.config();
    if (this.ringing && now - this.ringing.at > RING_MS) {
      const r = this.ringing;
      this.ringing = null;
      this.record(r.part, 'missed');
      if (r.part !== 'test' && r.tries < 3) this.again = { part: r.part, at: now + MISSED_AGAIN_MS, tries: r.tries + 1 };
    }
    if (this.ringing) return;
    const { hhmm, date } = localNow(now, cfg.tz);
    const quiet = inQuiet(hhmm, cfg.quietFrom, cfg.quietTo) || now < cfg.pausedUntil || !cfg.on;
    if (this.again && now >= this.again.at) {
      const a = this.again;
      this.again = null;
      if (!quiet) return void this.call(a.part, a.tries);
    }
    const today = this.history().filter((e) => e.part !== 'test' && localNow(e.at, cfg.tz).date === date);
    const done = new Set(today.map((e) => `${date} ${e.part}`));
    const part = dueSlot(cfg, now, done, new Set(today.map((e) => e.part)).size);
    if (part && !(this.again && this.again.part === part)) this.call(part, 1);
  }

  /** Rings the owner's phone (or tries again later when they are on a call already). */
  call(part: CarePart | 'test', tries = 1): boolean {
    if (this.deps.inCall()) {
      if (part !== 'test') this.again = { part, at: Date.now() + 10 * 60_000, tries };
      return false;
    }
    const r: Ringing = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, part, at: Date.now(), tries };
    this.ringing = r;
    const sent = this.deps.ring(this.card(r));
    if (!sent) {
      this.ringing = null;
      this.deps.log(`care call (${part}): no phone connected`);
      if (part !== 'test' && tries < 3) this.again = { part, at: Date.now() + MISSED_AGAIN_MS, tries: tries + 1 };
      return false;
    }
    this.deps.log(`care call (${part}) ringing`);
    return true;
  }

  /** The owner's answer on the phone's screen. */
  async answer(id: string, answer: CareAnswer): Promise<boolean> {
    const r = this.ringing;
    if (!r || r.id !== id) return false;
    this.ringing = null;
    this.record(r.part, answer);
    if (answer === 'later' && r.part !== 'test') this.again = { part: r.part, at: Date.now() + LATER_MS, tries: r.tries };
    if (answer === 'written') {
      const cfg = this.config();
      await this.deps.write(careAsk(r.part, cfg, this.history()).replace(/^\[say\] \(/, '(In writing, in the chat: ').replace('You called the owner yourself', 'You reached out to the owner yourself'));
    }
    return true;
  }

  /** "Mañana no me llames", "pausa una semana", "vuelve a llamarme": from the call's voice. */
  change(action: string, args: Record<string, string>): string {
    const cfg = this.config();
    const now = Date.now();
    if (action === 'pause') {
      const days = Math.max(1, Math.min(30, Number.parseInt(args.days ?? '1', 10) || 1));
      this.setConfig({ ...cfg, pausedUntil: now + days * 86_400_000 });
      return `Care calls paused for ${days} day(s).`;
    }
    if (action === 'resume') {
      this.setConfig({ ...cfg, on: true, pausedUntil: 0 });
      return 'Care calls are on again.';
    }
    if (action === 'off') {
      this.setConfig({ ...cfg, on: false });
      return 'Care calls are off.';
    }
    if (action === 'time') {
      const part = CARE_PARTS.find((p) => p === args.part);
      if (!part || !HHMM.test(args.time ?? '')) return 'say the part of the day (morning, midday, afternoon, evening) and the time as HH:MM';
      this.setConfig({ ...cfg, on: true, slots: cfg.slots.map((s) => (s.part === part ? { ...s, on: true, time: args.time! } : s)) });
      return `The ${part} call is now at ${args.time}.`;
    }
    if (action === 'drop') {
      const part = CARE_PARTS.find((p) => p === args.part);
      if (!part) return 'say which call: morning, midday, afternoon or evening';
      this.setConfig({ ...cfg, slots: cfg.slots.map((s) => (s.part === part ? { ...s, on: false } : s)) });
      return `No more ${part} calls.`;
    }
    if (action === 'less') {
      const max = Math.max(1, cfg.maxPerDay - 1);
      this.setConfig({ ...cfg, maxPerDay: max });
      return `At most ${max} care call(s) a day now.`;
    }
    return 'unknown action';
  }
}
