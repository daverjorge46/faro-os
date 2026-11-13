import test from 'node:test';
import assert from 'node:assert/strict';
import { SentenceStream, VOICES, defaultVoice, speakable } from '../src/speech.ts';

test('speakable keeps the words and drops the notation', () => {
  const md = '## Resultado\n\nHe instalado **ffmpeg** y `htop`. Mira [la guía](https://example.com/x).\n\n- Uno\n- Dos\n\n```bash\napt install x\n```\nListo: https://example.com';
  const out = speakable(md, 'código en pantalla');
  assert.equal(out.includes('**'), false);
  assert.equal(out.includes('`'), false);
  assert.equal(out.includes('https://'), false);
  assert.equal(out.includes('apt install'), false);
  assert.match(out, /He instalado ffmpeg y htop\. Mira la guía\./);
  assert.match(out, /código en pantalla/);
  assert.match(out, /Uno\n ?Dos|Uno\nDos/);
});

test('speakable leaves snake_case and arithmetic alone', () => {
  assert.equal(speakable('usa my_var_name y 2 * 3 * 4', ''), 'usa my_var_name y 2 * 3 * 4');
});

test('sentences are emitted as soon as they are complete, and not before', () => {
  const stream = new SentenceStream();
  assert.deepEqual(stream.push('Hola, soy Norton y estoy'), []);
  assert.deepEqual(stream.push(' listo para ayudarte. Ahora mismo'), ['Hola, soy Norton y estoy listo para ayudarte.']);
  assert.deepEqual(stream.push(' reviso el disco'), []);
  assert.deepEqual(stream.flush(), ['Ahora mismo reviso el disco']);
  assert.deepEqual(stream.flush(), []);
});

test('a period at the very end of the buffer waits, because the text may continue', () => {
  const stream = new SentenceStream();
  assert.deepEqual(stream.push('La versión instalada es la 2.'), []);
  assert.deepEqual(stream.push('1 y funciona bien. '), ['La versión instalada es la 2.1 y funciona bien.']);
});

test('short fragments are joined to the next sentence instead of spoken alone', () => {
  const stream = new SentenceStream();
  assert.deepEqual(stream.push('Sí. Claro. Ahora mismo lo instalo en el servidor. '), ['Sí. Claro. Ahora mismo lo instalo en el servidor.']);
});

test('a code block is never cut in the middle', () => {
  const stream = new SentenceStream();
  assert.deepEqual(stream.push('Ejecuta esto, por favor, con cuidado:\n```\necho uno. echo dos. '), []);
  const out = stream.push('\n```\nY después avísame cuando termine. ');
  assert.equal(out.length >= 1, true);
  assert.equal(out.join(' ').includes('```\necho uno. echo dos. \n```'), true);
});

test('every voice has a locale usable for recognition, and both languages have a default', () => {
  for (const voice of VOICES) assert.match(voice.locale, /^(es|en)-[A-Z]{2}$/);
  assert.equal(defaultVoice('es').locale.slice(0, 2), 'es');
  assert.equal(defaultVoice('en').locale.slice(0, 2), 'en');
});
