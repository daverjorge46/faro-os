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

test('a call hears each finished sentence while the agent writes', async () => {
  const { sentencesReady } = await import('../src/phone-voice.ts');
  assert.equal(sentencesReady('Vale, George'), '');
  assert.equal(sentencesReady('Vale, ahora abro los ajustes. Luego busco'), 'Vale, ahora abro los ajustes.');
  assert.equal(sentencesReady('Sí. Ahora abro los ajustes de Bluetooth. Luego'), 'Sí. Ahora abro los ajustes de Bluetooth.');
  assert.equal(sentencesReady('Cuesta 3.5 dólares en total hoy', true), '');
  assert.equal(sentencesReady('Primero esto está listo. Después lo otro también. Y', false), 'Primero esto está listo. Después lo otro también.');
});
