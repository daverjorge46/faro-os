import assert from 'node:assert/strict';
import { test } from 'node:test';
import { languageOf, speakable, textOf } from '../src/phone-voice.ts';

test('the phone reads the reply as plain words, in the right language', () => {
  assert.equal(speakable('**Listo.** Abrí `YouTube` y vi [tu canal](https://youtube.com/x).\n\n- Tres vídeos nuevos'), 'Listo. Abrí YouTube y vi tu canal. Tres vídeos nuevos');
  assert.equal(speakable('```\ncode\n```Done.'), 'Done.');
  const long = 'Una frase corta. '.repeat(80);
  assert.ok(speakable(long).length <= 700);
  assert.ok(speakable(long).endsWith('.'));
  assert.equal(languageOf('Abrí YouTube y ya está en la pantalla de inicio, con tus vídeos'), 'es-ES');
  assert.equal(languageOf('I opened YouTube and this is your home screen with the latest videos'), 'en-US');
  assert.equal(languageOf('OK'), '');
  assert.equal(textOf([{ type: 'text', text: 'Hola' }, { type: 'image' }, { type: 'text', text: ' George' }]), 'Hola George');
});
