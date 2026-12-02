/**
 * The engine's pairing code is base64url JSON naming the address the app should use
 * ({ url, bootstrapToken, expiresAtMs }). Faro swaps in the phone's private address.
 */
export function withAddress(code: string, url: string): string {
  const prefix = /^oc-pair:\/\//.exec(code)?.[0] ?? '';
  const raw = code.slice(prefix.length);
  const padded = raw.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (raw.length % 4)) % 4);
  const data = JSON.parse(decodeURIComponent(escape(atob(padded)))) as Record<string, unknown>;
  if (typeof data.url !== 'string') throw new Error('unexpected pairing code');
  data.url = url;
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(data)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return prefix + encoded;
}
