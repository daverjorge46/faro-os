import type http from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { RawData } from 'ws';
import type { Config } from './config.ts';
import { identityHeaders } from './proxy.ts';

const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const MAX_QUEUED_FRAMES = 256;
const REVALIDATE_MS = 30_000;
/** RFC 5737 documentation address, used only in dev where the browser is on loopback. */
const DEV_CLIENT_IP = '192.0.2.1';

export interface BridgeOptions {
  server: http.Server;
  config: Config;
  clientIp(req: http.IncomingMessage): string;
  /** The engine identity this browser acts as, or undefined when it is not signed in. */
  identityFor(req: http.IncomingMessage): string | undefined;
  /**
   * The engine identity a phone's private address stands for (the owner), or undefined when
   * phones are off or the key is not one the owner handed out.
   */
  phoneIdentity?(key: string): string | undefined;
}

/** A phone's private address: the OpenClaw app reaches the engine only through one of these. */
export const PHONE_PATH = '/faro-phone/';

/** Native apps open at most this many connections per address per minute. */
const DEVICE_UPGRADES_PER_MINUTE = 20;

function isLoopback(ip: string): boolean {
  return ip === '::1' || ip.startsWith('127.') || ip.startsWith('::ffff:127.');
}

function refuse(socket: Duplex, status: number, reason: string): void {
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function clientIpFor(config: Config, ip: string): string {
  return config.dev && isLoopback(ip) ? DEV_CLIENT_IP : ip;
}

/**
 * WebSockets between a signed-in browser and the agent engine.
 *
 * The engine listens on loopback in trusted-proxy mode and never sees the
 * internet. faro-core is that trusted proxy: it checks the passkey session on
 * the upgrade and only then opens the upstream connection, stating the owner
 * identity in headers the browser cannot set. No engine credential ever
 * reaches the browser. Every path outside /faro/ is relayed as is.
 */
export function attachEngineBridge(options: BridgeOptions): { close(): void } {
  const { server, config } = options;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false });
  const deviceAttempts = new Map<string, number[]>();
  const allowDevice = (ip: string) => {
    const now = Date.now();
    const recent = (deviceAttempts.get(ip) ?? []).filter((at) => now - at < 60_000);
    recent.push(now);
    deviceAttempts.set(ip, recent);
    if (deviceAttempts.size > 5000) deviceAttempts.clear();
    return recent.length <= DEVICE_UPGRADES_PER_MINUTE;
  };

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://faro.invalid');
    // The shared browser's page connections are relayed by their own bridge.
    if (url.pathname.startsWith('/faro/api/browser/cdp/')) return;
    // Faro Phone talks to Faro itself (phone.ts), never to the engine.
    if (url.pathname.startsWith('/faro-phone-app/')) return;
    if (url.pathname.startsWith('/faro/')) return refuse(socket, 404, 'Not Found');
    // A phone (the engine's OpenClaw app) has no Faro session. Faro gave it a private address
    // with a key in its pairing code; that key stands for the owner, as a session would, and the
    // engine still checks the phone's own signed device identity and pairing.
    const phoneKey = url.pathname.startsWith(PHONE_PATH) ? url.pathname.slice(PHONE_PATH.length) : undefined;
    if (phoneKey !== undefined && !allowDevice(clientIpFor(config, options.clientIp(req)))) return refuse(socket, 429, 'Too Many Requests');
    const user = phoneKey !== undefined ? options.phoneIdentity?.(phoneKey) : req.headers.origin === config.origin ? options.identityFor(req) : undefined;
    if (!user) {
      if (phoneKey !== undefined) return refuse(socket, 401, 'Unauthorized');
      // Browsers always send Origin on WebSocket upgrades; this blocks cross-site hijacking.
      if (req.headers.origin !== config.origin) return refuse(socket, 403, 'Forbidden');
      return refuse(socket, 401, 'Unauthorized');
    }

    const protocols = (req.headers['sec-websocket-protocol'] ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);

    wss.handleUpgrade(req, socket, head, (client) => {
      // A phone's address leads to the engine's own front door; the key stays with Faro.
      const target = `${config.engineUrl.replace(/\/+$/, '')}${phoneKey !== undefined ? '/' : url.pathname}${url.search}`;
      const upstream = new WebSocket(target, protocols, {
        maxPayload: MAX_FRAME_BYTES,
        perMessageDeflate: false,
        // A native app: the same forwarding facts, but no user. The engine authenticates it by its pairing.
        headers: { origin: config.origin, ...identityHeaders(config, clientIpFor(config, options.clientIp(req)), user) },
      });

      const queued: Array<{ data: RawData; binary: boolean }> = [];
      let closed = false;
      const shutdown = (code: number, reason: string) => {
        if (closed) return;
        closed = true;
        clearInterval(revalidate);
        for (const peer of [client, upstream]) {
          if (peer.readyState === WebSocket.OPEN) peer.close(code, reason);
          else peer.terminate();
        }
      };
      // A revoked device must lose its live connection, not just its next one.
      const revalidate = setInterval(() => {
        // Also when the role changed: the connection was opened with the old identity.
        const still = phoneKey !== undefined ? options.phoneIdentity?.(phoneKey) : options.identityFor(req);
        if (still !== user) shutdown(4401, 'session ended');
      }, REVALIDATE_MS);

      client.on('message', (data, binary) => {
        if (upstream.readyState === WebSocket.OPEN) return upstream.send(data, { binary });
        if (queued.length >= MAX_QUEUED_FRAMES) return shutdown(1013, 'engine not ready');
        queued.push({ data, binary });
      });
      upstream.on('open', () => {
        for (const frame of queued.splice(0)) upstream.send(frame.data, { binary: frame.binary });
      });
      upstream.on('message', (data, binary) => {
        if (client.readyState === WebSocket.OPEN) client.send(data, { binary });
      });

      const relayClose = (code: number, reason: Buffer) => {
        // 1005/1006/1015 are reserved and may not be sent in a close frame.
        const safe = code >= 1000 && code <= 4999 && ![1005, 1006, 1015].includes(code) ? code : 1011;
        shutdown(safe, reason.toString('utf8').slice(0, 120));
      };
      client.on('close', relayClose);
      upstream.on('close', relayClose);
      client.on('error', () => shutdown(1011, 'client error'));
      upstream.on('error', () => shutdown(1013, 'agent engine unavailable'));
    });
  });

  return {
    close() {
      for (const client of wss.clients) client.terminate();
      wss.close();
    },
  };
}
