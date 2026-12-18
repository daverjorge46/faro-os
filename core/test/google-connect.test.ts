import assert from 'node:assert/strict';
import { test } from 'node:test';
import { googleConnectUrl, googleGrant, googleNote, servicesIn } from '../src/google-connect.ts';

test('the Google connection asks for Gmail, Calendar, Drive and YouTube, offline, with PKCE', () => {
  const url = new URL(googleConnectUrl({ clientId: 'cid', redirectUri: 'https://x/faro/api/connect/google/callback', flow: { state: 's', nonce: 'n', verifier: 'v' } }));
  const scope = url.searchParams.get('scope') ?? '';
  for (const s of ['gmail.modify', 'auth/calendar', 'auth/drive', 'auth/youtube']) assert.ok(scope.includes(s), s);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
});

test('only what Google allowed counts, and no lasting permission is refused clearly', async () => {
  assert.deepEqual(servicesIn('openid https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/youtube'), ['gmail', 'youtube']);
  const idToken = `x.${Buffer.from(JSON.stringify({ email: 'G@x.com' })).toString('base64url')}.y`;
  const ok = (body: object) => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
  const grant = await googleGrant({ code: 'c', clientId: 'a', clientSecret: 'b', redirectUri: 'r', verifier: 'v', fetch: ok({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'https://www.googleapis.com/auth/calendar', id_token: idToken }) });
  assert.equal(grant.email, 'g@x.com');
  assert.deepEqual(grant.services, ['calendar']);
  await assert.rejects(googleGrant({ code: 'c', clientId: 'a', clientSecret: 'b', redirectUri: 'r', verifier: 'v', fetch: ok({ access_token: 'at' }) }), /no lasting permission/);
});

test('the agent is told how to use what is connected, never the token itself', () => {
  const note = googleNote(['gmail', 'calendar'], '/var/lib/faro-inbox/secrets');
  assert.match(note, /cat \/var\/lib\/faro-inbox\/secrets\/GOOGLE_ACCESS_TOKEN/);
  assert.match(note, /gmail\.googleapis\.com/);
  assert.doesNotMatch(note, /youtube\/v3/);
  assert.equal(googleNote([], '/x'), '');
});
