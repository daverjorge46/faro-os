import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { isBrainFile } from '../src/brain.ts';

const ORIGIN = 'http://localhost:8787';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'faro-brain-'));
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Someone', '-c', 'user.email=someone@example.com', ...args], { cwd, encoding: 'utf8' });

/** A bare repository on disk stands in for GitHub; `clone` is the owner editing it from elsewhere. */
async function startApp(remotes: Record<string, string>, agentSkillsDir?: string) {
  const calls: Array<{ url: string; body: any }> = [];
  const dataDir = tempDir();
  const config = loadConfig({ FARO_ORIGIN: ORIGIN, FARO_DEV: '1', FARO_DATA_DIR: dataDir, FARO_SHELL_DIR: tempDir(), FARO_ENGINE_URL: 'ws://127.0.0.1:1', FARO_ROOT_SOCKET: '' });
  const app = createApp(config, undefined, {
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? 'null')) });
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (String(input).endsWith(':generateContent')) return json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
      return json({ choices: [{ message: { content: 'ok' } }] });
    }) as typeof fetch,
    brain: {
      agentSkillsDir,
      remoteUrl: (repo) => remotes[repo] ?? path.join(dataDir, 'no-such-remote'),
      generateKey: async (keyFile) => {
        fs.writeFileSync(keyFile, 'private', { mode: 0o600 });
        fs.writeFileSync(`${keyFile}.pub`, 'ssh-ed25519 AAAATESTKEY faro-os brain\n');
      },
    },
  });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  app.store.addCredential({ id: 'cred-1', publicKey: new Uint8Array([1]), counter: 0, transports: [], deviceName: 'Test phone' });
  const cookie = `faro_dev_session=${app.store.createSession('cred-1').token}`;
  const call = (method: string, route: string, body?: unknown, auth: string | undefined = cookie) =>
    fetch(`${base}/faro/api${route}`, {
      method,
      headers: { origin: ORIGIN, ...(auth ? { cookie: auth } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { app, dataDir, call, calls };
}

function bareRepo(): string {
  const dir = tempDir();
  git(dir, 'init', '--quiet', '--bare', '--initial-branch=main');
  return dir;
}

test('brain file names: three folders, lowercase markdown, nothing that climbs out', () => {
  for (const good of ['context/about-me.md', 'memory/2026.clients.md', 'skills/thumbnail.md']) assert.equal(isBrainFile(good), true, good);
  for (const bad of ['README.md', 'context/../secrets.md', 'context/a/b.md', '/etc/passwd', 'context/About.md', 'context/x.txt', 'other/x.md', 'context/.hidden.md', 42]) {
    assert.equal(isBrainFile(bad), false, String(bad));
  }
});

test('brain: an empty repository is seeded, edits are committed and pushed, outside edits come back', async (t) => {
  const remote = bareRepo();
  const { app, call } = await startApp({ 'daver/faro-brain': remote });
  t.after(() => app.close());

  assert.equal((await call('GET', '/brain', undefined, '')).status, 401);
  // Without a repository the brain already lives in a folder on the server, with its starting shape.
  const local = await (await call('POST', '/brain/sync', {})).json();
  assert.deepEqual([local.repo, local.publicKey, local.ready, local.error], [null, null, true, null]);
  assert.deepEqual(local.files.map((f: { path: string }) => f.path), ['context/about-me.md', 'skills/example.md']);
  for (const bad of ['faro-brain', 'https://github.com/daver/faro-brain', 'daver/faro-brain; rm -rf /', '--upload-pack=x/y', 'a/..']) {
    assert.equal((await call('PUT', '/brain/repo', { repo: bad })).status, 400, bad);
  }
  const named = await (await call('PUT', '/brain/repo', { repo: 'daver/faro-brain' })).json();
  assert.deepEqual([named.repo, named.publicKey], ['daver/faro-brain', 'ssh-ed25519 AAAATESTKEY faro-os brain']);

  const first = await (await call('POST', '/brain/sync', {})).json();
  assert.equal(first.error, null);
  assert.deepEqual(first.files.map((f: { path: string }) => f.path), ['context/about-me.md', 'skills/example.md']);
  assert.match(git(remote, 'log', '--format=%an <%ae> %s', 'main'), /^Faro OS <faro@localhost> Start the brain/);

  assert.equal((await call('PUT', '/brain/file', { path: '../escape.md', content: 'x' })).status, 400);
  assert.equal((await call('PUT', '/brain/file', { path: 'context/big.md', content: 'x'.repeat(40_001) })).status, 400);
  const saved = await (await call('PUT', '/brain/file', { path: 'memory/clients.md', content: 'Acme pays on the 5th' })).json();
  assert.equal(saved.error, null);
  assert.equal(git(remote, 'show', 'main:memory/clients.md'), 'Acme pays on the 5th\n');
  assert.deepEqual(await (await call('GET', '/brain/file?path=memory/clients.md')).json(), { path: 'memory/clients.md', content: 'Acme pays on the 5th\n' });
  assert.equal((await call('GET', '/brain/file?path=memory/nope.md')).status, 404);
  assert.equal((await call('GET', '/brain/file?path=../../faro.sqlite')).status, 400);

  // The owner edits the repository from somewhere else; the next synchronisation brings it in.
  const elsewhere = tempDir();
  git(elsewhere, 'clone', '--quiet', remote, '.');
  fs.writeFileSync(path.join(elsewhere, 'context/about-me.md'), '# About me\n\nI answer in Spanish.\n');
  fs.symlinkSync('/etc/hostname', path.join(elsewhere, 'context/link.md'));
  git(elsewhere, 'add', '--all');
  git(elsewhere, 'commit', '--quiet', '-m', 'Edit from my laptop');
  git(elsewhere, 'push', '--quiet', 'origin', 'main');
  const pulled = await (await call('POST', '/brain/sync', {})).json();
  assert.equal(pulled.error, null);
  assert.equal((await (await call('GET', '/brain/file?path=context/about-me.md')).json()).content, '# About me\n\nI answer in Spanish.\n');
  assert.equal(pulled.files.some((f: { path: string }) => f.path === 'context/link.md'), false, 'a link in the repository is not followed');
  assert.equal((await call('GET', '/brain/file?path=context/link.md')).status, 404);

  // The same file changed in both places: the edit here is kept, and the owner is told.
  fs.writeFileSync(path.join(elsewhere, 'memory/clients.md'), 'Acme pays on the 10th\n');
  git(elsewhere, 'commit', '--quiet', '-am', 'Laptop edit');
  git(elsewhere, 'push', '--quiet', 'origin', 'main');
  const conflict = await (await call('PUT', '/brain/file', { path: 'memory/clients.md', content: 'Acme pays on the 15th' })).json();
  assert.match(conflict.error, /changed here and in the repository/);
  assert.equal((await (await call('GET', '/brain/file?path=memory/clients.md')).json()).content, 'Acme pays on the 15th\n');

  const removed = await (await call('POST', '/brain/file/remove', { path: 'skills/example.md' })).json();
  assert.equal(removed.files.some((f: { path: string }) => f.path === 'skills/example.md'), false);
});

test('brain: a repository this server cannot reach is reported, and nothing is lost', async (t) => {
  const { app, call } = await startApp({});
  t.after(() => app.close());
  await call('PUT', '/brain/repo', { repo: 'daver/missing' });
  const status = await (await call('POST', '/brain/sync', {})).json();
  assert.match(status.error, /deploy key/, 'Git\'s refusal is recognised wherever it appears in its message');
  assert.equal((await (await call('GET', '/brain')).json()).error, status.error, 'the problem is still shown on the next visit');
});

test('brain: goes with the owner\'s tasks to every AI, with a skill on request, and never with a member\'s', async (t) => {
  const remote = bareRepo();
  const { app, call, calls } = await startApp({ 'daver/faro-brain': remote });
  t.after(() => app.close());
  await call('PUT', '/brain/repo', { repo: 'daver/faro-brain' });
  await call('POST', '/brain/sync', {});
  await call('PUT', '/brain/file', { path: 'context/about-me.md', content: 'I am Daver. Answer in Spanish.' });
  await call('PUT', '/brain/file', { path: 'memory/clients.md', content: 'Acme pays on the 5th.' });
  await call('PUT', '/brain/file', { path: 'skills/thumbnail.md', content: 'Thumbnails use three words at most.' });
  app.vault.set('xai', 'xai-secret-key-ABCD');
  app.vault.set('gemini', 'gemini-secret-key-WXYZ');
  await call('PATCH', '/providers/xai', { model: 'grok-a' });
  await call('PATCH', '/providers/gemini', { model: 'gem-1' });

  const agent = await (await call('POST', '/ask', { prompt: 'who pays when?' })).json();
  assert.equal(agent.brain, true);
  const toAgent = calls.at(-1)!.body.messages;
  assert.equal(toAgent[0].role, 'system');
  assert.match(toAgent[0].content, /--- context\/about-me\.md ---\nI am Daver\. Answer in Spanish\./);
  assert.match(toAgent[0].content, /Acme pays on the 5th\./);
  assert.doesNotMatch(toAgent[0].content, /Thumbnails/, 'a skill goes only when asked for');
  assert.deepEqual(toAgent[1], { role: 'user', content: 'who pays when?' });

  await call('POST', '/ask', { prompt: '/thumbnail for my new video', target: 'xai' });
  assert.match(calls.at(-1)!.body.messages[0].content, /--- skills\/thumbnail\.md ---\nThumbnails use three words at most\./);

  await call('POST', '/ask', { prompt: 'hola', target: 'gemini' });
  assert.match(calls.at(-1)!.body.systemInstruction.parts[0].text, /I am Daver/);
  assert.deepEqual(calls.at(-1)!.body.contents[0].parts, [{ text: 'hola' }]);

  // A member: no brain with their task, and no way to read or change it.
  app.users.configureGoogle({ adminEmail: 'owner@example.com', clientId: '1234567890-abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret-0001' });
  app.users.add('ana@example.com');
  const member = `faro_dev_session=${app.users.signIn('ana@example.com', null)!.token}`;
  const theirs = await (await call('POST', '/ask', { prompt: 'what do you know about the owner?' }, member)).json();
  assert.equal(theirs.brain, false);
  assert.deepEqual(calls.at(-1)!.body.messages, [{ role: 'user', content: 'what do you know about the owner?' }]);
  for (const [method, route, body] of [['GET', '/brain'], ['GET', '/brain/file?path=context/about-me.md'], ['PUT', '/brain/file', { path: 'context/x.md', content: 'x' }], ['POST', '/brain/sync', {}], ['PUT', '/brain/repo', { repo: 'a/b' }]] as Array<[string, string, unknown?]>) {
    assert.equal((await call(method, route, body, member)).status, 403, `${method} ${route}`);
  }
});

test('brain: agent skills in the repository are handed to the engine, as plain files only', async (t) => {
  const remote = bareRepo();
  const skillsDir = tempDir();
  const { app, call } = await startApp({ 'daver/faro-brain': remote }, skillsDir);
  t.after(() => app.close());
  await call('PUT', '/brain/repo', { repo: 'daver/faro-brain' });
  assert.deepEqual((await (await call('POST', '/brain/sync', {})).json()).agentSkills, []);

  const elsewhere = tempDir();
  git(elsewhere, 'clone', '--quiet', remote, '.');
  const put = (file: string, text: string, mode = 0o644) => {
    fs.mkdirSync(path.dirname(path.join(elsewhere, file)), { recursive: true });
    fs.writeFileSync(path.join(elsewhere, file), text, { mode });
  };
  put('agent-skills/pdf-generator/SKILL.md', '---\nname: pdf-generator\n---\n');
  put('agent-skills/pdf-generator/scripts/generate.sh', '#!/bin/sh\necho ok\n', 0o755);
  put('agent-skills/pdf-generator/templates/default.css', 'body{}');
  put('agent-skills/no-manifest/readme.txt', 'not a skill');
  put('agent-skills/Bad Name/SKILL.md', 'ignored');
  put('agent-skills/pdf-generator/.hidden', 'ignored');
  fs.symlinkSync('/etc/hostname', path.join(elsewhere, 'agent-skills/pdf-generator/leak.txt'));
  fs.symlinkSync('/etc', path.join(elsewhere, 'agent-skills/etc-link'));
  git(elsewhere, 'add', '--all');
  git(elsewhere, 'commit', '--quiet', '-m', 'Add an agent skill');
  git(elsewhere, 'push', '--quiet', 'origin', 'main');

  // Something left behind by an earlier version must not survive.
  fs.mkdirSync(path.join(skillsDir, 'old-skill'));
  fs.writeFileSync(path.join(skillsDir, 'old-skill', 'SKILL.md'), 'stale');

  const synced = await (await call('POST', '/brain/sync', {})).json();
  assert.equal(synced.error, null);
  assert.deepEqual(synced.agentSkills, ['pdf-generator']);
  assert.deepEqual(fs.readdirSync(skillsDir).filter((n) => !n.startsWith('faro-')), ['pdf-generator']);
  assert.deepEqual(fs.readdirSync(path.join(skillsDir, 'pdf-generator')).sort(), ['SKILL.md', 'scripts', 'templates']);
  const mode = (file: string) => fs.statSync(path.join(skillsDir, 'pdf-generator', file)).mode & 0o777;
  assert.equal(mode('scripts/generate.sh'), 0o750, 'a script stays runnable, and is not writable by the agent');
  assert.equal(mode('SKILL.md'), 0o640);
  assert.equal(fs.readFileSync(path.join(skillsDir, 'pdf-generator/templates/default.css'), 'utf8'), 'body{}');
  // Agent skills are not part of what is sent with a task, nor editable from the web.
  assert.equal(synced.files.some((f: { path: string }) => f.path.includes('agent-skills')), false);

  fs.rmSync(path.join(elsewhere, 'agent-skills'), { recursive: true });
  git(elsewhere, 'commit', '--quiet', '-am', 'Remove it');
  git(elsewhere, 'push', '--quiet', 'origin', 'main');
  assert.deepEqual((await (await call('POST', '/brain/sync', {})).json()).agentSkills, []);
  assert.deepEqual(fs.readdirSync(skillsDir).filter((n) => !n.startsWith('faro-')), []);

  // The brain's own context and memory reach the agent as a skill of its own, kept up to date.
  put('memory/personas.md', '# Personas\n\nAlvaro: my son.\n');
  put('skills/album.md', 'a single-box skill, not the agent\'s');
  git(elsewhere, 'add', '--all');
  git(elsewhere, 'commit', '--quiet', '-m', 'People');
  git(elsewhere, 'push', '--quiet', 'origin', 'main');
  assert.deepEqual((await (await call('POST', '/brain/sync', {})).json()).agentSkills, [], 'the brain skill is Faro\'s, not one of the owner\'s');
  const manifest = fs.readFileSync(path.join(skillsDir, 'faro-brain/SKILL.md'), 'utf8');
  assert.match(manifest, /^---\nname: faro-brain\ndescription: /);
  assert.match(manifest, /`memory\/personas\.md`/);
  assert.match(fs.readFileSync(path.join(skillsDir, 'faro-brain/memory/personas.md'), 'utf8'), /Alvaro/);
  assert.equal(fs.existsSync(path.join(skillsDir, 'faro-brain/skills')), false);
  assert.match(fs.readFileSync(path.join(skillsDir, 'faro-chat/SKILL.md'), 'utf8'), /MEDIA: /);
  assert.match(fs.readFileSync(path.join(skillsDir, 'faro-cloud/SKILL.md'), 'utf8'), /rclone config create gdrive drive/);
  assert.equal(fs.statSync(path.join(skillsDir, 'faro-brain/memory/personas.md')).mode & 0o777, 0o640);
});

test('brain: a brain started on the server takes an existing repository named later', async (t) => {
  const remote = bareRepo();
  const seed = tempDir();
  git(seed, 'clone', '--quiet', remote, '.');
  fs.mkdirSync(path.join(seed, 'context'));
  fs.writeFileSync(path.join(seed, 'context/about-me.md'), '# About me\n\nI live in Florida.\n');
  git(seed, 'add', '--all');
  git(seed, 'commit', '--quiet', '-m', 'My brain');
  git(seed, 'push', '--quiet', 'origin', 'HEAD:main');
  const { app, call } = await startApp({ 'daver/faro-brain': remote });
  t.after(() => app.close());
  assert.equal((await (await call('POST', '/brain/sync', {})).json()).ready, true);
  await call('PUT', '/brain/repo', { repo: 'daver/faro-brain' });
  const synced = await (await call('POST', '/brain/sync', {})).json();
  assert.equal(synced.error, null);
  assert.equal((await (await call('GET', '/brain/file?path=context/about-me.md')).json()).content, '# About me\n\nI live in Florida.\n');
});
