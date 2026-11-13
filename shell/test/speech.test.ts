import test from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_NOTE_MARK, clip, speakable, stripVoiceNote, withVoiceNote } from '../src/speech.ts';

test('speakable keeps the words and drops tables, code, links and notation', () => {
  const md = '## Resultado\n\nHe instalado **ffmpeg** y `htop`. Mira [la guía](https://example.com/x).\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- Uno\n- Dos\n\n```bash\napt install x\n```\nListo: https://example.com';
  const out = speakable(md);
  for (const gone of ['**', '`', 'https://', 'apt install', '|', '#']) assert.equal(out.includes(gone), false, gone);
  assert.equal(out, 'Resultado He instalado ffmpeg y htop. Mira la guía. Uno Dos Listo:');
});

test('speakable leaves snake_case and arithmetic alone', () => {
  assert.equal(speakable('usa my_var_name y 2 * 3 * 4'), 'usa my_var_name y 2 * 3 * 4');
});

test('a long answer is cut at a sentence and says the rest is on screen', () => {
  const short = 'Todo bien. Nada más.';
  assert.equal(clip(short, 'El resto está en pantalla.'), short);
  const long = Array.from({ length: 40 }, (_, i) => `Esta es la frase número ${i}.`).join(' ');
  const out = clip(long, 'El resto está en pantalla.');
  assert.ok(out.length < 760);
  assert.match(out, /\. El resto está en pantalla\.$/);
  assert.ok(long.startsWith(out.replace(' El resto está en pantalla.', '')), 'cut on a sentence boundary, no words lost before it');
  const noStops = 'palabra '.repeat(200).trim();
  assert.match(clip(noStops, 'Sigue en pantalla.'), /palabra… Sigue en pantalla\.$/);
});

test('the voice note travels with the message and never shows in the conversation', () => {
  const wire = withVoiceNote('¿Qué hora es?');
  assert.ok(wire.includes(VOICE_NOTE_MARK));
  assert.equal(stripVoiceNote(wire), '¿Qué hora es?');
  assert.equal(stripVoiceNote('mensaje normal'), 'mensaje normal');
});
