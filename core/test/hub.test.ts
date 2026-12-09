import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { classify, youtubeUrl } from '../src/router.ts';
import { Store } from '../src/store.ts';
import { Vault } from '../src/vault.ts';

const ORIGIN = 'http://localhost:8787';
const XAI_KEY = 'xai-secret-key-ABCD';
const GEMINI_KEY = 'gemini-secret-key-WXYZ';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'faro-hub-'));
}

interface Call {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

/** Stands in for the engine, xAI and Gemini, and records what faro-core sent them. */
function fakeProviders(calls: Call[], engineStatus = 200): typeof fetch {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    calls.push({ url, headers, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url === 'https://api.x.ai/v1/models') {
      return headers.authorization === `Bearer ${XAI_KEY}` ? json({ data: [{ id: 'grok-b' }, { id: 'grok-a' }] }) : json({ error: { message: 'bad key' } }, 401);
    }
    if (url === 'https://api.x.ai/v1/chat/completions') {
      return json({ choices: [{ message: { content: 'from grok' } }], usage: { prompt_tokens: 7, completion_tokens: 3 } });
    }
    if (url.startsWith('https://generativelanguage.googleapis.com/v1beta/models?')) {
      return json({ models: [{ name: 'models/gem-1', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed-1', supportedGenerationMethods: ['embedContent'] }] });
    }
    if (url.endsWith(':generateContent')) {
      return json({ candidates: [{ content: { parts: [{ text: 'from ' }, { text: 'gemini' }] } }], usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 5 } });
    }
    if (url.endsWith('/v1/chat/completions')) {
      return engineStatus === 200 ? json({ choices: [{ message: { content: 'from the agent' } }] }) : json({}, engineStatus);
    }
    return json({}, 404);
  }) as typeof fetch;
}

async function startApp(calls: Call[], engineStatus = 200) {
  const dataDir = tempDir();
  const shellDir = tempDir();
  const config = loadConfig({ FARO_ORIGIN: ORIGIN, FARO_DEV: '1', FARO_DATA_DIR: dataDir, FARO_SHELL_DIR: shellDir, FARO_ENGINE_URL: 'ws://127.0.0.1:1', FARO_ROOT_SOCKET: '' });
  const app = createApp(config, undefined, { fetch: fakeProviders(calls, engineStatus) });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  app.store.addCredential({ id: 'cred-1', publicKey: new Uint8Array([1]), counter: 0, transports: [], deviceName: 'Test phone' });
  const cookie = `faro_dev_session=${app.store.createSession('cred-1').token}`;
  const call = (method: string, route: string, body?: unknown, headers: Record<string, string> = { cookie }) =>
    fetch(`${base}/faro/api${route}`, {
      method,
      headers: { origin: ORIGIN, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { app, dataDir, call };
}

test('vault: keys are sealed on disk, bound to their name, and survive a restart', () => {
  const dataDir = tempDir();
  const store = new Store(dataDir);
  const vault = new Vault(store, dataDir);
  assert.deepEqual(vault.set('xai', XAI_KEY, 5), { name: 'xai', hint: 'ABCD', updatedAt: 5 });
  assert.equal(vault.reveal('xai'), XAI_KEY);
  assert.equal(vault.reveal('missing'), undefined);
  assert.equal(fs.statSync(path.join(dataDir, 'vault.key')).mode & 0o777, 0o600);

  // Nothing on disk holds the key in the clear.
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  for (const file of fs.readdirSync(dataDir)) {
    assert.equal(fs.readFileSync(path.join(dataDir, file)).includes(XAI_KEY), false, `${file} holds the key in the clear`);
  }

  // A sealed key moved under another name does not open.
  store.db.prepare("INSERT INTO vault (name, sealed, hint, updated_at) SELECT 'gemini', sealed, hint, updated_at FROM vault WHERE name = 'xai'").run();
  assert.throws(() => vault.reveal('gemini'));

  assert.throws(() => vault.set('Bad Name', XAI_KEY));
  assert.throws(() => vault.set('xai', 'has a space in it'));
  assert.throws(() => vault.set('xai', 'short'));
  store.close();

  const reopened = new Store(dataDir);
  assert.equal(new Vault(reopened, dataDir).reveal('xai'), XAI_KEY);
  reopened.close();

  // Without the master key file the sealed keys are useless.
  fs.rmSync(path.join(dataDir, 'vault.key'));
  const stolen = new Store(dataDir);
  assert.throws(() => new Vault(stolen, dataDir).reveal('xai'));
  stolen.close();
});

test('routing rules: live topics to xAI, YouTube links to Gemini, everything else to the agent', () => {
  assert.deepEqual(classify('¿Qué es tendencia en X sobre IA hoy?'), { target: 'xai', reason: 'realtime' });
  assert.deepEqual(classify('noticias de última hora sobre 3CX'), { target: 'xai', reason: 'realtime' });
  assert.deepEqual(classify('what are people saying about the launch'), { target: 'xai', reason: 'realtime' });
  assert.deepEqual(classify('Resume https://youtu.be/ekrhVD8M9QE?is=abc en 5 puntos'), { target: 'gemini', reason: 'video' });
  assert.equal(youtubeUrl('mira https://www.youtube.com/watch?v=ekrhVD8M9QE&t=3 ya'), 'https://www.youtube.com/watch?v=ekrhVD8M9QE&t=3');
  assert.deepEqual(classify('instala ffmpeg en el servidor'), { target: 'agent', reason: 'default' });
  // Words that merely contain a keyword do not trigger a rule.
  assert.deepEqual(classify('explain the matrix exponent'), { target: 'agent', reason: 'default' });
  assert.deepEqual(classify('write about youtube strategy'), { target: 'agent', reason: 'default' });
});

test('http: the vault and the box need a session and our own origin, and never return a key', async (t) => {
  const calls: Call[] = [];
  const { app, call } = await startApp(calls);
  t.after(() => app.close());

  assert.equal((await call('GET', '/hub', undefined, {})).status, 401);
  assert.equal((await call('PUT', '/vault/xai', { secret: XAI_KEY }, {})).status, 401);
  assert.equal((await call('POST', '/ask', { prompt: 'hi' }, {})).status, 401);
  const cookie = `faro_dev_session=${app.store.createSession('cred-1').token}`;
  assert.equal((await call('PUT', '/vault/xai', { secret: XAI_KEY }, { cookie, origin: 'https://evil.example' })).status, 403);

  assert.equal((await call('PUT', '/vault/xai', { secret: 'two words' })).status, 400);
  assert.equal((await call('PUT', '/vault/Not%20Valid', { secret: XAI_KEY })).status, 400);
  const saved = await call('PUT', '/vault/xai', { secret: XAI_KEY });
  const text = await saved.text();
  assert.equal(saved.status, 200);
  assert.equal(text.includes(XAI_KEY), false, 'the key is not echoed back');
  assert.deepEqual(JSON.parse(text).providers[0], { id: 'xai', configured: true, hint: 'ABCD', updatedAt: JSON.parse(text).providers[0].updatedAt, model: null });

  await call('PUT', '/vault/elevenlabs', { secret: 'el-key-12345678' });
  const hub = await (await call('GET', '/hub')).text();
  assert.equal(hub.includes(XAI_KEY) || hub.includes('el-key-12345678'), false);
  assert.equal(JSON.parse(hub).others[0].name, 'elevenlabs');

  assert.equal((await call('DELETE', '/vault/elevenlabs')).status, 200);
  assert.equal((await call('DELETE', '/vault/elevenlabs')).status, 404);
});

test('http: models come from the provider, and a task goes where the rules say', async (t) => {
  const calls: Call[] = [];
  const { app, call } = await startApp(calls);
  t.after(() => app.close());

  assert.equal((await call('GET', '/providers/xai/models')).status, 409, 'no key yet');
  assert.equal((await call('GET', '/providers/nope/models')).status, 404);
  await call('PUT', '/vault/xai', { secret: 'not-the-right-key' });
  assert.equal((await call('GET', '/providers/xai/models')).status, 502, 'a key the provider refuses is reported, not a crash');
  await call('PUT', '/vault/xai', { secret: XAI_KEY });
  await call('PUT', '/vault/gemini', { secret: GEMINI_KEY });
  assert.deepEqual(await (await call('GET', '/providers/xai/models')).json(), { models: ['grok-a', 'grok-b'] });
  assert.deepEqual(await (await call('GET', '/providers/gemini/models')).json(), { models: ['gem-1'] }, 'only models that can generate text');

  // A provider with a key but no model chosen is not ready: the agent takes the task and says why.
  const fallback = await (await call('POST', '/ask', { prompt: 'trending on X today' })).json();
  assert.equal(fallback.target, 'agent');
  assert.equal(fallback.reason, 'not-configured');
  assert.equal(fallback.answer, 'from the agent');
  assert.equal((await call('POST', '/ask', { prompt: 'hi', target: 'xai' })).status, 409, 'asked for by name, it must be ready');

  assert.equal((await call('PATCH', '/providers/xai', { model: 'bad model name' })).status, 400);
  assert.equal((await call('PATCH', '/providers/xai', { model: 'grok-a' })).status, 200);
  assert.equal((await call('PATCH', '/providers/gemini', { model: 'gem-1' })).status, 200);

  const live = await (await call('POST', '/ask', { prompt: 'trending on X today' })).json();
  assert.deepEqual([live.target, live.reason, live.model, live.answer], ['xai', 'realtime', 'grok-a', 'from grok']);
  assert.deepEqual(live.usage, { inputTokens: 7, outputTokens: 3 });
  const xaiCall = calls.findLast((c) => c.url === 'https://api.x.ai/v1/chat/completions')!;
  assert.equal(xaiCall.headers.authorization, `Bearer ${XAI_KEY}`);

  const video = await (await call('POST', '/ask', { prompt: 'Resume https://youtu.be/ekrhVD8M9QE' })).json();
  assert.deepEqual([video.target, video.reason, video.answer], ['gemini', 'video', 'from gemini']);
  assert.deepEqual(video.usage, { inputTokens: 11, outputTokens: 5 });
  const geminiCall = calls.findLast((c) => c.url.endsWith('/models/gem-1:generateContent'))!;
  assert.equal(geminiCall.headers['x-goog-api-key'], GEMINI_KEY);
  assert.deepEqual((geminiCall.body as { contents: Array<{ parts: unknown[] }> }).contents[0]!.parts[0], { file_data: { file_uri: 'https://youtu.be/ekrhVD8M9QE' } });

  const plain = await (await call('POST', '/ask', { prompt: 'instala ffmpeg' })).json();
  assert.deepEqual([plain.target, plain.reason, plain.usage], ['agent', 'default', null]);
  const engineCall = calls.findLast((c) => c.url === 'http://127.0.0.1:1/v1/chat/completions')!;
  assert.equal(engineCall.headers['x-forwarded-user'], 'owner@faro.local', 'faro-core speaks to the engine as the owner');
  assert.equal(engineCall.headers.authorization, undefined);
  assert.equal(engineCall.headers['x-forwarded-for'], '192.0.2.1', 'the engine refuses forwarded requests that claim loopback');
  assert.equal((engineCall.body as { model: string }).model, 'openclaw/default');
  assert.equal((engineCall.body as { user: string }).user, 'faro-box', 'every task of the owner goes to one session');

  // Spoken tasks tell the AI its answer will be read aloud; written ones do not.
  await call('POST', '/ask', { prompt: 'qué hora es', target: 'agent', spoken: true });
  const spokenCall = calls.findLast((c) => c.url === 'http://127.0.0.1:1/v1/chat/completions')!;
  const spokenMessages = (spokenCall.body as { messages: Array<{ role: string; content: string }> }).messages;
  assert.equal(spokenMessages[0]!.role, 'system');
  assert.match(spokenMessages[0]!.content, /read aloud/);
  assert.equal(((engineCall.body as { messages: unknown[] }).messages).length, 1, 'a written task carries no such note');
  const manual = await (await call('POST', '/ask', { prompt: 'instala ffmpeg', target: 'gemini' })).json();
  assert.deepEqual([manual.target, manual.reason], ['gemini', 'manual']);

  assert.equal((await call('POST', '/ask', { prompt: '   ' })).status, 400);
  assert.equal((await call('POST', '/ask', { prompt: 'hi', target: 'chatgpt' })).status, 400);

  const hub = await (await call('GET', '/hub')).json();
  assert.equal(hub.history.length, 6);
  assert.equal(hub.history[0].prompt, 'instala ffmpeg', 'newest first');
  assert.equal((await (await call('DELETE', '/ask/history')).json()).history.length, 0);
});

test('http: an engine without the task endpoint gives the owner a way forward, and the failure is kept', async (t) => {
  const calls: Call[] = [];
  const { app, call } = await startApp(calls, 404);
  t.after(() => app.close());
  const task = await (await call('POST', '/ask', { prompt: 'hola' })).json();
  assert.equal(task.answer, null);
  assert.match(task.error, /Update Faro OS/);
  assert.equal((await (await call('GET', '/hub')).json()).history[0].error, task.error);
});

// ---- sign in with Google ---------------------------------------------------------

const CLIENT_ID = '1234567890-abcdef.apps.googleusercontent.com';
const ADMIN = 'owner@example.com';

function idToken(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`;
}

/** Stands in for Google: answers the code exchange with whatever claims the test sets. */
async function startGoogleApp(claims: () => Record<string, unknown>) {
  const tokenCalls: URLSearchParams[] = [];
  const dataDir = tempDir();
  const config = loadConfig({ FARO_ORIGIN: ORIGIN, FARO_DEV: '1', FARO_DATA_DIR: dataDir, FARO_SHELL_DIR: tempDir(), FARO_ENGINE_URL: 'ws://127.0.0.1:1', FARO_ROOT_SOCKET: '' });
  const calls: Call[] = [];
  const providers = fakeProviders(calls);
  const app = createApp(config, undefined, {
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) !== 'https://oauth2.googleapis.com/token') return providers(input, init);
      tokenCalls.push(new URLSearchParams(String(init?.body)));
      return new Response(JSON.stringify({ id_token: idToken(claims()) }), { status: 200 });
    }) as typeof fetch,
  });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  /** Walks the redirect to Google and back, as a browser would; returns the callback response. */
  const signIn = async (tamper: { state?: string; dropCookie?: boolean } = {}) => {
    const start = await fetch(`${base}/faro/api/google/start`, { redirect: 'manual' });
    const location = new URL(start.headers.get('location') ?? 'http://none');
    const flowCookie = (start.headers.get('set-cookie') ?? '').split(';')[0]!;
    const back = await fetch(`${base}/faro/api/google/callback?code=the-code&state=${tamper.state ?? location.searchParams.get('state')}`, {
      headers: tamper.dropCookie ? {} : { cookie: flowCookie },
      redirect: 'manual',
    });
    const session = back.headers.getSetCookie().find((c) => c.startsWith('faro_dev_session=') && !c.startsWith('faro_dev_session=;'))?.split(';')[0];
    return { start, location, back, html: await back.text(), session };
  };
  const call = (method: string, route: string, cookie: string | undefined, body?: unknown) =>
    fetch(`${base}/faro/api${route}`, {
      method,
      headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { app, base, calls, tokenCalls, signIn, call };
}

test('google: off until set up on the server; then only listed, verified addresses get in', async (t) => {
  let claims: Record<string, unknown> = {};
  const { app, base, tokenCalls, signIn, call } = await startGoogleApp(() => claims);
  t.after(() => app.close());

  assert.equal((await fetch(`${base}/faro/api/google/start`, { redirect: 'manual' })).status, 404);
  assert.throws(() => app.users.configureGoogle({ adminEmail: 'not an address', clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-0001' }));
  app.users.configureGoogle({ adminEmail: ` ${ADMIN.toUpperCase()} `, clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-0001' });
  assert.equal((await (await fetch(`${base}/faro/api/state`)).json()).google, true);

  const good = () => ({ iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, email: ADMIN, email_verified: true, name: 'Owner <b>' });
  let nonce = '';
  claims = {};
  const withNonce = async (make: () => Record<string, unknown>, tamper = {}) => {
    // The nonce is only known once the attempt has started, so the claims are built lazily.
    const start = await fetch(`${base}/faro/api/google/start`, { redirect: 'manual' });
    const location = new URL(start.headers.get('location')!);
    nonce = location.searchParams.get('nonce')!;
    claims = { ...make(), nonce };
    const flowCookie = start.headers.get('set-cookie')!.split(';')[0]!;
    const state = (tamper as { state?: string }).state ?? location.searchParams.get('state');
    const back = await fetch(`${base}/faro/api/google/callback?code=the-code&state=${state}`, { headers: { cookie: flowCookie }, redirect: 'manual' });
    const session = back.headers.getSetCookie().find((c) => c.startsWith('faro_dev_session=') && !c.startsWith('faro_dev_session=;'))?.split(';')[0];
    return { location, html: await back.text(), session, flowCookie };
  };

  const ok = await withNonce(good);
  assert.equal(ok.location.origin + ok.location.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(ok.location.searchParams.get('redirect_uri'), `${ORIGIN}/faro/api/google/callback`);
  assert.equal(ok.location.searchParams.get('code_challenge_method'), 'S256');
  assert.match(ok.html, /url=\/faro\/"/, 'sent on to the chat');
  assert.ok(ok.session);
  const sent = tokenCalls.at(-1)!;
  assert.equal(sent.get('client_secret'), 'GOCSPX-secret-0001');
  assert.equal(sent.get('code'), 'the-code');
  assert.ok(sent.get('code_verifier'));
  const state = await (await call('GET', '/state', ok.session)).json();
  assert.deepEqual([state.authenticated, state.admin, state.user.email, state.user.name, state.device], [true, true, ADMIN, 'Owner b', null]);
  // The attempt is single use.
  const replay = await fetch(`${base}/faro/api/google/callback?code=the-code&state=${ok.location.searchParams.get('state')}`, { headers: { cookie: ok.flowCookie }, redirect: 'manual' });
  assert.match(await replay.text(), /#google=failed/);

  // Refused: someone not on the list, an unverified address, another app's token, a stale token,
  // a token from elsewhere, another attempt's nonce, a forged state, a browser that did not start it.
  assert.match((await withNonce(() => ({ ...good(), email: 'stranger@example.com' }))).html, /#google=denied/);
  for (const bad of [
    { email_verified: false },
    { aud: 'someone-else.apps.googleusercontent.com' },
    { exp: Math.floor(Date.now() / 1000) - 1 },
    { iss: 'https://evil.example' },
  ]) {
    const result = await withNonce(() => ({ ...good(), ...bad }));
    assert.match(result.html, /#google=failed/, JSON.stringify(bad));
    assert.equal(result.session, undefined);
  }
  claims = { ...good(), nonce: 'from-another-attempt' };
  const wrongNonce = await signIn();
  assert.match(wrongNonce.html, /#google=failed/);
  assert.match((await withNonce(good, { state: 'forged' })).html, /#google=failed/);
  claims = good();
  assert.match((await signIn({ dropCookie: true })).html, /#google=failed/);

  // The secret is sealed, hidden from the vault page, and cannot be touched from the web.
  const hub = await (await call('GET', '/hub', ok.session)).text();
  assert.equal(hub.includes('faro-google-secret') || hub.includes('GOCSPX'), false);
  assert.equal((await call('PUT', '/vault/faro-google-secret', ok.session, { secret: 'attacker-chosen-1' })).status, 400);
  assert.equal((await call('DELETE', '/vault/faro-google-secret', ok.session)).status, 400);
});

test('google: the administrator manages the list; a member gets the agent and the box, not the machine', async (t) => {
  let claims: Record<string, unknown> = {};
  const { app, base, calls, call } = await startGoogleApp(() => claims);
  t.after(() => app.close());
  app.users.configureGoogle({ adminEmail: ADMIN, clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-0001' });
  const signInAs = async (email: string) => {
    const start = await fetch(`${base}/faro/api/google/start`, { redirect: 'manual' });
    const location = new URL(start.headers.get('location')!);
    claims = { iss: 'accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, email, email_verified: true, nonce: location.searchParams.get('nonce') };
    const back = await fetch(`${base}/faro/api/google/callback?code=c&state=${location.searchParams.get('state')}`, {
      headers: { cookie: start.headers.get('set-cookie')!.split(';')[0]! },
      redirect: 'manual',
    });
    return back.headers.getSetCookie().find((c) => c.startsWith('faro_dev_session=') && !c.startsWith('faro_dev_session=;'))?.split(';')[0];
  };

  const admin = (await signInAs(ADMIN))!;
  assert.equal(await signInAs('ana@example.com'), undefined, 'not on the list yet');
  // Faro is one person's: nobody else can be added from the web (someone added before still can be removed).
  assert.equal((await call('POST', '/users', admin, { email: 'Ana@Example.com' })).status, 409);
  app.users.add('ana@example.com');
  const added = await (await call('GET', '/users', admin)).json();
  assert.deepEqual(added.users.map((u: { email: string; role: string }) => [u.email, u.role]), [[ADMIN, 'admin'], ['ana@example.com', 'member']]);
  assert.equal((await call('DELETE', `/users/${encodeURIComponent(ADMIN)}`, admin)).status, 409, 'the administrator cannot be removed from the web');

  const member = (await signInAs('ana@example.com'))!;
  const state = await (await call('GET', '/state', member)).json();
  assert.deepEqual([state.authenticated, state.admin, state.user.email], [true, false, 'ana@example.com']);

  await call('PUT', '/vault/xai', admin, { secret: XAI_KEY });
  await call('PATCH', '/providers/xai', admin, { model: 'grok-a' });
  // Everything that belongs to the machine is closed to a member.
  for (const [method, route, body] of [
    ['GET', '/users'], ['POST', '/users', { email: 'x@example.com' }], ['DELETE', '/users/ana%40example.com'],
    ['GET', '/devices'], ['POST', '/devices/invite', {}], ['PATCH', '/settings', { systemName: 'Mine' }],
    ['GET', '/root'], ['GET', '/root/stream'], ['PATCH', '/root/trust', { minutes: 'always' }], ['POST', '/root/requests/1', { approve: true }],
    ['PUT', '/vault/xai', { secret: 'member-chosen-key' }], ['DELETE', '/vault/xai'], ['GET', '/providers/xai/models'], ['PATCH', '/providers/xai', { model: 'x' }],
    ['GET', '/update'], ['POST', '/update/apply', {}],
  ] as Array<[string, string, unknown?]>) {
    assert.equal((await call(method, route, member, body)).status, 403, `${method} ${route}`);
  }

  // The box works for a member, as the member: own history, the engine's member identity, no key details.
  await call('POST', '/ask', admin, { prompt: 'admin task' });
  const task = await (await call('POST', '/ask', member, { prompt: 'instala ffmpeg' })).json();
  assert.equal(task.answer, 'from the agent');
  const memberCall = calls.findLast((c) => c.url.endsWith('/v1/chat/completions'))!;
  assert.equal(memberCall.headers['x-forwarded-user'], 'member@faro.local');
  assert.match((memberCall.body as { user: string }).user, /^faro-box-[0-9a-f]{16}$/, 'a member has a session of their own, not the owner\'s');
  const memberHub = await (await call('GET', '/hub', member)).json();
  assert.deepEqual(memberHub.history.map((h: { prompt: string }) => h.prompt), ['instala ffmpeg']);
  assert.deepEqual([memberHub.providers[0].configured, memberHub.providers[0].hint, memberHub.others], [true, null, []]);
  const adminHub = await (await call('GET', '/hub', admin)).json();
  assert.deepEqual(adminHub.history.map((h: { prompt: string }) => h.prompt), ['admin task']);
  assert.equal(adminHub.providers[0].hint, 'ABCD');

  // Removing someone signs them out at once; turning Google off signs everyone out.
  assert.equal((await call('DELETE', '/users/ana%40example.com', admin)).status, 200);
  assert.equal((await (await call('GET', '/state', member)).json()).authenticated, false);
  app.users.disableGoogle();
  assert.equal((await (await call('GET', '/state', admin)).json()).authenticated, false);
  assert.equal((await fetch(`${base}/faro/api/google/start`, { redirect: 'manual' })).status, 404);
});

test('engine pages: the owner reaches the engine as the owner; a member does not reach it', async (t) => {
  const seen: string[] = [];
  const engine = http.createServer((req, res) => {
    seen.push(String(req.headers['x-forwarded-user']));
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  });
  await new Promise<void>((resolve) => engine.listen(0, '127.0.0.1', resolve));
  t.after(() => engine.close());
  const config = loadConfig({ FARO_ORIGIN: ORIGIN, FARO_DEV: '1', FARO_DATA_DIR: tempDir(), FARO_SHELL_DIR: tempDir(), FARO_ENGINE_URL: `ws://127.0.0.1:${(engine.address() as AddressInfo).port}`, FARO_ROOT_SOCKET: '' });
  const app = createApp(config);
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  app.users.configureGoogle({ adminEmail: ADMIN, clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-0001' });
  app.users.add('ana@example.com');
  const statuses: number[] = [];
  for (const email of [ADMIN, 'ana@example.com']) {
    const cookie = `faro_dev_session=${app.users.signIn(email, null)!.token}`;
    statuses.push((await fetch(`${base}/x.txt`, { headers: { cookie, 'x-forwarded-user': 'owner@faro.local' } })).status);
  }
  // The owner's conversations live in the engine: a member asks through Faro's box instead.
  assert.deepEqual(seen, ['owner@faro.local']);
  assert.deepEqual(statuses, [200, 403]);
});

test('chat files: an attachment is left where the agent can read it, under a safe name', async (t) => {
  const inbox = tempDir();
  const dataDir = tempDir();
  const config = loadConfig({ FARO_ORIGIN: ORIGIN, FARO_DEV: '1', FARO_DATA_DIR: dataDir, FARO_SHELL_DIR: tempDir(), FARO_ENGINE_URL: 'ws://127.0.0.1:1', FARO_ROOT_SOCKET: '', FARO_AGENT_INBOX_DIR: inbox });
  const app = createApp(config);
  t.after(() => app.close());
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  app.store.addCredential({ id: 'cred-1', publicKey: new Uint8Array([1]), counter: 0, transports: [], deviceName: 'Test phone' });
  const cookie = `faro_dev_session=${app.store.createSession('cred-1').token}`;
  const upload = (name: string, body: string, headers: Record<string, string> = { cookie }) =>
    fetch(`${base}/faro/api/chat/files`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name), ...headers }, body });

  fs.mkdirSync(path.join(inbox, '2020-01-01'));
  fs.writeFileSync(path.join(inbox, '2020-01-01', 'old.txt'), 'old');

  const saved = await upload('../../etc/Informe año 2026 (final).pdf', 'PDFDATA');
  assert.equal(saved.status, 201);
  const file = await saved.json();
  assert.equal(file.name, 'Informe año 2026 (final).pdf');
  assert.equal(path.dirname(path.dirname(file.path)), inbox, 'never outside the inbox');
  assert.equal(fs.readFileSync(file.path, 'utf8'), 'PDFDATA');
  assert.equal(fs.statSync(file.path).mode & 0o777, 0o640);
  assert.equal(fs.existsSync(path.join(inbox, '2020-01-01')), false, 'old days are cleared');

  assert.equal((await upload('.env', 'x').then((r) => r.json())).name, 'env');

  // A secret the agent must read for itself is left as a file only its account can read.
  const secrets = (method: string, name = '', body?: unknown) =>
    fetch(`${base}/faro/api/agent-secrets${name && '/' + name}`, { method, headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal((await secrets('PUT', 'gmail', { secret: 'x' })).status, 400, 'names are in capitals');
  assert.equal((await secrets('PUT', 'A%2F..%2FB', { secret: 'x' })).status, 400);
  assert.equal((await secrets('PUT', 'GMAIL_APP_PASSWORD', { secret: 'two\nlines' })).status, 400);
  const kept = await (await secrets('PUT', 'GMAIL_APP_PASSWORD', { secret: ' abcd efgh ijkl mnop ' })).json();
  assert.deepEqual(kept.secrets.map((x: { name: string }) => x.name), ['GMAIL_APP_PASSWORD']);
  assert.equal(JSON.stringify(kept).includes('abcd'), false, 'the secret itself never comes back');
  const secretFile = path.join(inbox, 'secrets', 'GMAIL_APP_PASSWORD');
  assert.equal(fs.readFileSync(secretFile, 'utf8'), 'abcd efgh ijkl mnop\n');
  assert.equal(fs.statSync(secretFile).mode & 0o777, 0o640);
  assert.deepEqual((await (await secrets('DELETE', 'GMAIL_APP_PASSWORD')).json()).secrets, []);
  assert.equal(fs.existsSync(secretFile), false);
  assert.equal((await upload('a.txt', '')).status, 400);
  assert.equal((await upload('a.txt', 'x', {})).status, 401);
  assert.equal((await upload('a.txt', 'x', { cookie, origin: 'https://evil.example' })).status, 403);
});

test('google from Faro Phone: the session goes back only to the app that holds the secret, once', async (t) => {
  let claims: Record<string, unknown> = {};
  const { app, base, call } = await startGoogleApp(() => claims);
  t.after(() => app.close());
  app.users.configureGoogle({ adminEmail: ADMIN, clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret-0001' });
  const verifier = 'v'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  const start = await fetch(`${base}/faro/api/google/start?app=${challenge}`, { redirect: 'manual' });
  const location = new URL(start.headers.get('location')!);
  claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, email: ADMIN, email_verified: true, nonce: location.searchParams.get('nonce') };
  const back = await fetch(`${base}/faro/api/google/callback?code=the-code&state=${location.searchParams.get('state')}`, {
    headers: { cookie: start.headers.get('set-cookie')!.split(';')[0]! },
    redirect: 'manual',
  });
  // No session for the phone's browser: a link to Faro Phone, pinned to its package.
  assert.equal(back.headers.getSetCookie().some((c) => c.startsWith('faro_dev_session=') && !c.startsWith('faro_dev_session=;')), false);
  const html = await back.text();
  const code = /intent:\/\/signin\?code=([A-Za-z0-9_-]+)#Intent;scheme=farophone;package=os\.faro\.phone;end/.exec(html)?.[1];
  assert.ok(code);

  const redeem = (v: string) => fetch(`${base}/faro/api/app/signin?code=${code}&verifier=${v}`, { redirect: 'manual' });
  // Someone with the code but not the secret gets nothing, and the code is spent.
  const stolen = await redeem('x'.repeat(43));
  assert.equal(stolen.headers.get('location'), '/faro/#google=failed');
  assert.equal(stolen.headers.getSetCookie().length, 0);
  const late = await redeem(verifier);
  assert.equal(late.headers.get('location'), '/faro/#google=failed');

  // A fresh attempt, redeemed by the app.
  const again = await fetch(`${base}/faro/api/google/start?app=${challenge}`, { redirect: 'manual' });
  const loc2 = new URL(again.headers.get('location')!);
  claims = { ...claims, nonce: loc2.searchParams.get('nonce') };
  const back2 = await fetch(`${base}/faro/api/google/callback?code=the-code&state=${loc2.searchParams.get('state')}`, {
    headers: { cookie: again.headers.get('set-cookie')!.split(';')[0]! },
    redirect: 'manual',
  });
  const code2 = /code=([A-Za-z0-9_-]+)#Intent/.exec(await back2.text())![1];
  const ok = await fetch(`${base}/faro/api/app/signin?code=${code2}&verifier=${verifier}`, { redirect: 'manual' });
  assert.equal(ok.headers.get('location'), '/faro/');
  const session = ok.headers.getSetCookie().find((c) => c.startsWith('faro_dev_session='))!.split(';')[0]!;
  assert.equal((await (await call('GET', '/state', session)).json()).authenticated, true);
});

test('a translation is read from the model answer, fence or not', async () => {
  const { jsonArray } = await import('../src/router.ts');
  assert.deepEqual(jsonArray('```json\n["Hola", "Adiós"]\n```'), ['Hola', 'Adiós']);
  assert.equal(jsonArray('no list here'), null);
  assert.equal(jsonArray('[1, 2]'), null);
});
