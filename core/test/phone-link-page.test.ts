import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phoneLinkLanguage, renderPhoneLinkPage } from '../src/phone-link-page.ts';

const base = {
  lang: 'es' as const,
  agent: 'Norton <b>',
  host: 'faro.example.test',
  apkUrl: '/faro/link/KEY/faro-phone.apk',
  appLink: 'farophone://pair?url=' + encodeURIComponent('wss://faro.example.test/faro-phone-app/KEY'),
  selfUrl: 'https://faro.example.test/faro/link/KEY',
  android: true,
};

test('the QR page installs the app and opens it linked, in the visitor language', () => {
  const html = renderPhoneLinkPage({ ...base, state: 'ok' });
  assert.match(html, /Instala Faro Phone/);
  assert.match(html, /href="\/faro\/link\/KEY\/faro-phone\.apk"/);
  assert.match(html, /intent:\/\/pair\?url=wss%3A%2F%2Ffaro\.example\.test%2Ffaro-phone-app%2FKEY#Intent;scheme=farophone;package=os\.faro\.phone;S\.browser_fallback_url=/);
  assert.ok(!html.includes('<b>'), 'the agent name is escaped');
  assert.ok(!html.includes('<script'), 'no script (the page policy forbids inline scripts)');
});

test('an expired link or phones off say so, with no install or link buttons', () => {
  for (const state of ['expired', 'off'] as const) {
    const html = renderPhoneLinkPage({ ...base, state });
    assert.ok(!html.includes('intent://'));
    assert.ok(!html.includes('faro-phone.apk'));
  }
});

test('on a computer the page says to open it on the phone', () => {
  assert.match(renderPhoneLinkPage({ ...base, lang: 'en', android: false, state: 'ok' }), /Open this page on the Android phone/);
  assert.equal(phoneLinkLanguage('es-ES,es;q=0.9'), 'es');
  assert.equal(phoneLinkLanguage('en-US'), 'en');
});
