/**
 * When the agent's scheduled tasks run: the engine's three kinds of schedule
 * (a cron expression with an optional time zone, a fixed interval, a single
 * moment), the next times they fall on, and how to say them in words.
 */

import { lang } from './i18n.ts';

export interface Schedule {
  kind?: string;
  expr?: string;
  tz?: string;
  everyMs?: number;
  anchorMs?: number;
  at?: string;
  atMs?: number;
}

type Field = Set<number>;

function field(text: string, min: number, max: number, names?: string[]): Field | null {
  const out = new Set<number>();
  for (const part of text.toLowerCase().split(',')) {
    const [range, stepText] = part.split('/');
    const step = stepText ? Number(stepText) : 1;
    if (!Number.isInteger(step) || step < 1) return null;
    let lo: number;
    let hi: number;
    const value = (v: string) => {
      const named = names?.indexOf(v) ?? -1;
      return named >= 0 ? named + min : Number(v);
    };
    if (range === '*' || range === '?') {
      lo = min;
      hi = max;
    } else if (range!.includes('-')) {
      const [a, b] = range!.split('-');
      lo = value(a!);
      hi = value(b!);
    } else {
      lo = value(range!);
      hi = stepText ? max : lo;
    }
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max + (max === 6 ? 1 : 0) || lo > hi) return null;
    for (let v = lo; v <= hi; v += step) out.add(max === 6 && v === 7 ? 0 : v);
  }
  return out;
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

interface Cron {
  minute: Field;
  hour: Field;
  day: Field;
  month: Field;
  weekday: Field;
  anyDay: boolean;
  anyWeekday: boolean;
}

export function parseCron(expr: string): Cron | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length === 6) parts.shift(); // seconds, when given
  if (parts.length !== 5) return null;
  const [m, h, d, mo, w] = parts as [string, string, string, string, string];
  const minute = field(m, 0, 59);
  const hour = field(h, 0, 23);
  const day = field(d, 1, 31);
  const month = field(mo, 1, 12, MONTHS);
  const weekday = field(w, 0, 6, DAYS);
  if (!minute || !hour || !day || !month || !weekday) return null;
  return { minute, hour, day, month, weekday, anyDay: d === '*' || d === '?', anyWeekday: w === '*' || w === '?' };
}

/** The wall-clock parts of a moment in a time zone. */
function partsIn(ms: number, tz?: string) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { month: Number(p.month), day: Number(p.day), hour: Number(p.hour), minute: Number(p.minute), weekday: DAYS.indexOf(String(p.weekday).toLowerCase().slice(0, 3)) };
}

function matches(cron: Cron, ms: number, tz?: string): boolean {
  const p = partsIn(ms, tz);
  if (!cron.minute.has(p.minute) || !cron.hour.has(p.hour) || !cron.month.has(p.month)) return false;
  const byDay = cron.day.has(p.day);
  const byWeekday = cron.weekday.has(p.weekday);
  // Classic cron: when both are restricted, either one is enough.
  if (!cron.anyDay && !cron.anyWeekday) return byDay || byWeekday;
  return byDay && byWeekday;
}

/** The next times a schedule falls on, after `from`, up to `until`. */
export function upcoming(schedule: Schedule, from: number, until: number, limit = 50): number[] {
  const out: number[] = [];
  if (schedule.kind === 'at') {
    const at = schedule.atMs ?? (schedule.at ? Date.parse(schedule.at) : NaN);
    if (Number.isFinite(at) && at > from && at <= until) out.push(at);
    return out;
  }
  if (schedule.kind === 'every' && schedule.everyMs && schedule.everyMs >= 60_000) {
    const anchor = schedule.anchorMs ?? from;
    let next = anchor + Math.ceil((from - anchor) / schedule.everyMs) * schedule.everyMs;
    if (next <= from) next += schedule.everyMs;
    for (; next <= until && out.length < limit; next += schedule.everyMs) out.push(next);
    return out;
  }
  const cron = schedule.expr ? parseCron(schedule.expr) : null;
  if (!cron) return out;
  let t = Math.floor(from / 60_000) * 60_000 + 60_000;
  for (; t <= until && out.length < limit; t += 60_000) {
    // Skip whole hours that cannot match, so a week takes a few hundred checks, not ten thousand.
    if (cron.minute.size < 60 && !cron.hour.has(partsIn(t, schedule.tz).hour)) {
      t += (59 - new Date(t).getUTCMinutes()) * 60_000;
      continue;
    }
    if (matches(cron, t, schedule.tz)) out.push(t);
  }
  return out;
}

const two = (n: number) => String(n).padStart(2, '0');
const clockOf = (ms: number) => new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });

export interface Words {
  daily: string;
  weekly: string;
  monthly: string;
  everyMinutes: string;
  everyHours: string;
  once: string;
  custom: string;
  weekdays: string[];
}

/** The schedule in words, with times in the reader's own clock. */
export function describe(schedule: Schedule, words: Words, next?: number): string {
  const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');
  if (schedule.kind === 'at') {
    const at = schedule.atMs ?? (schedule.at ? Date.parse(schedule.at) : NaN);
    return Number.isFinite(at) ? fill(words.once, { when: `${new Date(at).toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short' })} ${clockOf(at)}` }) : words.custom;
  }
  if (schedule.kind === 'every' && schedule.everyMs) {
    const minutes = Math.round(schedule.everyMs / 60_000);
    return minutes % 60 === 0 ? fill(words.everyHours, { n: String(minutes / 60) }) : fill(words.everyMinutes, { n: String(minutes) });
  }
  const parts = (schedule.expr ?? '').trim().split(/\s+/);
  if (parts.length === 6) parts.shift();
  const [m, h, d, mo, w] = parts;
  const time = next ? clockOf(next) : `${two(Number(h))}:${two(Number(m))}`;
  if (m && /^\*\/\d+$/.test(m) && h === '*' && d === '*' && mo === '*' && w === '*') return fill(words.everyMinutes, { n: m.slice(2) });
  if (m && /^\d+$/.test(m) && h && /^\*\/\d+$/.test(h) && d === '*' && mo === '*' && w === '*') return fill(words.everyHours, { n: h.slice(2) });
  if (m && h && /^\d+$/.test(m) && /^\d+$/.test(h) && mo === '*') {
    if (d === '*' && w === '*') return fill(words.daily, { time });
    if (d === '*' && w) {
      const days = field(w, 0, 6, DAYS);
      if (days) return fill(words.weekly, { days: [...days].sort().map((day) => words.weekdays[day]).join(', '), time });
    }
    if (d && /^\d+$/.test(d) && w === '*') return fill(words.monthly, { day: d, time });
  }
  return fill(words.custom, { expr: schedule.expr ?? '' });
}
