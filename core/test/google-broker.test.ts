import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brokerFetch, brokerRedirect, brokerValues, brokerState, flowIdOf, googleBrokerFrom } from '../src/google-broker.ts';
import { googleGrant } from '../src/google-connect.ts';

const env = { FARO_GOOGLE_BROKER: 'https://yoyo-claw.com/api/public/faro-google/', FARO_GOOGLE_BROKER_TOKEN: 'k', FARO_GOOGLE_CLIENT_ID: 'cid' };

test('a Faro run by a service uses the service for Google, named by its host', () => {
  const b = googleBrokerFrom(env, 'https://ana-x1y2z.yoyo-claw.com')!;
  assert.equal(b.slug, 'ana-x1y2z');
  assert.equal(brokerRedirect(b), 'https://yoyo-claw.com/api/public/faro-google/callback');
  assert.equal(flowIdOf(brokerState(b, 'abc')), 'abc');
  assert.equal(flowIdOf('abc'), 'abc');
  assert.equal(googleBrokerFrom({}, 'https://x.y'), null);
  assert.equal(googleBrokerFrom({ ...env, FARO_GOOGLE_BROKER: 'http://plain' }, 'https://x.y'), null);
});

test('token trades go to the service without any secret; other calls go on as they are', async () => {
  const b = googleBrokerFrom(env, 'https://ana-x1y2z.yoyo-claw.com')!;
  const seen: Array<{ url: string; body: string }> = [];
  const base = (async (input: string, init?: RequestInit) => {
    seen.push({ url: String(input), body: String(init?.body ?? '') });
    return new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, scope: 'https://www.googleapis.com/auth/calendar' }), { status: 200 });
  }) as unknown as typeof fetch;
  const grant = await googleGrant({ code: 'c', clientId: 'cid', clientSecret: '', redirectUri: brokerRedirect(b), verifier: 'v', fetch: brokerFetch(b, base) });
  assert.deepEqual(grant.services, ['calendar']);
  assert.equal(seen[0]!.url, 'https://yoyo-claw.com/api/public/faro-google/token');
  const sent = JSON.parse(seen[0]!.body) as { slug: string; token: string; params: Record<string, string> };
  assert.equal(sent.slug, 'ana-x1y2z');
  assert.equal(sent.params.code, 'c');
  assert.equal(sent.params.code_verifier, 'v');
  assert.ok(!('client_secret' in sent.params));
  await brokerFetch(b, base)('https://other.example/x');
  assert.equal(seen[1]!.url, 'https://other.example/x');
});

test('the host values come from the core own file when there is one', () => {
  const v = brokerValues({ A: '1' }, '/x', () => 'FARO_GOOGLE_BROKER=https://h/b\nFARO_GOOGLE_BROKER_TOKEN=t\n');
  assert.equal(v.FARO_GOOGLE_BROKER, 'https://h/b');
  assert.equal(v.A, '1');
  assert.deepEqual(brokerValues({ A: '1' }, '/x', () => { throw new Error('none'); }), { A: '1' });
});
