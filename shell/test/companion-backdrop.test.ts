import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backdropAskedIn, hourTone, parseBackdrop, screenMarksIn } from '../src/companion-backdrop.ts';
import { type FamilyFace, whoIs } from '../src/face-family.ts';

test('backgrounds: colours, scenes and designs in English or Spanish, and auto', () => {
  assert.deepEqual(parseBackdrop('blue'), { colors: ['#1e88e5'], scene: '' });
  assert.deepEqual(parseBackdrop('estrellas moradas rosas'), { colors: ['#8e24aa', '#ec407a'], scene: 'stars' });
  assert.deepEqual(parseBackdrop('azules'), { colors: ['#1e88e5'], scene: '' });
  assert.equal((parseBackdrop('rain') as { scene: string }).scene, 'rain');
  assert.equal((parseBackdrop('rain') as { colors: string[] }).colors.length, 2);
  assert.deepEqual(parseBackdrop('dots #00897b gold'), { colors: ['#00897b', '#ffb300'], scene: 'dots' });
  assert.equal(parseBackdrop('auto'), 'auto');
  assert.equal(parseBackdrop('fondo normal'), 'auto');
  assert.equal(parseBackdrop('something odd'), null);
  assert.deepEqual(screenMarksIn('ok [[screen clear]] [[screen background rain]]'), ['clear', 'background rain']);
  // Sceneries layered (up to three), in Spanish too, and emojis that float over them.
  assert.equal((parseBackdrop('ciudad de noche con luna') as { scene: string }).scene, 'city stars moon');
  assert.equal((parseBackdrop('beach sunset birds fish') as { scene: string }).scene, 'beach sunset birds');
  assert.deepEqual(parseBackdrop('pink 🐱 ❤️'), { colors: ['#ec407a'], scene: '', glyphs: ['🐱', '❤️'] });
  assert.equal((parseBackdrop('montañas') as { scene: string }).scene, 'mountains');
});

test('family faces: only clearly one person, never between two alike', () => {
  const base = Array.from({ length: 1024 }, (_, i) => Math.sin(i) * 0.5);
  const other = base.map((v, i) => (i % 2 ? v + 0.6 : v - 0.6));
  const near = (p: number[], d: number) => p.map((v, i) => v + (i % 3 ? d : -d));
  const ana: FamilyFace = { id: 'a', name: 'Ana', minor: false, note: '', prints: [base, near(base, 0.1)] };
  const leo: FamilyFace = { id: 'l', name: 'Leo', minor: false, note: '', prints: [other, near(other, 0.1)] };
  assert.equal(whoIs(near(base, 0.08), [ana, leo])?.name, 'Ana');
  assert.equal(whoIs(near(other, 0.08), [ana, leo])?.name, 'Leo');
  // Halfway between the two: nobody, rather than the wrong one.
  const between = base.map((v, i) => (v + other[i]!) / 2);
  assert.equal(whoIs(between, [ana, leo]), null);
});

test('a background asked for in what the owner types is drawn at once', () => {
  const scene = (text: string) => { const b = backdropAskedIn(text); return b && b !== 'auto' ? b.scene : b; };
  assert.equal(scene('Norti, puedes cambiar el background y poner algo mas como una ciudad de fondo?'), 'city');
  assert.equal(scene('Puedes cambiar el background y poner algo como ciudad nocturna?'), 'city stars');
  assert.equal(scene('pon de fondo una playa al atardecer con pájaros'), 'beach sunset birds');
  assert.equal(scene('change the background to mountains with a moon'), 'mountains moon');
  assert.equal(scene('vuelve al fondo normal'), 'auto');
  assert.equal(scene('pon música de fondo'), null);
  assert.equal(scene('¿de qué color es el fondo del mar?'), null);
  assert.equal(scene('pon una ciudad'), null);
});

test('the tone of the hour: darker at night, clearer by day, changing smoothly', () => {
  const at = (h: number, m = 0) => hourTone(new Date(2026, 11, 18, h, m));
  assert.ok(at(2).light < at(12).light);
  assert.ok(at(23).light < at(10).light);
  assert.ok(at(12).light >= 1);
  // Never dark: even at night the scene keeps most of its light.
  assert.ok(at(2).light >= 0.88);
  // A minute later it has hardly moved: no jumps.
  assert.ok(Math.abs(at(18, 30).amount - at(18, 31).amount) < 0.01);
});
