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
import { createHash } from 'node:crypto';
import path from 'node:path';

const LISTEN = process.env.FARO_ROOT_LISTEN ?? '/run/faro-root/exec.sock';
const CORE_SOCKET = process.env.FARO_CORE_SOCKET ?? '/run/faro/core.sock';
const MAX_REQUEST_BYTES = 64 * 1024;
const CHILD_ENV = {
  PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
  HOME: '/root',
  LANG: 'C.UTF-8',
  DEBIAN_FRONTEND: 'noninteractive',
};

const MAX_FILE_BYTES = 16 * 1024 * 1024;

/**
 * The files a command uses that the agent could have written (not owned by root, or writable by
 * others): each one's SHA-256, so an "always allow" rule holds only while they stay as approved.
 * A file that cannot be read is fingerprinted as such, so it never matches a rule.
 */
function filesOf(argv, cwd) {
  const out = {};
  for (const part of argv) {
    if (!part || part.startsWith('-') || part.length > 4096) continue;
    // "--file=/x" style arguments count too.
    const value = part.includes('=') && !part.startsWith('/') ? part.slice(part.indexOf('=') + 1) : part;
    if (!value || (!value.startsWith('/') && !value.startsWith('.') && !value.includes('/'))) continue;
    const full = path.resolve(cwd, value);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    const agentCouldWrite = stat.uid !== 0 || (stat.mode & 0o022) !== 0;
    if (!agentCouldWrite) continue;
    if (stat.size > MAX_FILE_BYTES) {
      out[full] = '0'.repeat(64);
      continue;
    }
    try {
      out[full] = createHash('sha256').update(fs.readFileSync(full)).digest('hex');
    } catch {
      out[full] = '0'.repeat(64);
    }
    if (Object.keys(out).length >= 64) break;
  }
  return out;
}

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
    if (!Array.isArray(argv) || argv.length === 0 || !argv.every((part) => typeof part === 'string')) {
      send({ t: 'denied', reason: 'malformed request' });
      return socket.end();
    }
    const cwd = typeof request.cwd === 'string' && request.cwd.startsWith('/') && fs.existsSync(request.cwd) ? request.cwd : '/';

    let decision;
    let files = {};
    try {
      files = filesOf(argv, cwd);
      decision = await askCore('/request', { argv, cwd, files }, abort.signal);
    } catch {
      send({ t: 'denied', reason: 'Faro OS core is not reachable, so nobody can approve this' });
      return socket.end();
    }
    if (decision.allowed !== true) {
      send({ t: 'denied', reason: decision.reason ?? decision.error ?? 'denied' });
      return socket.end();
    }
    // What runs is what was approved: a file changed while the owner was deciding is refused.
    if (JSON.stringify(filesOf(argv, cwd)) !== JSON.stringify(files)) {
      send({ t: 'denied', reason: 'a file of the command changed after it was approved; ask again' });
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
