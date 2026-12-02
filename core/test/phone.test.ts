import assert from 'node:assert/strict';
import { test } from 'node:test';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { WebSocket } from 'ws';
import { loadConfig } from '../src/config.ts';
import { PhoneChannel } from '../src/phone.ts';

const ORIGIN = 'http://localhost:5173';
const KEY = 'k'.repeat(43);
const hash = (k: string) => createHash('sha256').update(k).digest('hex');

function agentCall(socketPath: string, method: string, url: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath, method, path: url, headers: { 'content-type': 'application/json' } }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) as Record<string, unknown> }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

test('Faro Phone: only a current key connects, and the agent drives the phone through its local socket', async () => {
  const inbox = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-phone-'));
  const config = loadConfig({ FARO_ORIGIN: ORIGIN, FARO_DEV: '1', FARO_DATA_DIR: inbox, FARO_SHELL_DIR: inbox, FARO_ENGINE_URL: 'ws://127.0.0.1:1', FARO_ROOT_SOCKET: '' });
  let allowed = true;
  const server = http.createServer((_req, res) => res.end());
  const phones = new PhoneChannel({
    server,
    config,
    clientIp: () => '127.0.0.1',
    agentName: () => 'Lumen',
    inboxDir: inbox,
    keyHashFor: (key) => (allowed && key === KEY ? hash(key) : undefined),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  // A wrong key is refused before any WebSocket exists.
  await assert.rejects(
    new Promise((resolve, reject) => {
      const bad = new WebSocket(`ws://127.0.0.1:${port}/faro-phone-app/${'x'.repeat(43)}`);
      bad.on('open', resolve);
      bad.on('error', reject);
    }),
  );

  // The phone: answers taps, and a screenshot with a tiny JPEG.
  const phone = new WebSocket(`ws://127.0.0.1:${port}/faro-phone-app/${KEY}`);
  const welcome = await new Promise<Record<string, unknown>>((resolve) => phone.once('message', (d) => resolve(JSON.parse(d.toString()) as Record<string, unknown>)));
  assert.deepEqual(welcome, { type: 'welcome', agent: 'Lumen' });
  phone.send(JSON.stringify({ type: 'hello', model: 'Google Pixel 10a', android: '16', version: '0.1.1', screen: { w: 1080, h: 2424 } }));
  phone.on('message', (d) => {
    const msg = JSON.parse(d.toString()) as { id: string; cmd: string; args: Record<string, unknown> };
    if (msg.cmd === 'tap') phone.send(JSON.stringify({ type: 'res', id: msg.id, ok: true, result: { tapped: msg.args.text } }));
    else if (msg.cmd === 'screenshot') phone.send(JSON.stringify({ type: 'res', id: msg.id, ok: true, result: { data: Buffer.from('jpeg').toString('base64'), width: 10, height: 20 } }));
    else phone.send(JSON.stringify({ type: 'res', id: msg.id, ok: false, error: 'private app on screen' }));
  });
  await new Promise((r) => setTimeout(r, 50));

  const socketPath = phones.socketPath;
  const listed = await agentCall(socketPath, 'GET', '/phones');
  const list = listed.body.phones as Array<{ model: string; screen: unknown }>;
  assert.equal(list.length, 1);
  assert.equal(list[0]?.model, 'Google Pixel 10a');
  assert.deepEqual(list[0]?.screen, { w: 1080, h: 2424 });
  assert.equal((fs.statSync(socketPath).mode & 0o777).toString(8), '660');

  const tap = await agentCall(socketPath, 'POST', '/cmd', { cmd: 'tap', args: { text: 'Export' } });
  assert.deepEqual(tap, { status: 200, body: { tapped: 'Export' } });

  // Screenshots reach the agent as a file, not as text.
  const shot = await agentCall(socketPath, 'POST', '/cmd', { cmd: 'screenshot' });
  assert.equal(shot.status, 200);
  assert.equal(shot.body.data, undefined);
  assert.equal(fs.readFileSync(shot.body.file as string, 'utf8'), 'jpeg');

  const refused = await agentCall(socketPath, 'POST', '/cmd', { cmd: 'tree' });
  assert.deepEqual(refused, { status: 502, body: { error: 'private app on screen' } });
  const unknown = await agentCall(socketPath, 'POST', '/cmd', { cmd: 'shell', args: { cmd: 'rm -rf /' } });
  assert.equal(unknown.status, 400);

  // Closing the link ends the live connection; the agent then hears no phone is there.
  allowed = false;
  const closed = new Promise<number>((resolve) => phone.on('close', (code) => resolve(code)));
  phones.disconnectAll();
  assert.equal(await closed, 4401);
  await new Promise((r) => setTimeout(r, 30));
  const none = await agentCall(socketPath, 'POST', '/cmd', { cmd: 'info' });
  assert.equal(none.status, 503);

  phones.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  assert.equal(fs.existsSync(socketPath), false);
  fs.rmSync(inbox, { recursive: true, force: true });
});
