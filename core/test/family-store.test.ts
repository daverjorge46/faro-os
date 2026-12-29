import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FamilyStore, cleanFamily } from '../src/family-store.ts';

const person = (id: string, name = 'Ana') => ({ id, name, minor: false, note: 'le gustan los perros', prints: [[0.1, -0.2, 0.3], [0.11, -0.19, 0.31]] });

void test('the family kept here comes back after a restart (same folder), sealed on disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-'));
  new FamilyStore(dir).write([person('a1'), person('b2', 'Victor')], true, 1000);
  const again = new FamilyStore(dir).read();
  assert.ok(again);
  assert.deepEqual(again.faces.map((f) => f.name), ['Ana', 'Victor']);
  assert.equal(again.consent, true);
  assert.equal(again.updatedAt, 1000);
  const raw = fs.readFileSync(path.join(dir, 'family-faces.sealed'));
  assert.ok(!raw.toString('utf8').includes('Victor'), 'names are not readable on disk');
  assert.equal(fs.statSync(path.join(dir, 'family.key')).mode & 0o777, 0o600);
});

void test('an empty list is kept as empty (someone removed everyone: they must not come back)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-'));
  const store = new FamilyStore(dir);
  store.write([person('a1')], true);
  store.write([], true);
  assert.deepEqual(store.read()?.faces, []);
});

void test('nothing kept yet, or a damaged file: none (never a crash)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-'));
  const store = new FamilyStore(dir);
  assert.equal(store.read(), null);
  fs.writeFileSync(path.join(dir, 'family-faces.sealed'), 'garbage');
  assert.equal(store.read(), null);
});

void test('only well-formed lists are accepted', () => {
  assert.ok(cleanFamily({ faces: [person('a1')], consent: true }));
  assert.equal(cleanFamily({ faces: 'x' }), null);
  assert.equal(cleanFamily({ faces: [{ ...person('a1'), prints: [['x']] }] }), null);
  assert.equal(cleanFamily({ faces: [{ ...person('a1'), prints: [[Number.NaN]] }] }), null);
  assert.equal(cleanFamily({ faces: [{ ...person('../x') }] }), null);
  assert.equal(cleanFamily({ faces: [{ ...person('a1'), name: '' }] }), null);
  assert.equal(cleanFamily({ faces: Array.from({ length: 31 }, (_, i) => person(`p${i}`)) }), null);
  assert.equal(cleanFamily({ faces: [person('a1')] })?.consent, false);
});

void test('the API: the owner saves the family and reads it back; a bad list and no session are refused', async (t) => {
  const { createApp } = await import('../src/app.ts');
  const { loadConfig } = await import('../src/config.ts');
  const ORIGIN = 'http://localhost:8787';
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-family-'));
  const config = loadConfig({ FARO_ORIGIN: ORIGIN, FARO_DEV: '1', FARO_DATA_DIR: dataDir, FARO_SHELL_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'shell-')), FARO_ENGINE_URL: 'ws://127.0.0.1:1', FARO_ROOT_SOCKET: '' });
  const app = createApp(config);
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.server.close());
  const base = `http://127.0.0.1:${(app.server.address() as import('node:net').AddressInfo).port}`;
  app.store.addCredential({ id: 'cred-1', publicKey: new Uint8Array([1]), counter: 0, transports: [], deviceName: 'Test phone' });
  const cookie = `faro_dev_session=${app.store.createSession('cred-1').token}`;
  const call = (method: string, body?: unknown, auth: string | undefined = cookie) =>
    fetch(`${base}/faro/api/family`, { method, headers: { origin: ORIGIN, ...(auth ? { cookie: auth } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  assert.deepEqual(((await (await call('GET')).json()) as { faces: unknown[] }).faces, []);
  // A real family is bigger than the usual 64 KB limit: 8 fingerprints of 1024 numbers each.
  const big = { ...person('a1'), prints: Array.from({ length: 8 }, () => Array.from({ length: 1024 }, () => Math.random() - 0.5)) };
  assert.equal((await call('PUT', { faces: [big, person('b2', 'Victor')], consent: true })).status, 200);
  const back = (await (await call('GET')).json()) as { faces: Array<{ name: string; prints: number[][] }>; consent: boolean };
  assert.deepEqual(back.faces.map((f) => f.name), ['Ana', 'Victor']);
  assert.equal(back.faces[0]!.prints[0]!.length, 1024);
  assert.equal(back.consent, true);
  assert.equal((await call('PUT', { faces: 'nope' })).status, 400);
  assert.equal((await call('GET', undefined, '')).status, 401);
  app.close?.();
});
