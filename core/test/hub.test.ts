import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

  const manual = await (await call('POST', '/ask', { prompt: 'instala ffmpeg', target: 'gemini' })).json();
  assert.deepEqual([manual.target, manual.reason], ['gemini', 'manual']);

  assert.equal((await call('POST', '/ask', { prompt: '   ' })).status, 400);
  assert.equal((await call('POST', '/ask', { prompt: 'hi', target: 'chatgpt' })).status, 400);

  const hub = await (await call('GET', '/hub')).json();
  assert.equal(hub.history.length, 5);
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
