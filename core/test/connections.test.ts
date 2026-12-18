import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SERVICES, connectionsNote, connectionsView } from '../src/connections.ts';

test('connections: direct when connected, the phone when the app is there, none otherwise', () => {
  const view = connectionsView(new Set(['com.netflix.mediaclient', 'com.google.android.gm']), new Set(['gmail']), 'es');
  const by = (id: string) => view.find((v) => v.id === id)!;
  assert.equal(by('gmail').way, 'direct');
  assert.equal(by('netflix').way, 'phone');
  assert.equal(by('spotify').way, 'none');
  assert.equal(by('spotify').install, 'com.spotify.music');
  assert.equal(view.length, SERVICES.length);
  assert.match(connectionsNote(view), /Connected directly: Gmail\..*Netflix/);
  // No phone answered: nothing is said about the phone.
  assert.equal(connectionsView(null, new Set(), 'en').find((v) => v.id === 'netflix')!.onPhone, null);
});

test('every service has its words in both languages and a unique id', () => {
  assert.equal(new Set(SERVICES.map((s) => s.id)).size, SERVICES.length);
  for (const s of SERVICES) assert.ok(s.can.es && s.can.en && s.example.es && s.example.en && s.packages.length);
});
