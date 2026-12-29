import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { copiesToDelete, DriveBackup, mirrorPlan, recoveryCode } from '../src/drive-backup.ts';
// The standalone tool that opens a copy with the code: the same encoding on both sides.
import { codeOf, keyOfCode } from '../../docker/backup/faro-seal.mjs';
import { conversationMarkdown, listMarkdown, safeName } from '../../docker/backup/faro-readable.mjs';

test('the recovery code Settings shows is the one faro-seal opens a copy with', () => {
  const key = Buffer.from('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff', 'hex');
  const code = recoveryCode(key);
  assert.equal(code, codeOf(key));
  assert.match(code, /^([A-Z2-9]{4}-){12}[A-Z2-9]{4}$/);
  assert.deepEqual(keyOfCode(code.toLowerCase().replace(/-/g, ' ')), key);
  assert.throws(() => keyOfCode('ABCD-EFGH'), /incomplete/);
});

test('sealed copies kept: the 7 newest days, then one a week for 4 weeks', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const names = Array.from({ length: 40 }, (_, i) => {
    const day = new Date(now - i * 86_400_000).toISOString().slice(0, 10);
    return { id: `c${i}`, name: `faro-copia-${day}-0317.faro` };
  });
  const gone = new Set(copiesToDelete(names, now));
  for (let i = 0; i < 7; i++) assert.ok(!gone.has(`c${i}`), `day ${i} kept`);
  const keptOlder = names.slice(7).filter((n) => !gone.has(n.id));
  assert.equal(keptOlder.length, 4, 'one per week for four weeks');
  assert.ok(gone.has('c39'), 'older than that goes');
  assert.deepEqual(copiesToDelete([{ id: 'x', name: 'something else' }], now), [], 'files that are not copies are left alone');
});

test('the readable folder sends only what changed and removes what is gone', () => {
  const plan = mirrorPlan({ 'a.md': '1', 'b.md': '2', 'new/c.md': '3' }, { 'a.md': { id: 'A', md5: '1' }, 'b.md': { id: 'B', md5: 'old' }, 'gone.md': { id: 'G', md5: '9' } });
  assert.deepEqual(plan, { send: ['b.md', 'new/c.md'], remove: ['gone.md'] });
});

test('conversations and plans read as Markdown, private names made safe', () => {
  const chat = conversationMarkdown(
    [
      JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: '¿Qué tengo hoy?' }], timestamp: 1767000000000 } }),
      JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'La reunión a las 10.' }] } }),
      JSON.stringify({ type: 'message', message: { role: 'toolResult', content: [{ type: 'text', text: 'secret tool output' }] } }),
      'not json',
    ],
    'Luna',
  );
  assert.ok(chat);
  assert.match(chat.markdown, /\*\*Tú\*\*/);
  assert.match(chat.markdown, /\*\*Luna\*\*/);
  assert.doesNotMatch(chat.markdown, /secret tool output/);
  assert.equal(conversationMarkdown(['{}'], 'Luna'), null);
  assert.match(listMarkdown('Objetivos', [{ id: '1', title: 'Leer', details: 'Un libro al mes', done: true }]), /## Leer \(hecho\)\n\nUn libro al mes/);
  assert.equal(safeName('a/b:c*?'), 'a b c');
});

/** A small Google Drive in memory: folders, resumable uploads in pieces, listing, deleting. */
function fakeDrive() {
  const files = new Map<string, { name: string; parents: string[]; mime?: string; size: number; trashed?: boolean }>();
  const sessions = new Map<string, { id?: string; name: string; parents: string[]; got: number; total: number }>();
  let n = 0;
  const calls: string[] = [];
  const fetcher = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? 'GET';
    calls.push(`${method} ${url.replace(/\?.*/, '')}`);
    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
    if (url.startsWith('https://upload.session/')) {
      const s = sessions.get(url)!;
      s.got += (init.body as Buffer).length;
      if (s.got < s.total) return new Response(null, { status: 308 });
      const id = s.id ?? `f${++n}`;
      files.set(id, { name: s.name, parents: s.parents, size: s.total });
      return json({ id });
    }
    const up = /upload\/drive\/v3\/files(?:\/([^?]+))?\?uploadType=resumable/.exec(url);
    if (up) {
      const meta = JSON.parse(String(init.body)) as { name?: string; parents?: string[] };
      const existing = up[1] ? files.get(up[1]) : undefined;
      if (up[1] && !existing) return new Response(null, { status: 404 });
      const session = `https://upload.session/${++n}`;
      sessions.set(session, { id: up[1], name: meta.name ?? existing!.name, parents: meta.parents ?? existing!.parents, got: 0, total: Number((init.headers as Record<string, string>)['x-upload-content-length']) });
      return new Response(null, { status: 200, headers: { location: session } });
    }
    const one = /drive\/v3\/files\/([^?]+)/.exec(url);
    if (one && method === 'DELETE') {
      files.delete(one[1]!);
      return new Response(null, { status: 204 });
    }
    if (one) {
      const f = files.get(one[1]!);
      return f ? json({ id: one[1], trashed: !!f.trashed }) : json({ error: 'not found' }, 404);
    }
    if (url.includes('/drive/v3/files?q=')) {
      const parent = /'([^']+)'/.exec(decodeURIComponent(url))![1];
      return json({ files: [...files].filter(([, f]) => f.parents.includes(parent!)).map(([id, f]) => ({ id, name: f.name })) });
    }
    if (method === 'POST') {
      const meta = JSON.parse(String(init.body)) as { name: string; parents?: string[]; mimeType: string };
      const id = `d${++n}`;
      files.set(id, { name: meta.name, parents: meta.parents ?? [], mime: meta.mimeType, size: 0 });
      return json({ id });
    }
    return json({ error: 'unexpected' }, 500);
  }) as typeof fetch;
  return { files, calls, fetcher };
}

test('a packed copy goes to the owner Drive: folders, the sealed file in pieces, the readable folder in step', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-drive-'));
  const requestFile = path.join(dataDir, 'backup-requested');
  let meta: string | undefined;
  const drive = fakeDrive();
  const backup = new DriveBackup({
    dataDir,
    requestFile,
    token: () => 'token',
    getMeta: () => meta,
    setMeta: (v) => (meta = v),
    agentName: () => 'Luna',
    lang: () => 'es',
    fetch: drive.fetcher,
    now: () => Date.parse('2026-12-31T03:20:00Z'),
  });

  const { code } = backup.enable();
  assert.ok(code, 'the first time, the recovery code is shown');
  assert.equal(backup.enable().code, null, 'never again for the same key');
  assert.equal((fs.statSync(path.join(dataDir, 'drive-backup.key')).mode & 0o777).toString(8), '600');
  backup.request();
  assert.deepEqual(JSON.parse(fs.readFileSync(requestFile, 'utf8')), { at: Date.parse('2026-12-31T03:20:00Z'), lang: 'es', agent: 'Luna' });
  assert.equal(backup.status().running, true);

  // What faro-backup-pack leaves: the sealed copy (20 MB: three pieces) and the readable folder.
  const ready = path.join(dataDir, 'backup-out', 'ready-2026-12-31-0320');
  fs.mkdirSync(path.join(ready, 'legible', 'Planes'), { recursive: true });
  fs.writeFileSync(path.join(ready, 'faro-copia-2026-12-31-0320.faro'), Buffer.alloc(20 * 1024 * 1024, 7));
  fs.writeFileSync(path.join(ready, 'legible', 'Planes', 'Notas.md'), '# Notas\n');
  await backup.poll();

  const status = backup.status();
  assert.equal(status.lastOk, true, status.lastError);
  assert.equal(status.running, false);
  assert.match(status.folderUrl, /^https:\/\/drive\.google\.com\/drive\/folders\//);
  assert.equal(fs.existsSync(ready), false, 'the local copy is removed once sent');
  const names = [...drive.files.values()].map((f) => f.name).sort();
  assert.deepEqual(names, ['Copias cifradas', 'Faro – Luna', 'Legible', 'Notas.md', 'Planes', 'faro-copia-2026-12-31-0320.faro']);
  assert.equal(drive.calls.filter((c) => c.startsWith('PUT https://upload.session/')).length, 4, 'three pieces of 8 MB for the copy + one for the note');

  // The next night, nothing changed in the readable folder: only the new sealed copy is sent.
  const again = path.join(dataDir, 'backup-out', 'ready-2027-01-01-0320');
  fs.mkdirSync(path.join(again, 'legible', 'Planes'), { recursive: true });
  fs.writeFileSync(path.join(again, 'faro-copia-2027-01-01-0320.faro'), Buffer.from('small'));
  fs.writeFileSync(path.join(again, 'legible', 'Planes', 'Notas.md'), '# Notas\n');
  const before = drive.calls.length;
  await backup.poll();
  const sent = drive.calls.slice(before).filter((c) => c.startsWith('PUT https://upload.session/'));
  assert.equal(sent.length, 1, 'the unchanged note is not sent again');
  assert.equal(backup.status().lastOk, true);
});

test('without Google the copy says why, and nothing is lost', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-drive-'));
  let meta: string | undefined;
  const backup = new DriveBackup({ dataDir, requestFile: path.join(dataDir, 'r'), token: () => null, getMeta: () => meta, setMeta: (v) => (meta = v), agentName: () => 'Luna', lang: () => 'es' });
  backup.enable();
  const ready = path.join(dataDir, 'backup-out', 'ready-x');
  fs.mkdirSync(ready, { recursive: true });
  fs.writeFileSync(path.join(ready, 'faro-copia-2026-12-31-0320.faro'), 'x');
  await backup.poll();
  assert.equal(backup.status().lastOk, false);
  assert.match(backup.status().lastError, /Google is not connected/);
  backup.tick();
  assert.equal(fs.existsSync(path.join(dataDir, 'r')), false, 'no nightly request without Google');
});

test('a copies folder it cannot read never throws (it restarted faro-core every 20 s and cut calls): said once in the log', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-drive-'));
  // Not readable as a folder (a file in its place stands in for the wrong owner: tests run as root).
  fs.writeFileSync(path.join(dataDir, 'backup-out'), 'not a folder');
  const lines: string[] = [];
  let meta: string | undefined;
  const backup = new DriveBackup({ dataDir, requestFile: path.join(dataDir, 'req'), token: () => 'token', getMeta: () => meta, setMeta: (v) => (meta = v), agentName: () => 'Luna', lang: () => 'es', fetch: fakeDrive().fetcher, log: (l) => lines.push(l) });
  await backup.poll();
  await backup.poll();
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /cannot read/);
});
