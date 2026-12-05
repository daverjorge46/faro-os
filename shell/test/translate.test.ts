import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foreign } from '../src/translate.ts';

test('only text plainly in the other language is translated', () => {
  assert.equal(foreign('Today I went over the notes you left and kept what matters for the week.', 'es'), true);
  assert.equal(foreign('Hoy repasé las notas que dejaste y guardé lo importante para la semana.', 'es'), false);
  assert.equal(foreign('WhatsApp', 'es'), false);
  assert.equal(foreign('Hoy repasé las notas que dejaste y guardé lo importante de la semana.', 'en'), true);
});
