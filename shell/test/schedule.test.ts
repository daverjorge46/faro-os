import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describe, parseCron, upcoming } from '../src/schedule.ts';
import { dreamsOf } from '../src/dreams.ts';

const words = { daily: 'daily {time}', weekly: '{days} {time}', monthly: 'day {day} {time}', everyMinutes: 'every {n} min', everyHours: 'every {n} h', once: 'once {when}', custom: 'cron {expr}', weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] };

test('daily cron in a time zone falls at that local hour', () => {
  const from = Date.parse('2026-12-01T12:00:00Z');
  const runs = upcoming({ kind: 'cron', expr: '0 10 * * *', tz: 'America/New_York' }, from, from + 3 * 86_400_000);
  assert.deepEqual(runs.map((t) => new Date(t).toISOString()), ['2026-12-01T15:00:00.000Z', '2026-12-02T15:00:00.000Z', '2026-12-03T15:00:00.000Z']);
});

test('weekdays, steps and once', () => {
  const from = Date.parse('2026-12-01T00:00:00Z'); // a Tuesday
  const mon = upcoming({ kind: 'cron', expr: '30 9 * * mon,fri', tz: 'UTC' }, from, from + 7 * 86_400_000);
  assert.deepEqual(mon.map((t) => new Date(t).toISOString()), ['2026-12-04T09:30:00.000Z', '2026-12-07T09:30:00.000Z']);
  assert.equal(upcoming({ kind: 'cron', expr: '*/15 * * * *', tz: 'UTC' }, from, from + 3_600_000).length, 4);
  assert.equal(upcoming({ kind: 'at', at: '2026-12-08T15:00:00.000Z' }, from, from + 8 * 86_400_000).length, 1);
  assert.equal(upcoming({ kind: 'every', everyMs: 3_600_000, anchorMs: from }, from, from + 5 * 3_600_000).length, 5);
  assert.equal(parseCron('bad'), null);
});

test('in words', () => {
  assert.equal(describe({ kind: 'cron', expr: '*/15 * * * *' }, words), 'every 15 min');
  assert.equal(describe({ kind: 'cron', expr: '0 */2 * * *' }, words), 'every 2 h');
  assert.match(describe({ kind: 'cron', expr: '0 9 * * 1-5' }, words), /^Mon, Tue, Wed, Thu, Fri /);
  assert.match(describe({ kind: 'cron', expr: '0 3 1 * *' }, words), /^day 1 /);
  assert.match(describe({ kind: 'cron', expr: '0 10 * * *' }, words), /^daily /);
});

test('the dream diary, newest first', () => {
  const diary = '# Dream Diary\n\n<!-- openclaw:dreaming:diary:start -->\n---\n\n*November 24, 2026 at 3:00 AM UTC*\n\nFirst dream.\n\n---\n\n*November 25, 2026 at 3:00 AM UTC*\n\nSecond *dream*.\n<!-- openclaw:dreaming:diary:end -->\n';
  assert.deepEqual(dreamsOf(diary), [{ when: 'November 25, 2026 at 3:00 AM UTC', body: 'Second *dream*.' }, { when: 'November 24, 2026 at 3:00 AM UTC', body: 'First dream.' }]);
});
