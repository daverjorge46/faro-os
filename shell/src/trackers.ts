/**
 * Expenses and 100-day challenges: plain data the owner and the agent both keep
 * (as JSON files in the agent's workspace), and the arithmetic Faro shows from it.
 * Days are local calendar days written as YYYY-MM-DD, so a day never shifts with
 * the time zone or daylight saving.
 */

export interface Expense {
  id: string;
  amount: number;
  currency: string;
  category: string;
  note?: string;
  /** The day it was spent, YYYY-MM-DD. */
  date: string;
  createdAt?: number;
}

export interface Challenge {
  id: string;
  title: string;
  /** Day 1, YYYY-MM-DD. */
  start: string;
  /** Days done, YYYY-MM-DD. */
  done: string[];
  /** A word about a day, by YYYY-MM-DD. */
  notes?: Record<string, string>;
  createdAt?: number;
}

export const CATEGORIES = ['food', 'transport', 'home', 'bills', 'health', 'shopping', 'fun', 'other'] as const;
export const CATEGORY_ICON: Record<string, string> = {
  food: '🍽️',
  transport: '🚗',
  home: '🏠',
  bills: '🧾',
  health: '💊',
  shopping: '🛍️',
  fun: '🎉',
  other: '•',
};

export const CHALLENGE_DAYS = 100;

const pad = (n: number) => String(n).padStart(2, '0');

/** Today (or the day of `at`) on the owner's own calendar. */
export function localDay(at: Date = new Date()): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export function isDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Whole days from one calendar day to another. */
export function daysBetween(from: string, to: string): number {
  const [a, b] = [from, to].map((d) => {
    const [y, m, day] = d.split('-').map(Number);
    return Date.UTC(y!, m! - 1, day!);
  });
  return Math.round((b! - a!) / 86_400_000);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const at = new Date(Date.UTC(y!, m! - 1, d! + n));
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/** "12,50", "12.50", "$ 1,200.00", "1.200,50" → a number, or null. */
export function parseAmount(input: string): number | null {
  let text = input.replace(/[^\d.,-]/g, '');
  if (!text) return null;
  const comma = text.lastIndexOf(',');
  const dot = text.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    // The later mark is the decimal one; the other separates thousands.
    text = comma > dot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  } else if (comma >= 0) {
    // "12,50" is a decimal; "1,200" is thousands.
    text = /,\d{3}$/.test(text) && text.split(',').length === 2 && text.length > 4 ? text.replace(',', '') : text.replace(/,/g, '.');
  } else if (dot >= 0 && /^\d{1,3}(\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, '');
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100) / 100;
}

export function formatMoney(amount: number, currency: string, locale?: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/** Items the agent may have written by hand: anything unreadable is left out, not shown wrong. */
export function cleanExpenses(items: unknown[]): Expense[] {
  return items.filter((e): e is Expense => {
    const x = e as Expense;
    return !!x && typeof x.id === 'string' && typeof x.amount === 'number' && Number.isFinite(x.amount) && isDay(x.date);
  }).map((e) => ({ ...e, currency: (e.currency || 'USD').toUpperCase(), category: CATEGORIES.includes(e.category as (typeof CATEGORIES)[number]) ? e.category : 'other' }));
}

export interface MonthSummary {
  /** Total per currency, largest first. */
  totals: { currency: string; amount: number }[];
  /** In the main currency: each category's total, largest first. */
  byCategory: { category: string; amount: number }[];
  count: number;
}

/** A month (YYYY-MM): what was spent, in total and by category. */
export function summarize(expenses: Expense[], month: string): MonthSummary {
  const inMonth = expenses.filter((e) => e.date.startsWith(month));
  const totals = new Map<string, number>();
  for (const e of inMonth) totals.set(e.currency, (totals.get(e.currency) ?? 0) + e.amount);
  const sortedTotals = [...totals].map(([currency, amount]) => ({ currency, amount: round(amount) })).sort((a, b) => b.amount - a.amount);
  const main = sortedTotals[0]?.currency;
  const byCategory = new Map<string, number>();
  for (const e of inMonth) if (e.currency === main) byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount);
  return {
    totals: sortedTotals,
    byCategory: [...byCategory].map(([category, amount]) => ({ category, amount: round(amount) })).sort((a, b) => b.amount - a.amount),
    count: inMonth.length,
  };
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const at = new Date(Date.UTC(y!, m! - 1 + by, 1));
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}`;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function cleanChallenges(items: unknown[]): Challenge[] {
  return items
    .filter((c): c is Challenge => {
      const x = c as Challenge;
      return !!x && typeof x.id === 'string' && typeof x.title === 'string' && isDay(x.start);
    })
    .map((c) => ({ ...c, done: Array.isArray(c.done) ? [...new Set(c.done.filter(isDay))].sort() : [] }));
}

export type Cell = 'done' | 'missed' | 'today' | 'future';

export interface ChallengeState {
  /** Which of the 100 days today is (0 before it starts, over 100 once it is over). */
  day: number;
  doneCount: number;
  /** Days in a row done, up to today (today not yet done does not break it). */
  streak: number;
  doneToday: boolean;
  finished: boolean;
  cells: Cell[];
}

export function challengeState(challenge: Challenge, today: string): ChallengeState {
  const done = new Set(challenge.done.filter((d) => {
    const n = daysBetween(challenge.start, d);
    return n >= 0 && n < CHALLENGE_DAYS;
  }));
  const day = daysBetween(challenge.start, today) + 1;
  const cells: Cell[] = [];
  for (let i = 0; i < CHALLENGE_DAYS; i++) {
    const d = addDays(challenge.start, i);
    cells.push(done.has(d) ? 'done' : d === today ? 'today' : i + 1 < day ? 'missed' : 'future');
  }
  const doneToday = done.has(today);
  let streak = 0;
  let cursor = doneToday ? today : addDays(today, -1);
  while (done.has(cursor)) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  return { day, doneCount: done.size, streak, doneToday, finished: day > CHALLENGE_DAYS, cells };
}
