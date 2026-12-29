import { upcoming } from './schedule.ts';
import type { Schedule } from './schedule.ts';

/** A scheduled task of the agent, as cron.list gives it. */
export interface CareJob {
  id: string;
  name?: string;
  description?: string;
  enabled?: boolean;
  declarationKey?: string;
  schedule?: Schedule;
  payload?: { message?: string; text?: string };
}

/** One reminder of today: pills, treatment, water, exercise… */
export interface CareItem {
  key: string;
  at: number;
  icon: string;
  title: string;
  done: boolean;
}

const KINDS: Array<[RegExp, string]> = [
  [/pastill|p[ií]ldor|medic|pill|tablet|c[aá]psul|insulin|tratamient|treatment|dosis|dose|jarabe|gotas|inhal/i, '💊'],
  [/agua|water|hidrat|hydrat|beber|drink/i, '💧'],
  [/ejercic|exercis|camin|walk|estir|stretch|yoga|fisio|physio|rehab/i, '🏃'],
  [/com(er|ida)|desayun|almuerz|cena|meal|breakfast|lunch|dinner|eat/i, '🍽️'],
  [/presi[oó]n|tensi[oó]n|az[uú]car|gluc|blood|pulso|pulse|peso|weight|temperat/i, '🩺'],
  [/dorm|sueñ|sleep|descans|rest\b/i, '😴'],
  [/m[eé]dico|doctor|cita|appointment|terapia|therapy/i, '🏥'],
];

/** The icon of a reminder about care (health, body, routine), or "" when it is about something else. */
export function careIcon(text: string): string {
  return KINDS.find(([pattern]) => pattern.test(text))?.[1] ?? '';
}

/** Jobs the engine or a plugin keeps for itself (memory upkeep and the like). */
const isSystem = (job: CareJob) => /^\[managed-by=/.test(job.description ?? '') || /^[a-z0-9-]+:/.test(job.declarationKey ?? '');

/** A short name for a reminder: its name, without "Recordatorio:" and the like. */
function titleOf(job: CareJob): string {
  const raw = (job.name || job.payload?.message || job.payload?.text || '').replace(/^(automation|recordatorio|reminder|aviso)\s*[:\-–]\s*/i, '').trim();
  return raw.length > 60 ? `${raw.slice(0, 57)}…` : raw;
}

const dayKey = (at: number) => new Date(at).toDateString();

/** What was marked done today on this device. */
export function doneToday(now = Date.now()): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem('faro.care.done') ?? '{}') as { day?: string; keys?: string[] };
    return new Set(saved.day === dayKey(now) ? (saved.keys ?? []) : []);
  } catch {
    return new Set();
  }
}

export function markDone(key: string, now = Date.now()): void {
  const keys = doneToday(now);
  keys.add(key);
  try {
    localStorage.setItem('faro.care.done', JSON.stringify({ day: dayKey(now), keys: [...keys] }));
  } catch {
    /* private mode: it shows as done until the page reloads */
  }
}

/** Today's care reminders, in order: those still to do first (late ones included), then the done ones. */
export function careToday(jobs: CareJob[], now = Date.now(), done = doneToday(now)): CareItem[] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = start.getTime() + 86_400_000;
  const items: CareItem[] = [];
  for (const job of jobs) {
    if (job.enabled === false || isSystem(job) || !job.schedule) continue;
    const icon = careIcon(`${job.name ?? ''} ${job.payload?.message ?? job.payload?.text ?? ''}`);
    if (!icon) continue;
    const title = titleOf(job);
    if (!title) continue;
    for (const at of upcoming(job.schedule, start.getTime(), end, 24)) {
      const key = `${job.id}@${at}`;
      items.push({ key, at, icon, title, done: done.has(key) });
    }
  }
  return items.sort((a, b) => Number(a.done) - Number(b.done) || a.at - b.at);
}

/** What the agent said, for large letters: no links, no markdown, no technical lines. */
export function readable(text: string): string {
  return text
    .replace(/^MEDIA:.*$/gm, '')
    .replace(/^\s*(inspect|details?|ver)\s*:\s*\S+\s*$/gim, '')
    .replace(/^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/gm, '')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/[^)]+|#[\w=-]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\*\*|__|`+|^#+\s*|^>\s*|^[-*]\s+/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
