import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { spawn } from 'node:child_process';
import { WebSocket, WebSocketServer } from 'ws';
import { createApp } from '../src/app.ts';
import type { FaroApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { RateLimiter } from '../src/ratelimit.ts';
import { RootAccess, TRUST_FOREVER } from '../src/root.ts';
import { Store, normalizeEnrollmentCode } from '../src/store.ts';
import { Updater } from '../src/update.ts';

const ORIGIN = 'http://localhost:8787';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'faro-test-'));
}

async function startApp(
  engineUrl = 'ws://127.0.0.1:1',
  rootSocket = '',
): Promise<{ app: FaroApp; base: string; shellDir: string }> {
  const dataDir = tempDir();
  const shellDir = tempDir();
  fs.writeFileSync(path.join(shellDir, 'index.html'), '<!doctype html><title>shell</title>');
  const config = loadConfig({
    FARO_ORIGIN: ORIGIN,
    FARO_DEV: '1',
    FARO_DATA_DIR: dataDir,
    FARO_SHELL_DIR: shellDir,
    FARO_ENGINE_URL: engineUrl,
    FARO_PORT: '8787',
    FARO_ROOT_SOCKET: rootSocket,
  });
  const app = createApp(config);
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address() as AddressInfo;
  return { app, base: `http://127.0.0.1:${port}`, shellDir };
}

/** Enrolls a device straight in the store and returns its session cookie. */
function signIn(store: Store, id = 'cred-1'): string {
  store.addCredential({ id, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: [], deviceName: 'Test phone' });
  return `faro_dev_session=${store.createSession(id).token}`;
}

const post = (base: string, route: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });

test('config refuses a plain-http origin outside dev', () => {
  assert.throws(() => loadConfig({ FARO_ORIGIN: 'http://faro.example.com' }), /https/);
  assert.equal(loadConfig({ FARO_ORIGIN: 'https://faro.example.com/' }).rpId, 'faro.example.com');
});

test('enrollment codes are single use, expire, and tolerate how people type them', () => {
  const store = new Store(tempDir());
  const { code } = store.createEnrollment(60_000, 1000);
  assert.match(code, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
  assert.equal(normalizeEnrollmentCode('o0il-'), '0011');
  assert.equal(store.isEnrollmentValid(code.toLowerCase().replaceAll('-', ' '), 2000), true);
  assert.equal(store.isEnrollmentValid(code, 61_001), false);
  assert.equal(store.consumeEnrollment(code, 2000), true);
  assert.equal(store.consumeEnrollment(code, 2000), false);
  store.close();
});

test('sessions expire, idle out, and die with their device', () => {
  const store = new Store(tempDir());
  store.addCredential({ id: 'a', publicKey: new Uint8Array([1]), counter: 0, transports: [], deviceName: 'A' });
  const day = 24 * 60 * 60 * 1000;
  const first = store.createSession('a', 0);
  assert.ok(store.getSession(first.token, day));
  assert.equal(store.getSession(first.token, 16 * day), undefined, 'idle for more than 14 days');
  const second = store.createSession('a', 0);
  for (let d = 1; d <= 29; d += 7) assert.ok(store.getSession(second.token, d * day));
  assert.equal(store.getSession(second.token, 31 * day), undefined, 'past absolute lifetime');
  const third = store.createSession('a', 0);
  store.deleteCredential('a');
  assert.equal(store.getSession(third.token, 1), undefined, 'revoking the device ends its sessions');
  assert.equal(store.getSession('', 1), undefined);
  store.close();
});

test('rate limiter blocks after the limit and recovers after the window', () => {
  const limiter = new RateLimiter(2, 1000);
  assert.equal(limiter.take('ip', 0), true);
  assert.equal(limiter.take('ip', 1), true);
  assert.equal(limiter.take('ip', 2), false);
  assert.equal(limiter.take('other', 2), true);
  assert.equal(limiter.take('ip', 1001), true);
});

test('http: state, origin checks, auth gates and enrollment guards', async (t) => {
  const { app, base } = await startApp();
  t.after(() => app.close());

  const state = await (await fetch(`${base}/faro/api/state`)).json();
  assert.deepEqual(state, { systemName: 'Faro', agentName: 'Lumen', claimed: false, authenticated: false, device: null, admin: false, user: null, google: false, setupDone: false, appIconSource: '', engineDevices: false, realtimeVoice: false, managedBy: null, managedUrl: null, managedNotice: null });

  assert.equal((await post(base, '/faro/api/logout', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`${base}/faro/api/devices`)).status, 401);
  assert.equal((await post(base, '/faro/api/devices/invite', {})).status, 401);
  assert.equal((await post(base, '/faro/api/login/options', {})).status, 409, 'nothing to sign in to before setup');
  assert.equal((await post(base, '/faro/api/enroll/options', { code: 'AAAA-AAAA-AAAA-AAAA' })).status, 403);

  const { code } = app.store.createEnrollment(60_000);
  const options = await post(base, '/faro/api/enroll/options', { code, deviceName: '<b>Pixel</b>' });
  assert.equal(options.status, 200);
  const body = (await options.json()) as { flowId: string; options: { rp: { id: string }; challenge: string } };
  assert.equal(body.options.rp.id, 'localhost');
  // A bogus attestation must fail without burning the code.
  assert.equal((await post(base, '/faro/api/enroll/verify', { flowId: body.flowId, response: { id: 'x' } })).status, 400);
  assert.equal(app.store.isEnrollmentValid(code), true);
  assert.equal((await post(base, '/faro/api/enroll/verify', { flowId: body.flowId, response: {} })).status, 400, 'flow is single use');

  const cookie = signIn(app.store);
  const authed = await (await fetch(`${base}/faro/api/state`, { headers: { cookie } })).json();
  assert.equal(authed.authenticated, true);
  assert.equal(authed.device.name, 'Test phone');

  const invite = await (await post(base, '/faro/api/devices/invite', {}, { cookie })).json();
  assert.equal(invite.url, `${ORIGIN}/faro/#enroll=${invite.code}`);

  const last = await fetch(`${base}/faro/api/devices/cred-1`, { method: 'DELETE', headers: { cookie, origin: ORIGIN } });
  assert.equal(last.status, 409, 'the last device cannot be removed from the web');

  const renamed = await fetch(`${base}/faro/api/settings`, {
    method: 'PATCH',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ agentName: '  Ada<script>  ' }),
  });
  assert.equal((await renamed.json()).agentName, 'Adascript');

  await post(base, '/faro/api/logout', {}, { cookie });
  assert.equal((await fetch(`${base}/faro/api/devices`, { headers: { cookie } })).status, 401);
});

test('http: secret-checking endpoints are rate limited per client', async (t) => {
  const { app, base } = await startApp();
  t.after(() => app.close());
  const statuses: number[] = [];
  for (let i = 0; i < 12; i++) statuses.push((await post(base, '/faro/api/enroll/options', { code: 'nope' })).status);
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(403));
  assert.deepEqual(statuses.slice(10), [429, 429]);
});

test('static: serves the shell under /faro/, falls back for client routes, blocks traversal', async (t) => {
  const { app, base, shellDir } = await startApp();
  t.after(() => app.close());
  fs.writeFileSync(path.join(path.dirname(shellDir), 'secret.txt'), 'nope');
  const index = await fetch(`${base}/faro/`);
  assert.equal(index.status, 200);
  assert.match(index.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.equal((await fetch(`${base}/faro/settings/devices`)).status, 200);
  assert.equal((await fetch(`${base}/faro/missing.js`)).status, 404);
  const traversal = await fetch(`${base}/faro/..%2f..%2fsecret.txt`);
  assert.notEqual(await traversal.text(), 'nope');
  assert.equal((await fetch(`${base}/faro`, { redirect: 'manual' })).headers.get('location'), '/faro/');
});

test('engine pages: only for signed-in devices, as the owner, with the Faro overlay', async (t) => {
  const seen: http.IncomingHttpHeaders[] = [];
  const engine = http.createServer((req, res) => {
    seen.push(req.headers);
    if (req.url?.startsWith('/chat/norton')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "script-src 'self'" });
      return void res.end('<!doctype html><html><head><title>engine</title><link id="m" rel="manifest" href="/manifest.webmanifest?v=1" crossorigin="use-credentials"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"><link rel="icon" href="/favicon.svg"></head><body>ui</body></html>');
    }
    res.writeHead(200, { 'content-type': 'application/javascript' });
    res.end('console.log(1)');
  });
  await new Promise<void>((resolve) => engine.listen(0, '127.0.0.1', resolve));
  t.after(() => engine.close());
  const { app, base } = await startApp(`ws://127.0.0.1:${(engine.address() as AddressInfo).port}`);
  t.after(() => app.close());

  const anonymous = await fetch(`${base}/`, { headers: { accept: 'text/html' }, redirect: 'manual' });
  assert.equal(anonymous.status, 302);
  assert.equal(anonymous.headers.get('location'), '/faro/');
  assert.equal((await fetch(`${base}/assets/app.js`)).status, 401);
  assert.equal(seen.length, 0, 'nothing reaches the engine without a session');

  const cookie = `${signIn(app.store)}; engine_pref=dark`;
  const front = await fetch(`${base}/`, { headers: { cookie, accept: 'text/html' }, redirect: 'manual' });
  assert.deepEqual([front.status, front.headers.get('location')], [302, '/faro/'], "the front door is Faro's chat");
  assert.equal(seen.length, 0);
  // A link into the engine's pages (an "Inspect" link in a message) opens Faro instead.
  const inspect = await fetch(`${base}/automations?job=1&run=2`, { headers: { cookie, accept: 'text/html' }, redirect: 'manual' });
  assert.deepEqual([inspect.status, inspect.headers.get('location')], [302, '/faro/#plans=tasks']);
  const chatLink = await fetch(`${base}/chat/norton`, { headers: { cookie, accept: 'text/html' }, redirect: 'manual' });
  assert.deepEqual([chatLink.status, chatLink.headers.get('location')], [302, '/faro/']);
  assert.equal(seen.length, 0);
  const page = await fetch(`${base}/chat/norton?engine-ui`, {
    headers: { cookie, accept: 'text/html', 'x-forwarded-user': 'attacker@evil.example', 'x-real-ip': '6.6.6.6' },
  });
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<script src="\/faro\/overlay.js" defer><\/script><\/head>/);
  // Installed from the phone, the app is Faro: one manifest, Faro's, and Faro's home-screen icon.
  assert.deepEqual(html.match(/rel="manifest"[^>]*/g), ['rel="manifest" href="/faro/manifest.webmanifest"']);
  assert.deepEqual(html.match(/rel="apple-touch-icon"[^>]*/g), ['rel="apple-touch-icon" href="/faro/icon-180.png"']);
  assert.match(html, /<link rel="icon" href="\/favicon.svg">/, 'the rest of the head is untouched');
  const manifest = await (await fetch(`${base}/faro/manifest.webmanifest`)).json();
  assert.deepEqual([manifest.name, manifest.short_name, manifest.start_url, manifest.display, manifest.id], ['Lumen · Faro', 'Lumen', '/faro/', 'standalone', '/faro-os']);
  // The engine's own manifest address answers with Faro's app too, so a phone never offers a second app.
  const atRoot = await (await fetch(`${base}/manifest.webmanifest`)).json();
  assert.equal(atRoot.id, '/faro-os');
  assert.ok(manifest.icons.some((i: { sizes: string; purpose: string }) => i.sizes === '512x512' && i.purpose === 'maskable'));
  assert.equal(page.headers.get('content-security-policy'), "script-src 'self'", "the engine's own headers are kept");
  assert.equal(seen[0]?.['x-forwarded-user'], 'owner@faro.local');
  assert.equal(seen[0]?.['x-real-ip'], undefined);
  assert.equal(seen[0]?.cookie, 'engine_pref=dark', "the Faro session cookie is not passed on, the engine's are");
  const script = await fetch(`${base}/assets/app.js`, { headers: { cookie } });
  assert.equal(await script.text(), 'console.log(1)', 'other content passes through untouched');
});

test('bridge: only a signed-in, same-origin browser reaches the engine, as the owner', async (t) => {
  const engine = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => engine.on('listening', resolve));
  t.after(() => engine.close());
  const seen: Array<Record<string, string | string[] | undefined>> = [];
  const paths: string[] = [];
  engine.on('connection', (socket, req) => {
    seen.push(req.headers);
    paths.push(req.url ?? '');
    socket.send(JSON.stringify({ type: 'event', event: 'connect.challenge' }));
    socket.on('message', (data) => socket.send(`echo:${data.toString()}`));
  });
  const { app, base } = await startApp(`ws://127.0.0.1:${(engine.address() as AddressInfo).port}`);
  t.after(() => app.close());
  const wsBase = base.replace('http', 'ws');
  const cookie = signIn(app.store);

  const rejected = (headers: Record<string, string>, route = '/') =>
    new Promise<number>((resolve) => {
      const ws = new WebSocket(wsBase + route, { headers });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('open', () => resolve(101));
      ws.on('error', () => undefined);
    });
  assert.equal(await rejected({ origin: ORIGIN }), 401, 'no session');
  assert.equal(await rejected({ origin: 'https://evil.example', cookie }), 403, 'cross-site');
  assert.equal(await rejected({ origin: ORIGIN, cookie }, '/faro/api/state'), 404, 'Faro paths are never relayed');
  assert.equal(seen.length, 0, 'refused upgrades never touch the engine');

  const ws = new WebSocket(`${wsBase}/any/engine/path?x=1`, {
    headers: { origin: ORIGIN, cookie, 'x-forwarded-user': 'attacker@evil.example' },
  });
  const messages: string[] = [];
  ws.on('message', (data) => messages.push(data.toString()));
  ws.on('open', () => ws.send('{"type":"req"}')); // sent before the upstream is open: must be queued
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(messages, ['{"type":"event","event":"connect.challenge"}', 'echo:{"type":"req"}']);
  assert.equal(seen[0]?.['x-forwarded-user'], 'owner@faro.local', 'identity is set by the core, not the browser');
  assert.equal(seen[0]?.['x-forwarded-host'], 'localhost:8787');
  assert.equal(seen[0]?.cookie, undefined, 'the session cookie is not forwarded');
  assert.equal(paths[0], '/any/engine/path?x=1', 'the path is relayed as is');

  // Phones (the engine's OpenClaw app) only through a private address Faro handed out, while allowed.
  assert.equal(await rejected({}), 403, 'no Origin and no address: refused');
  const key = 'k'.repeat(43);
  app.store.setMeta('phone_keys', JSON.stringify([createHash('sha256').update(key).digest('hex')]));
  assert.equal(await rejected({}, `/faro-phone/${key}`), 401, 'phones are off by default');
  app.store.setMeta('engine_devices', 'on');
  assert.equal(await rejected({}, '/faro-phone/not-a-key'), 401, 'an unknown address is refused');
  assert.equal(await rejected({}), 403, 'with phones on, no Origin without an address is still refused');
  const before = seen.length;
  assert.equal(await rejected({ 'x-forwarded-user': 'attacker@evil.example' }, `/faro-phone/${key}`), 101, 'the phone reaches the engine');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(seen.length, before + 1);
  assert.equal(seen.at(-1)?.['x-forwarded-user'], 'owner@faro.local', 'the address stands for the owner; the engine checks the phone itself');
  assert.equal(paths.at(-1), '/', 'the key never reaches the engine');
  app.store.deleteMeta('engine_devices');
  assert.equal(await rejected({}, `/faro-phone/${key}`), 401, 'turning phones off closes the address');

  // A revoked device cannot open a new bridge.
  app.store.deleteCredential('cred-1');
  assert.equal(await rejected({ origin: ORIGIN, cookie }), 401);
  ws.terminate();
});

test('root access: owner approval, always-allow rules, trust windows and audit', async () => {
  const store = new Store(tempDir());
  const root = new RootAccess(store);
  let changes = 0;
  root.subscribe(() => changes++);

  const first = root.request(['apt-get', 'install', '-y', 'htop'], '/tmp');
  const [pending] = root.listPending();
  assert.deepEqual(pending?.argv, ['apt-get', 'install', '-y', 'htop']);
  assert.equal(root.decide('wrong-id', true, false, 'Phone'), false);
  assert.equal(root.decide(pending!.id, false, false, 'Phone'), true);
  assert.equal((await first).allowed, false);

  const second = root.request(['systemctl', 'restart', 'caddy'], '/');
  root.decide(root.listPending()[0]!.id, true, true, 'Phone');
  assert.equal((await second).allowed, true);
  assert.equal((await root.request(['systemctl', 'restart', 'caddy'], '/')).reason, 'always-allow rule');
  assert.equal(root.listPending().length, 0, 'a remembered command does not ask again');
  // The rule is for that exact command, not for the program.
  void root.request(['systemctl', 'stop', 'caddy'], '/');
  assert.equal(root.listPending().length, 1);
  root.cancel(['systemctl', 'stop', 'caddy'], '/');
  assert.equal(root.listPending().length, 0);

  // A rule is for that folder and those very files: a changed script, or another folder, asks again.
  const script = root.request(['bash', '/home/agent/fix.sh'], '/home/agent', { '/home/agent/fix.sh': 'a'.repeat(64) });
  root.decide(root.listPending()[0]!.id, true, true, 'Phone');
  assert.equal((await script).allowed, true);
  assert.equal((await root.request(['bash', '/home/agent/fix.sh'], '/home/agent', { '/home/agent/fix.sh': 'a'.repeat(64) })).reason, 'always-allow rule');
  void root.request(['bash', '/home/agent/fix.sh'], '/home/agent', { '/home/agent/fix.sh': 'b'.repeat(64) });
  void root.request(['bash', '/home/agent/fix.sh'], '/tmp', { '/home/agent/fix.sh': 'a'.repeat(64) });
  assert.equal(root.listPending().length, 2, 'changed file or other folder: asked again');
  root.cancel(['bash', '/home/agent/fix.sh'], '/home/agent');
  root.cancel(['bash', '/home/agent/fix.sh'], '/tmp');
  root.removeRule(['bash', '/home/agent/fix.sh'], '/home/agent');

  root.removeRule(['systemctl', 'restart', 'caddy'], '/');
  assert.deepEqual(root.rules(), []);
  root.setTrust(60, 1000);
  assert.equal(root.trustUntil(1000), 1000 + 3_600_000);
  assert.equal(root.trustUntil(1000 + 3_600_001), 0, 'the trust window closes by itself');
  // There is no "trust forever": one saved before means ask.
  assert.throws(() => root.setTrust(0));
  store.setMeta('root_trust_until', String(TRUST_FOREVER));
  assert.equal(root.trustUntil(), 0);
  root.setTrust(30);
  const trusted = await root.request(['rm', '-rf', '/var/cache/x'], '/');
  assert.equal(trusted.allowed, true);
  root.recordExit(trusted.auditId, 0);
  root.setTrust(null);
  assert.equal(root.trustUntil(), 0);

  const audit = root.audit();
  assert.deepEqual(audit.map((entry) => entry.decision), ['trusted', 'rule', 'approved', 'rule', 'approved', 'denied']);
  assert.equal(audit[0]?.exitCode, 0);
  assert.equal(audit[2]?.decidedBy, 'Phone');
  assert.ok(changes > 5);
  root.close();
  store.close();
});

test('root access end to end: faro-sudo waits for the owner, then faro-root runs the command', async (t) => {
  const dir = tempDir();
  const coreSocket = path.join(dir, 'core.sock');
  const execSocket = path.join(dir, 'exec.sock');
  const { app, base } = await startApp(undefined, coreSocket);
  const rootDir = path.resolve(import.meta.dirname, '../../root');
  const env = { ...process.env, FARO_ROOT_LISTEN: execSocket, FARO_CORE_SOCKET: coreSocket };
  const daemon = spawn(process.execPath, [path.join(rootDir, 'faro-root.mjs')], { env, stdio: 'ignore' });
  t.after(async () => {
    daemon.kill();
    await app.close();
  });
  for (let i = 0; i < 50 && !fs.existsSync(execSocket); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(fs.statSync(coreSocket).mode & 0o777, 0o600, "the decision socket is private to faro-core's account");

  const sudo = (...argv: string[]) =>
    new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
      const child = spawn(process.execPath, [path.join(rootDir, 'faro-sudo.mjs'), ...argv], { env, cwd: dir });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('close', (code) => resolve({ code, out, err }));
    });
  const cookie = signIn(app.store);
  const answer = async (approve: boolean) => {
    for (let i = 0; i < 50 && app.root.listPending().length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    const snapshot = (await (await fetch(`${base}/faro/api/root`, { headers: { cookie } })).json()) as { pending: { id: string; argv: string[]; cwd: string }[] };
    const request = snapshot.pending[0]!;
    const res = await post(base, `/faro/api/root/requests/${request.id}`, { approve }, { cookie });
    assert.equal(res.status, 200);
    return request;
  };

  assert.equal((await fetch(`${base}/faro/api/root`)).status, 401, 'only a signed-in device can see or answer requests');

  const approved = sudo('sh', '-c', 'echo "$1 ran in $PWD"; echo warn >&2; exit 3', 'sh', 'it');
  const seen = await answer(true);
  assert.deepEqual(seen.argv.slice(0, 2), ['sh', '-c']);
  assert.equal(seen.cwd, fs.realpathSync(dir));
  const result = await approved;
  assert.equal(result.out, `it ran in ${fs.realpathSync(dir)}\n`);
  assert.match(result.err, /warn/);
  assert.equal(result.code, 3, 'the exit status is passed through');

  const denied = sudo('touch', path.join(dir, 'should-not-exist'));
  await answer(false);
  const refusal = await denied;
  assert.equal(refusal.code, 126);
  assert.match(refusal.err, /not allowed: denied by the owner/);
  assert.equal(fs.existsSync(path.join(dir, 'should-not-exist')), false);

  await new Promise((r) => setTimeout(r, 100));
  const audit = app.root.audit();
  assert.deepEqual(audit.map((e) => [e.decision, e.exitCode]), [['denied', null], ['approved', 3]]);
});

test('updates: compares the installed commit with the newest, and only signals root when asked', async () => {
  const dir = tempDir();
  const versionFile = path.join(dir, 'VERSION');
  const flagFile = path.join(dir, 'update-requested');
  let calls = 0;
  let newest = 'aaa111';
  const fetchLatest = async (repo: string) => {
    calls++;
    assert.equal(repo, 'someone/faro-os');
    return { commit: newest, date: '2026-11-13T00:00:00Z', summary: 'Newer' };
  };

  const unknown = new Updater({ versionFile, flagFile, fetchLatest });
  assert.equal((await unknown.status()).canUpdate, false, 'no VERSION file: nothing to compare, nothing to trigger');
  assert.equal(unknown.request(), false);
  assert.equal(calls, 0);

  fs.writeFileSync(versionFile, JSON.stringify({ commit: 'aaa111', date: '2026-11-12T00:00:00Z', repo: 'someone/faro-os' }));
  const updater = new Updater({ versionFile, flagFile, fetchLatest });
  let status = await updater.status(false, 1_700_000_000_000);
  assert.deepEqual([status.available, status.canUpdate, status.updating], [false, true, false]);

  newest = 'bbb222';
  status = await updater.status(false, 1_700_000_000_000 + 60_000);
  assert.equal(status.available, false, 'the check is cached, GitHub is not asked on every page load');
  assert.equal(calls, 1);
  status = await updater.status(true, 1_700_000_000_000 + 60_000);
  assert.equal(status.available, true);
  assert.equal(status.latest?.summary, 'Newer');

  assert.equal(fs.existsSync(flagFile), false, 'checking never triggers an update');
  assert.equal(updater.request(), true);
  assert.equal((await updater.status()).updating, true);

  // The update landed: the installer rewrote VERSION and the flag is gone.
  fs.writeFileSync(versionFile, JSON.stringify({ commit: 'bbb222', date: '', repo: 'someone/faro-os' }));
  fs.rmSync(flagFile);
  status = await updater.status();
  assert.deepEqual([status.available, status.updating], [false, false]);

  fs.writeFileSync(versionFile, JSON.stringify({ commit: 'x', repo: 'https://evil.example/x; rm -rf /' }));
  assert.equal(updater.installed(), null, 'a malformed repository name is never used to build a URL');

  const failing = new Updater({ versionFile, flagFile: null, fetchLatest: async () => Promise.reject(new Error('offline')) });
  fs.writeFileSync(versionFile, JSON.stringify({ commit: 'aaa111', repo: 'someone/faro-os' }));
  const offline = await failing.status();
  assert.deepEqual([offline.available, offline.error, offline.canUpdate], [false, 'offline', false]);
});

test('updates over http: only a signed-in device can check or start one', async (t) => {
  const { app, base } = await startApp();
  t.after(() => app.close());
  assert.equal((await fetch(`${base}/faro/api/update`)).status, 401);
  assert.equal((await post(base, '/faro/api/update/apply', {})).status, 401);
  const cookie = signIn(app.store);
  const status = await (await fetch(`${base}/faro/api/update`, { headers: { cookie } })).json();
  assert.equal(status.canUpdate, false);
  assert.equal((await post(base, '/faro/api/update/apply', {}, { cookie })).status, 409, 'a development install has no update unit');
});
