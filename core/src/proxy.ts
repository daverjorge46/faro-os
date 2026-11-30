import http from 'node:http';
import type { Config } from './config.ts';

/**
 * Everything outside /faro/ belongs to the agent engine's own interface. A
 * signed-in browser reaches it through here, and only through here: the engine
 * listens on loopback and trusts the identity faro-core states in headers.
 */

/** Headers a browser could use to impersonate a proxy; always replaced or dropped. */
const SPOOFABLE = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-user', 'x-real-ip'];
const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer'];
/** The Faro layer on top of the engine's pages: root approvals, devices, updates. */
const OVERLAY_TAG = '<script src="/faro/overlay.js" defer></script>';
/**
 * Installed from a phone, the app is Faro, not the engine: the engine's manifest and home-screen
 * icon are replaced with Faro's, so the installed app has Faro's name and icon and opens with
 * the overlay. The engine's service worker and the rest of its head are left as they are.
 */
const INSTALL_TAGS =
  '<link rel="manifest" href="/faro/manifest.webmanifest">' +
  '<link rel="apple-touch-icon" href="/faro/icon-180.png">' +
  '<meta name="apple-mobile-web-app-capable" content="yes">';
const ENGINE_INSTALL_TAGS = /<link\b[^>]*\brel=["'](?:manifest|apple-touch-icon)["'][^>]*>/gi;

/** The engine's page with Faro's overlay and Faro's identity as an installable app. */
export function rewriteEnginePage(html: string): string {
  const tags = INSTALL_TAGS + OVERLAY_TAG;
  const page = html.replace(ENGINE_INSTALL_TAGS, '');
  return page.includes('</head>') ? page.replace('</head>', `${tags}</head>`) : page + tags;
}

export function identityHeaders(config: Config, clientIp: string, user = config.engineUser): Record<string, string> {
  const origin = new URL(config.origin);
  return {
    'x-forwarded-user': user,
    'x-forwarded-proto': origin.protocol === 'https:' ? 'https' : 'http',
    'x-forwarded-host': origin.host,
    'x-forwarded-for': clientIp,
  };
}

/** Our session cookie authorizes the browser to Faro; the engine has no business seeing it. */
function withoutCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  const kept = header
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(`${name}=`));
  return kept.length ? kept.join('; ') : undefined;
}

export function proxyToEngine(options: {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  config: Config;
  clientIp: string;
  cookieName: string;
  /** The engine identity this browser acts as. */
  user: string;
}): void {
  const { req, res, config } = options;
  const target = new URL(config.engineUrl.replace(/^ws/, 'http'));

  const headers: http.OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined || SPOOFABLE.includes(key) || HOP_BY_HOP.includes(key)) continue;
    headers[key] = value;
  }
  const cookie = withoutCookie(req.headers.cookie, options.cookieName);
  if (cookie) headers.cookie = cookie;
  else delete headers.cookie;
  // Pages get the Faro overlay injected, which needs them uncompressed; Caddy compresses again.
  headers['accept-encoding'] = 'identity';
  Object.assign(headers, identityHeaders(config, options.clientIp, options.user));

  const upstream = http.request(
    { host: target.hostname, port: target.port, method: req.method, path: req.url, headers },
    (answer) => {
      const outHeaders = { ...answer.headers };
      for (const key of HOP_BY_HOP) delete outHeaders[key];
      const isPage = (answer.headers['content-type'] ?? '').startsWith('text/html') && req.method !== 'HEAD';
      if (!isPage) {
        res.writeHead(answer.statusCode ?? 502, outHeaders);
        return void answer.pipe(res);
      }
      const chunks: Buffer[] = [];
      answer.on('data', (chunk: Buffer) => chunks.push(chunk));
      answer.on('end', () => {
        const html = rewriteEnginePage(Buffer.concat(chunks).toString('utf8'));
        const body = Buffer.from(html, 'utf8');
        delete outHeaders['content-length'];
        res.writeHead(answer.statusCode ?? 200, { ...outHeaders, 'content-length': body.length });
        res.end(body);
      });
      answer.on('error', () => res.destroy());
    },
  );
  upstream.on('error', () => {
    if (res.headersSent) return void res.destroy();
    res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '5' });
    res.end(
      '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Starting</title>' +
        '<body style="font:16px system-ui;background:#0b0f1a;color:#e9edf6;display:grid;place-items:center;height:100vh;margin:0">' +
        '<p>The agent is starting… / El agente está arrancando…</p>',
    );
  });
  req.pipe(upstream);
}
