import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeAskedFor, modeOpening, MODES, MODE_MARK } from '../src/modes.ts';

test('a mode asked for by voice', () => {
  assert.equal(modeAskedFor('Norton, modo picante')?.id, 'spicy');
  assert.equal(modeAskedFor('pon el modo serio por favor')?.id, 'serious');
  assert.equal(modeAskedFor('Activa el modo terapeuta')?.id, 'therapist');
  assert.equal(modeAskedFor('spicy mode')?.id, 'spicy');
  assert.equal(modeAskedFor('modo cuentos infantiles')?.id, 'kids-story');
  assert.equal(modeAskedFor('modo conspiración')?.id, 'conspiracy');
  assert.equal(modeAskedFor('sal del modo'), null);
  assert.equal(modeAskedFor('vuelve al modo normal'), null);
  assert.equal(modeAskedFor('¿Qué tiempo hace hoy en Miami?'), undefined);
  assert.equal(modeAskedFor('cuál es el mejor modo de llegar a casa desde aquí sin peajes y rápido'), undefined);
});

test('a mode opens with its memory, hidden, and keeps it apart', () => {
  const mode = MODES.find((m) => m.id === 'storyteller')!;
  const first = modeOpening(mode, 'es');
  assert.ok(first.startsWith(MODE_MARK));
  assert.match(first, /faro\/modes\/storyteller\.md/);
  assert.match(first, /no memory yet/);
  const later = modeOpening(mode, 'es', '- 2026-12-04: the dragon is called Lumo');
  assert.match(later, /Lumo/);
  assert.match(later, /Never write anything from this mode into your main memory/);
});
