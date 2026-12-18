import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Care, DEFAULT_CARE, careAsk, cleanCare, dueSlot, inQuiet, localNow } from '../src/care.ts';

// 2026-12-18 14:05 UTC is 09:05 in New York (a Friday).
const NINE_NY = Date.UTC(2026, 11, 18, 14, 5);

test('care settings: only known values are kept', () => {
  const c = cleanCare({ on: true, how: 'auto', styles: ['health', 'nope'], maxPerDay: 99, quietFrom: '25:00', tz: 'Not/AZone', slots: [{ part: 'morning', on: true, time: '07:30' }] });
  assert.equal(c.on, true);
  assert.equal(c.how, 'auto');
  assert.deepEqual(c.styles, ['health']);
  assert.equal(c.maxPerDay, 8);
  assert.equal(c.quietFrom, DEFAULT_CARE.quietFrom);
  assert.equal(c.tz, DEFAULT_CARE.tz);
  assert.equal(c.slots.find((s) => s.part === 'morning')?.time, '07:30');
  assert.equal(c.slots.length, 4);
});

test('quiet hours across midnight, and the call due now', () => {
  assert.equal(inQuiet('23:30', '22:00', '08:00'), true);
  assert.equal(inQuiet('07:59', '22:00', '08:00'), true);
  assert.equal(inQuiet('08:00', '22:00', '08:00'), false);
  assert.equal(localNow(NINE_NY, 'America/New_York').hhmm, '09:05');
  const cfg = cleanCare({ on: true });
  assert.equal(dueSlot(cfg, NINE_NY, new Set(), 0), 'morning');
  assert.equal(dueSlot(cfg, NINE_NY, new Set(['2026-12-18 morning']), 0), null);
  assert.equal(dueSlot({ ...cfg, on: false }, NINE_NY, new Set(), 0), null);
  assert.equal(dueSlot({ ...cfg, pausedUntil: NINE_NY + 1 }, NINE_NY, new Set(), 0), null);
  assert.equal(dueSlot({ ...cfg, days: 'weekends' }, NINE_NY, new Set(), 0), null);
  assert.equal(dueSlot(cfg, NINE_NY, new Set(), 3), null);
});

test('a care call rings, the answer counts, "later" comes back in an hour', async () => {
  let saved = '';
  let log = '';
  const rings: Array<Record<string, unknown>> = [];
  const care = new Care({
    load: () => saved || JSON.stringify({ on: true }),
    save: (j) => (saved = j),
    loadLog: () => log || '[]',
    saveLog: (j) => (log = j),
    ring: (card) => (rings.push(card), true),
    inCall: () => false,
    write: async () => undefined,
    log: () => undefined,
  });
  care.tick(NINE_NY);
  assert.equal(rings.length, 1);
  assert.equal(rings[0]!.kind, 'call');
  assert.equal(rings[0]!.part, 'morning');
  assert.match(String(rings[0]!.ask), /^\[say\] \(You called the owner yourself: the morning call/);
  assert.ok(String(rings[0]!.ask).length <= 800);
  assert.equal(await care.answer(String(rings[0]!.id), 'later'), true);
  assert.equal(care.history().at(-1)?.answer, 'later');
  // Not again in the same slot right away.
  care.tick(NINE_NY + 60_000);
  assert.equal(rings.length, 1);
});

test('three "not now" in a row at that hour: the call asks whether another time suits', () => {
  const cfg = cleanCare({ on: true });
  const log = [1, 2, 3].map((i) => ({ at: i, part: 'morning' as const, answer: 'fine' as const }));
  assert.match(careAsk('morning', cfg, log), /another time/);
  assert.doesNotMatch(careAsk('morning', cfg, []), /another time/);
});

test('changed by voice: pause, a new time, off', () => {
  let saved = JSON.stringify({ on: true });
  const care = new Care({ load: () => saved, save: (j) => (saved = j), loadLog: () => '[]', saveLog: () => undefined, ring: () => true, inCall: () => false, write: async () => undefined, log: () => undefined });
  assert.match(care.change('pause', { days: '1' }), /paused for 1/);
  assert.ok(care.config().pausedUntil > Date.now());
  care.change('time', { part: 'morning', time: '10:15' });
  assert.equal(care.config().slots.find((s) => s.part === 'morning')?.time, '10:15');
  care.change('off', {});
  assert.equal(care.config().on, false);
});
