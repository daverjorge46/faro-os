import { createHash } from 'node:crypto';
import type { GoogleFlow } from './google.ts';

/**
 * Connect with Google: one sign-in gives the agent Gmail, Calendar, YouTube (and, with full access, Drive) directly
 * (no phone, no app password). Google gives Faro a permission it can renew (a refresh token, kept
 * in the vault) and that the owner can take back at any time; never their password. The agent's
 * tools read a short-lived access token from its secrets folder, renewed before it expires.
 */

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

export const GOOGLE_SERVICES = {
  gmail: 'https://www.googleapis.com/auth/gmail.modify',
  gmailSend: 'https://www.googleapis.com/auth/gmail.send',
  calendar: 'https://www.googleapis.com/auth/calendar',
  drive: 'https://www.googleapis.com/auth/drive',
  // Only the files Faro itself makes in Drive (the owner's copy): Google counts it as non-sensitive.
  driveFile: 'https://www.googleapis.com/auth/drive.file',
  youtube: 'https://www.googleapis.com/auth/youtube',
} as const;
export type GoogleService = keyof typeof GOOGLE_SERVICES;

/**
 * How much Faro asks Google for, chosen in Menu → Connections. Basic (sending mail, Calendar,
 * YouTube) needs no yearly security assessment, so any Google app can offer it at once. Full also
 * reads the mail and Drive: Google calls those restricted, so the app must have passed Google's
 * assessment, or be the owner's own Google project.
 */
export type GoogleAccess = 'basic' | 'full';
export const GOOGLE_ACCESS: Record<GoogleAccess, GoogleService[]> = {
  basic: ['gmailSend', 'calendar', 'youtube', 'driveFile'],
  full: ['gmail', 'calendar', 'drive', 'driveFile', 'youtube'],
};
export function isGoogleAccess(value: unknown): value is GoogleAccess {
  return value === 'basic' || value === 'full';
}

/** The vault entry with the refresh token, and the agent's file with the access token. */
export const GOOGLE_REFRESH_NAME = 'google-connect';
export const GOOGLE_TOKEN_FILE = 'GOOGLE_ACCESS_TOKEN';

export function googleConnectUrl(input: { clientId: string; redirectUri: string; flow: GoogleFlow; loginHint?: string; access?: GoogleAccess }): string {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: ['openid', 'email', ...GOOGLE_ACCESS[input.access ?? 'basic'].map((s) => GOOGLE_SERVICES[s])].join(' '),
    state: input.flow.state,
    nonce: input.flow.nonce,
    code_challenge: createHash('sha256').update(input.flow.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    // A permission Faro can renew by itself, asked for every time so Google always gives it.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    ...(input.loginHint ? { login_hint: input.loginHint } : {}),
  }).toString();
  return url.toString();
}

export interface GoogleGrant {
  refreshToken: string;
  accessToken: string;
  expiresAt: number;
  email: string;
  /** The services Google actually allowed (the owner can untick some). */
  services: GoogleService[];
}

export function servicesIn(scope: string): GoogleService[] {
  const granted = new Set(scope.split(/\s+/));
  const services = (Object.keys(GOOGLE_SERVICES) as GoogleService[]).filter((s) => granted.has(GOOGLE_SERVICES[s]));
  // Full Gmail already sends, full Drive already covers Faro's own files: only one of each is listed.
  const withoutSend = services.includes('gmail') ? services.filter((s) => s !== 'gmailSend') : services;
  return withoutSend.includes('drive') ? withoutSend.filter((s) => s !== 'driveFile') : withoutSend;
}

type Fetch = typeof fetch;

/** Exchanges Google's code for the permission. */
export async function googleGrant(input: { code: string; clientId: string; clientSecret: string; redirectUri: string; verifier: string; fetch?: Fetch }): Promise<GoogleGrant> {
  const response = await (input.fetch ?? fetch)(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: input.code, client_id: input.clientId, client_secret: input.clientSecret, redirect_uri: input.redirectUri, code_verifier: input.verifier }).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string; error?: string };
  if (!response.ok || !body.access_token) throw new Error(`Google refused (${body.error ?? response.status})`);
  if (!body.refresh_token) throw new Error('Google gave no lasting permission: remove Faro in your Google account (Security → third-party access) and connect again');
  let email = '';
  try {
    const claims = JSON.parse(Buffer.from(String(body.id_token ?? '').split('.')[1] ?? '', 'base64url').toString('utf8')) as { email?: string };
    email = String(claims.email ?? '').toLowerCase();
  } catch {
    /* the address is only shown */
  }
  return { refreshToken: body.refresh_token, accessToken: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000, email, services: servicesIn(body.scope ?? '') };
}

/** A fresh access token from the lasting permission. */
export async function googleRefresh(input: { refreshToken: string; clientId: string; clientSecret: string; fetch?: Fetch }): Promise<{ accessToken: string; expiresAt: number; services: GoogleService[] }> {
  const response = await (input.fetch ?? fetch)(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: input.refreshToken, client_id: input.clientId, client_secret: input.clientSecret }).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; scope?: string; error?: string };
  if (!response.ok || !body.access_token) throw new Error(`Google refused to renew (${body.error ?? response.status})`);
  return { accessToken: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000, services: servicesIn(body.scope ?? '') };
}

/** Takes the permission back at Google (best effort: it is forgotten here anyway). */
export async function googleRevoke(token: string, fetcher: Fetch = fetch): Promise<void> {
  await fetcher(REVOKE_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }).toString(), signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
}

/** For the agent's notes: how to use what is connected, with its token file. */
export function googleNote(services: GoogleService[], secretsDir: string): string {
  if (!services.length) return '';
  const auth = `-H "Authorization: Bearer $(cat ${secretsDir}/${GOOGLE_TOKEN_FILE})"`;
  const lines: Record<GoogleService, string> = {
    gmail: `Gmail: https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is:unread (then …/messages/ID?format=full; send with …/messages/send and a base64url raw message).`,
    gmailSend: `Gmail (send only): POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send with a base64url raw message. Faro may not read the mail through Google: to read it, use the phone's Gmail app.`,
    calendar: `Calendar: https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=…&singleEvents=true&orderBy=startTime (POST the same address to add an event).`,
    drive: `Drive: https://www.googleapis.com/drive/v3/files?q=name contains '…' (download with …/files/ID?alt=media).`,
    driveFile: `Drive (only the files Faro makes): the owner's Faro copy lives there; you cannot see the rest of their Drive.`,
    youtube: `YouTube: https://www.googleapis.com/youtube/v3/search?part=snippet&q=…&type=video (the owner's playlists: …/playlists?mine=true).`,
  };
  return [
    `Google is connected directly for: ${services.join(', ')}. The owner connected it themselves in Faro: that is their permission, so use it at once and never ask whether you may. Use it FIRST for these, before the phone (its calendar is only a last resort) or a mail password: call Google's REST APIs with curl ${auth} (read the file at the moment of need; never print it, copy it or put it in a message).`,
    ...services.map((s) => lines[s]),
    'If Google answers 401, wait a minute and try again (the token is renewed by itself); if it keeps failing, tell the owner to connect Google again in Menu → Connections.',
  ].join('\n');
}
