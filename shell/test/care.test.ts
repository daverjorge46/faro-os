import { test } from 'node:test';
import assert from 'node:assert/strict';
import { careIcon, careToday, readable } from '../src/care.ts';

test('care reminders are told apart from other tasks', () => {
  assert.equal(careIcon('Recordatorio: tomar las pastillas'), '💊');
  assert.equal(careIcon('Beber agua'), '💧');
  assert.equal(careIcon('Ejercicios de la rodilla'), '🏃');
  assert.equal(careIcon('Resumen de la mañana'), '');
});

test("today's care: still to do first (late ones included), then done; other tasks left out", () => {
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  const jobs = [
    { id: 'p', name: 'Recordatorio: pastillas', schedule: { kind: 'cron', expr: '0 9,21 * * *' } },
    { id: 'w', name: 'Beber agua', schedule: { kind: 'cron', expr: '0 15 * * *' } },
    { id: 'm', name: 'Resumen de la mañana', schedule: { kind: 'cron', expr: '0 8 * * *' } },
    { id: 'x', name: 'pastillas pausadas', enabled: false, schedule: { kind: 'cron', expr: '0 10 * * *' } },
  ];
  const nine = new Date(noon);
  nine.setHours(9);
  const items = careToday(jobs as never, noon.getTime(), new Set([`p@${nine.getTime()}`]));
  assert.deepEqual(items.map((i) => [i.title, new Date(i.at).getHours(), i.done]), [
    ['Beber agua', 15, false],
    ['pastillas', 21, false],
    ['pastillas', 9, true],
  ]);
});

test('large letters carry no links or markdown', () => {
  assert.equal(readable('**Hola** George.\nInspect: https://faro.example/automations?job=1&run=2'), 'Hola George.');
  assert.equal(readable('Mira [el informe](https://x.y/z) aquí'), 'Mira el informe aquí');
  assert.equal(readable('Hecho.\n---\nTus notas en [Notas](#plans=notes).'), 'Hecho.\n\nTus notas en Notas.');
});
