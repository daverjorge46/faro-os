#!/usr/bin/env node
/**
 * faro-root: the only part of Faro OS that runs as root.
 *
 * It accepts one command per connection from the agent account (via the
 * faro-sudo client), asks faro-core whether the owner allows it, and runs it
 * only on a yes. It decides nothing itself and has no dependencies, so the
 * privileged surface stays small enough to read in one sitting.
 */
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';

const LISTEN = process.env.FARO_ROOT_LISTEN ?? '/run/faro-root/exec.sock';
const CORE_SOCKET = process.env.FARO_CORE_SOCKET ?? '/run/faro/core.sock';
const MAX_REQUEST_BYTES = 64 * 1024;
const CHILD_ENV = {
  PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  HOME: '/root',
  LANG: 'C.UTF-8',
  DEBIAN_FRONTEND: 'noninteractive',
};

function askCore(path, body, signal) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { socketPath: CORE_SOCKET, path, method: 'POST', headers: { 'Content-Type': 'application/json' }, signal },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(text));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

function handle(socket) {
  const send = (frame) => socket.writable && socket.write(JSON.stringify(frame) + '\n');
  const abort = new AbortController();
  let child = null;
  let buffer = '';
  let started = false;

  socket.on('error', () => undefined);
  socket.on('close', () => {
    abort.abort();
    // The agent gave up on the command: stop it and everything it started.
    if (child?.pid && child.exitCode === null) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        /* already gone */
      }
    }
  });

  socket.on('data', (chunk) => {
    if (started) return;
    buffer += chunk.toString('utf8');
    if (buffer.length > MAX_REQUEST_BYTES) return socket.destroy();
    const newline = buffer.indexOf('\n');
    if (newline === -1) return;
    started = true;
    void run(buffer.slice(0, newline));
  });

  async function run(line) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      send({ t: 'denied', reason: 'malformed request' });
      return socket.end();
    }
    const { argv } = request;
    const cwd = typeof request.cwd === 'string' && request.cwd.startsWith('/') && fs.existsSync(request.cwd) ? request.cwd : '/';

    let decision;
    try {
      decision = await askCore('/request', { argv, cwd }, abort.signal);
    } catch {
      send({ t: 'denied', reason: 'Faro OS core is not reachable, so nobody can approve this' });
      return socket.end();
    }
    if (decision.allowed !== true) {
      send({ t: 'denied', reason: decision.reason ?? decision.error ?? 'denied' });
      return socket.end();
    }

    // No shell: argv is executed exactly as the owner saw it.
    child = spawn(argv[0], argv.slice(1), { cwd, env: CHILD_ENV, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    child.stdout.on('data', (data) => send({ t: 'out', d: data.toString('base64') }));
    child.stderr.on('data', (data) => send({ t: 'err', d: data.toString('base64') }));
    const finish = (code) => {
      send({ t: 'exit', code });
      socket.end();
      askCore('/result', { auditId: decision.auditId, exitCode: code }).catch(() => undefined);
    };
    child.on('error', (error) => {
      send({ t: 'err', d: Buffer.from(`faro-root: ${error.message}\n`).toString('base64') });
      finish(127);
    });
    child.on('close', (code, signal) => finish(code ?? (signal ? 128 : 1)));
  }
}

if (process.getuid?.() !== 0) console.warn('[faro-root] not running as root: commands will run as the current user');
fs.rmSync(LISTEN, { force: true });
net.createServer(handle).listen(LISTEN, () => {
  // Group ownership comes from the service's Group=; only that group may connect.
  fs.chmodSync(LISTEN, 0o660);
  console.log(`[faro-root] listening on ${LISTEN}`);
});
