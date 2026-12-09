import type { Store } from './store.ts';

/**
 * What the owner's Faro uses each day, to see what it costs and to set limits: minutes of realtime
 * voice (Gemini Live, paid by the minute), tasks the phone's hands did and their steps (each step
 * is a call to a model), and requests handed to the agent from the phone. Kept 90 days.
 */

export interface DayUsage {
  liveSeconds: number;
  handsTasks: number;
  handsSteps: number;
  agentAsks: number;
}

export interface UsageLimits {
  /** Minutes of realtime voice a day; 0 = no limit. Past it, calls go on with the server's own voice. */
  liveMinutesPerDay: number;
  /** Tasks the phone's hands may do a day; 0 = no limit. */
  handsTasksPerDay: number;
}

const KEY = 'usage';
const KEEP_DAYS = 90;
const EMPTY: DayUsage = { liveSeconds: 0, handsTasks: 0, handsSteps: 0, agentAsks: 0 };
export const DEFAULT_LIMITS: UsageLimits = { liveMinutesPerDay: 0, handsTasksPerDay: 0 };

interface Saved {
  days: Record<string, DayUsage>;
  limits: UsageLimits;
}

/** The day, in the server's time zone, as YYYY-MM-DD. */
export function dayOf(at: number, timeZone = process.env.TZ || 'America/New_York'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
}

export class Usage {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  private read(): Saved {
    try {
      const saved = JSON.parse(this.store.getMeta(KEY) ?? '{}') as Partial<Saved>;
      return { days: saved.days ?? {}, limits: { ...DEFAULT_LIMITS, ...(saved.limits ?? {}) } };
    } catch {
      return { days: {}, limits: { ...DEFAULT_LIMITS } };
    }
  }

  private write(saved: Saved): void {
    const keep = Object.keys(saved.days).sort().slice(-KEEP_DAYS);
    saved.days = Object.fromEntries(keep.map((day) => [day, saved.days[day]!]));
    this.store.setMeta(KEY, JSON.stringify(saved));
  }

  add(kind: keyof DayUsage, amount = 1, now = Date.now()): void {
    if (!(amount > 0)) return;
    const saved = this.read();
    const day = dayOf(now);
    const today = { ...EMPTY, ...(saved.days[day] ?? {}) };
    today[kind] = Math.round((today[kind] + amount) * 10) / 10;
    saved.days[day] = today;
    this.write(saved);
  }

  today(now = Date.now()): DayUsage {
    return { ...EMPTY, ...(this.read().days[dayOf(now)] ?? {}) };
  }

  limits(): UsageLimits {
    return this.read().limits;
  }

  setLimits(limits: Partial<UsageLimits>): UsageLimits {
    const saved = this.read();
    const whole = (n: unknown) => (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 100_000 ? n : undefined);
    saved.limits = {
      liveMinutesPerDay: whole(limits.liveMinutesPerDay) ?? saved.limits.liveMinutesPerDay,
      handsTasksPerDay: whole(limits.handsTasksPerDay) ?? saved.limits.handsTasksPerDay,
    };
    this.write(saved);
    return saved.limits;
  }

  /** Whether realtime voice may still be used today. */
  liveAllowed(now = Date.now()): boolean {
    const limit = this.limits().liveMinutesPerDay;
    return !limit || this.today(now).liveSeconds < limit * 60;
  }

  /** Whether the phone's hands may still do a task today. */
  handsAllowed(now = Date.now()): boolean {
    const limit = this.limits().handsTasksPerDay;
    return !limit || this.today(now).handsTasks < limit;
  }

  /** The last days, newest first, for the settings page. */
  view(days = 30, now = Date.now()): { days: Array<DayUsage & { day: string }>; limits: UsageLimits } {
    const saved = this.read();
    const out: Array<DayUsage & { day: string }> = [];
    for (let i = 0; i < days; i++) {
      const day = dayOf(now - i * 86_400_000);
      const used = saved.days[day];
      if (used) out.push({ day, ...EMPTY, ...used });
    }
    return { days: out, limits: saved.limits };
  }
}
