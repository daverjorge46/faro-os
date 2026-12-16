// The shared browser, started when something needs it and stopped after a while unused.
//
// Chrome takes 0.6-0.9 GB of memory even with nothing open, in every Faro. This gate listens
// on the browser's usual address (127.0.0.1:9333, where the agent and faro-core look for it)
// and runs Chrome behind it on another port, only while it is used:
//   - opening a page, the agent attaching (/json/version) or any DevTools connection starts it;
//   - listing the tabs while it is off answers "no tabs" and does not start it (Faro asks
//     every few seconds while the agent works, to follow it to a page);
//   - after FARO_BROWSER_IDLE_MIN minutes (15 by default) with no DevTools traffic it stops.
//     Its profile (sign-ins, cookies) is on disk and is there again next time.
// The engine reconnects by itself when the browser it was attached to went away.
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';

const HOST = '127.0.0.1';
const PUBLIC_PORT = Number(process.env.FARO_BROWSER_PORT || 9333);
const CHROME_PORT = Number(process.env.FARO_BROWSER_INNER_PORT || 9334);
const IDLE_MS = Number(process.env.FARO_BROWSER_IDLE_MIN || 15) * 60_000;
const LAUNCHER = process.env.FARO_BROWSER_LAUNCHER || '/usr/local/bin/faro-browser';

let chrome = null;
let starting = null;
let lastUse = Date.now();
const log = (line) => console.log(`[browser-gate] ${line}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function listening() {
  return new Promise((resolve) => {
    const probe = net.connect(CHROME_PORT, HOST);
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => resolve(false));
  });
}

async function ensureChrome() {
  if (chrome && (await listening())) return;
  if (starting) return starting;
  starting = (async () => {
    if (!chrome) {
      log('starting Chrome');
      const child = spawn(LAUNCHER, [], { stdio: 'inherit', env: { ...process.env, FARO_BROWSER_PORT: String(CHROME_PORT) } });
      chrome = child;
      child.on('exit', (code, signal) => {
        log(`Chrome stopped (${signal ?? code})`);
        if (chrome === child) chrome = null;
      });
    }
    for (let i = 0; i < 200; i++) {
      if (await listening()) return;
      if (!chrome) throw new Error('Chrome is not available here');
      await sleep(150);
    }
    throw new Error('Chrome did not start in time');
  })().finally(() => {
    starting = null;
  });
  return starting;
}

function reply(socket, status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  socket.end(`HTTP/1.1 ${status}\r\nContent-Type: application/json; charset=UTF-8\r\nContent-Length: ${Buffer.byteLength(text)}\r\nConnection: close\r\n\r\n${text}`);
}

/** A plain DevTools HTTP request (/json/...): answered with Chrome's port changed to ours. */
function forwardHttp(socket, method, path) {
  const request = http.request({ host: HOST, port: CHROME_PORT, method, path }, (response) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8').split(`${HOST}:${CHROME_PORT}`).join(`${HOST}:${PUBLIC_PORT}`).split(`localhost:${CHROME_PORT}`).join(`localhost:${PUBLIC_PORT}`);
      reply(socket, `${response.statusCode} ${response.statusMessage || ''}`.trim(), body);
    });
  });
  request.on('error', () => reply(socket, '502 Bad Gateway', { error: 'The shared browser did not answer' }));
  request.end();
}

const server = net.createServer((socket) => {
  socket.on('error', () => undefined);
  let head = Buffer.alloc(0);
  const onData = async (chunk) => {
    head = Buffer.concat([head, chunk]);
    const text = head.toString('latin1');
    if (!text.includes('\r\n\r\n')) {
      if (head.length > 64 * 1024) socket.destroy();
      return;
    }
    socket.off('data', onData);
    socket.pause();
    const [method = 'GET', path = '/'] = text.slice(0, text.indexOf('\r\n')).split(' ');
    const upgrade = /\r\nupgrade:\s*websocket/i.test(text);
    const listing = !upgrade && method === 'GET' && /^\/json(\/list)?\/?(\?.*)?$/.test(path);
    // Following the agent to a page: no browser running means no tabs, and it stays off.
    if (listing && !chrome) return reply(socket, '200 OK', []);
    if (!listing) lastUse = Date.now();
    try {
      await ensureChrome();
    } catch (error) {
      return reply(socket, '503 Service Unavailable', { error: String(error.message || error) });
    }
    if (!upgrade) return forwardHttp(socket, method, path);
    // DevTools over WebSocket: piped as it is; traffic either way keeps the browser on.
    const upstream = net.connect(CHROME_PORT, HOST, () => {
      upstream.write(head);
      socket.resume();
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    const touch = () => {
      lastUse = Date.now();
    };
    socket.on('data', touch);
    upstream.on('data', touch);
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    upstream.on('close', () => socket.destroy());
  };
  socket.on('data', onData);
});

setInterval(() => {
  if (chrome && !starting && Date.now() - lastUse > IDLE_MS) {
    log(`unused for ${Math.round(IDLE_MS / 60_000)} min: stopping Chrome to free memory`);
    chrome.kill('SIGTERM');
  }
}, Math.min(30_000, Math.max(1_000, IDLE_MS / 2))).unref();

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    chrome?.kill('SIGTERM');
    process.exit(0);
  });
}

server.listen(PUBLIC_PORT, HOST, () => log(`listening on ${HOST}:${PUBLIC_PORT}; Chrome starts when needed (port ${CHROME_PORT}), stops after ${Math.round(IDLE_MS / 60_000)} min unused`));
