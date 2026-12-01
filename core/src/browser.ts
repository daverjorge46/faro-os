import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { RawData } from 'ws';
import type { Config } from './config.ts';

const MAX_FRAME_BYTES = 32 * 1024 * 1024;
const REVALIDATE_MS = 30_000;
/** Chrome names its pages with 32 hexadecimal characters. */
const TARGET_ID = /^[A-F0-9]{32}$/i;
export const BROWSER_CDP_PATH = '/faro/api/browser/cdp/';

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
}

export class BrowserUnavailable extends Error {}

/**
 * The browser the owner and the agent share: a Chrome on this server that only
 * listens on loopback. Faro lists its tabs, opens and closes them, and lets the
 * signed-in owner (and nobody else) see and drive one page at a time.
 */
export class SharedBrowser {
  private readonly config: Config;
  constructor(config: Config) {
    this.config = config;
  }

  private async devtools(pathname: string, method = 'GET'): Promise<Response> {
    try {
      return await fetch(`${this.config.browserCdpUrl.replace(/\/+$/, '')}${pathname}`, { method, signal: AbortSignal.timeout(5_000) });
    } catch {
      throw new BrowserUnavailable('The shared browser is not running');
    }
  }

  async tabs(): Promise<BrowserTab[]> {
    const response = await this.devtools('/json/list');
    const list = (await response.json()) as Array<{ id?: string; type?: string; title?: string; url?: string }>;
    return list
      .filter((t) => t.type === 'page' && typeof t.id === 'string' && TARGET_ID.test(t.id) && !String(t.url).startsWith('devtools://'))
      .map((t) => ({ id: t.id!, title: t.title ?? '', url: t.url ?? '' }));
  }

  async open(url: string): Promise<BrowserTab> {
    const response = await this.devtools(`/json/new?${encodeURI(url)}`, 'PUT');
    if (!response.ok) throw new BrowserUnavailable(`The shared browser did not open the page (${response.status})`);
    const tab = (await response.json()) as { id: string; title?: string; url?: string };
    return { id: tab.id, title: tab.title ?? '', url: tab.url ?? url };
  }

  async close(id: string): Promise<void> {
    if (!TARGET_ID.test(id)) return;
    await this.devtools(`/json/close/${id}`);
  }
}

/** Only web pages: no file://, chrome://, javascript: or data: through this door. */
export function browsableUrl(input: string): string | undefined {
  const text = input.trim();
  if (!text) return 'about:blank';
  if (text === 'about:blank') return text;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return undefined;
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
}

/**
 * Relays one page's DevTools connection to the owner's browser. Chrome accepts
 * DevTools connections only from this machine; faro-core checks the owner's
 * session and the site the request comes from, then connects on their behalf.
 */
export function attachBrowserBridge(options: { server: http.Server; config: Config; isOwner(req: http.IncomingMessage): boolean }): { close(): void } {
  const { server, config } = options;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://faro.invalid');
    if (!url.pathname.startsWith(BROWSER_CDP_PATH)) return;
    const id = url.pathname.slice(BROWSER_CDP_PATH.length);
    const refuse = (status: number, reason: string) => socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if (req.headers.origin !== config.origin) return refuse(403, 'Forbidden');
    if (!options.isOwner(req)) return refuse(401, 'Unauthorized');
    if (!TARGET_ID.test(id)) return refuse(404, 'Not Found');

    wss.handleUpgrade(req, socket, head, (client) => {
      const target = `${config.browserCdpUrl.replace(/^http/, 'ws').replace(/\/+$/, '')}/devtools/page/${id}`;
      // No Origin header: Chrome refuses DevTools connections from web origins it was not told about.
      const upstream = new WebSocket(target, { maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false });
      const queued: RawData[] = [];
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
      const revalidate = setInterval(() => {
        if (!options.isOwner(req)) shutdown(4401, 'session ended');
      }, REVALIDATE_MS);

      client.on('message', (data) => {
        if (upstream.readyState === WebSocket.OPEN) return upstream.send(data, { binary: false });
        if (queued.length >= 256) return shutdown(1013, 'browser not ready');
        queued.push(data);
      });
      upstream.on('open', () => {
        for (const frame of queued.splice(0)) upstream.send(frame, { binary: false });
      });
      upstream.on('message', (data) => {
        if (client.readyState === WebSocket.OPEN) client.send(data, { binary: false });
      });
      const relayClose = (code: number, reason: Buffer) => {
        const safe = code >= 1000 && code <= 4999 && ![1005, 1006, 1015].includes(code) ? code : 1011;
        shutdown(safe, reason.toString('utf8').slice(0, 120));
      };
      client.on('close', relayClose);
      upstream.on('close', relayClose);
      client.on('error', () => shutdown(1011, 'client error'));
      upstream.on('error', () => shutdown(1013, 'shared browser unavailable'));
    });
  });

  return {
    close() {
      for (const client of wss.clients) client.terminate();
      wss.close();
    },
  };
}
