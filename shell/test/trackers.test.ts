import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, challengeState, cleanChallenges, cleanExpenses, daysBetween, parseAmount, shiftMonth, summarize } from '../src/trackers.ts';

test('amounts as people type them', () => {
  assert.equal(parseAmount('12,50'), 12.5);
  assert.equal(parseAmount('12.50'), 12.5);
  assert.equal(parseAmount('$ 1,200.00'), 1200);
  assert.equal(parseAmount('1.200,50'), 1200.5);
  assert.equal(parseAmount('1,200'), 1200);
  assert.equal(parseAmount('1.200'), 1200);
  assert.equal(parseAmount('7'), 7);
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('0'), null);
  assert.equal(parseAmount('abc'), null);
});

test('calendar days do not shift', () => {
  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2026-01-01', 99), '2026-04-10');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
});

test('a month of expenses, by category, ignoring broken items', () => {
  const items = cleanExpenses([
    { id: 'a', amount: 20, currency: 'usd', category: 'food', date: '2026-12-01' },
    { id: 'b', amount: 45.5, currency: 'USD', category: 'transport', date: '2026-12-03' },
    { id: 'c', amount: 10, currency: 'USD', category: 'food', date: '2026-12-04' },
    { id: 'd', amount: 30, currency: 'EUR', category: 'fun', date: '2026-12-04' },
    { id: 'e', amount: 99, currency: 'USD', category: 'food', date: '2026-11-30' },
    { id: 'f', amount: 'x', date: '2026-12-01' },
    { id: 'g', amount: 5, currency: 'USD', category: 'weird', date: '2026-12-02' },
  ]);
  const month = summarize(items, '2026-12');
  assert.equal(month.count, 5);
  assert.deepEqual(month.totals, [{ currency: 'USD', amount: 80.5 }, { currency: 'EUR', amount: 30 }]);
  assert.deepEqual(month.byCategory, [{ category: 'transport', amount: 45.5 }, { category: 'food', amount: 30 }, { category: 'other', amount: 5 }]);
});

test('a 100-day challenge: day, streak, grid', () => {
  const [c] = cleanChallenges([{ id: 'x', title: 'Walk', start: '2026-12-01', done: ['2026-12-01', '2026-12-02', '2026-12-04', '2026-12-04', 'junk'] }]);
  const s = challengeState(c!, '2026-12-05');
  assert.equal(s.day, 5);
  assert.equal(s.doneCount, 3);
  assert.equal(s.streak, 1); // yesterday done, today not yet: the streak still stands
  assert.equal(s.doneToday, false);
  assert.deepEqual(s.cells.slice(0, 6), ['done', 'done', 'missed', 'done', 'today', 'future']);
  assert.equal(s.cells.length, 100);
  const later = challengeState({ ...c!, done: [...c!.done, '2026-12-05'] }, '2026-12-05');
  assert.equal(later.streak, 2);
  assert.equal(later.doneToday, true);
  assert.equal(challengeState(c!, '2027-03-11').finished, true);
});
