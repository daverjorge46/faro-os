import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeAskedFor, modeOpening, MODES, MODE_MARK, showMarkIn, showThingFor } from '../src/modes.ts';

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

test('what the screen shows is understood in Spanish, in plural and from marks in an answer', () => {
  assert.equal(showThingFor('perro'), 'dog');
  assert.equal(showThingFor('Dinosaurio'), 'dinosaur');
  assert.equal(showThingFor('estrellas'), 'star');
  assert.equal(showThingFor('cats'), 'cat');
  assert.equal(showThingFor('tiempo'), 'weather');
  assert.equal(showThingFor('nave nodriza'), null);
  assert.deepEqual(showMarkIn('Mira, un gato:\n[[show cat]]'), { thing: 'cat', color: '', text: '', count: 1 });
  assert.deepEqual(showMarkIn('Tres estrellas [[show star yellow 3]]'), { thing: 'star', color: 'yellow', text: '', count: 3 });
  assert.deepEqual(showMarkIn('Hoy llueve [[show weather rain 18]]'), { thing: 'weather', color: '', text: 'rain 18', count: 1 });
  assert.equal(showMarkIn('Sin nada que mostrar'), null);
});

test('feelings by their Spanish names, also nouns', async () => {
  const { showThingFor, faceFor } = await import('../src/modes.ts');
  assert.equal(showThingFor('alegría'), 'happy');
  assert.equal(showThingFor('tristeza'), 'sad');
  assert.equal(showThingFor('enfado'), 'angry');
  assert.equal(showThingFor('sorpresa'), 'surprised');
  assert.equal(showThingFor('miedo'), 'scared');
  assert.equal(faceFor('vamos a ver qué hay'), null);
});
