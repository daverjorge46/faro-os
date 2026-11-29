import { createHash, randomBytes } from 'node:crypto';
import { normalizeEmail } from './users.ts';

/**
 * Sign in with Google: the OpenID Connect authorization-code flow with PKCE.
 *
 * The ID token is taken straight from Google's token endpoint over TLS, in
 * exchange for a code and our client secret. OpenID Connect Core (3.1.3.7)
 * allows relying on that channel instead of checking the token's signature;
 * the claims are still checked: issuer, audience, expiry, nonce, and that
 * Google has verified the address.
 */

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

export interface GoogleFlow {
  state: string;
  nonce: string;
  verifier: string;
}

export function newGoogleFlow(): GoogleFlow {
  const random = () => randomBytes(32).toString('base64url');
  return { state: random(), nonce: random(), verifier: random() };
}

export function googleAuthUrl(input: { clientId: string; redirectUri: string; flow: GoogleFlow }): string {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: input.flow.state,
    nonce: input.flow.nonce,
    code_challenge: createHash('sha256').update(input.flow.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return url.toString();
}

export class GoogleError extends Error {}

/** Exchanges the code and returns the verified address, or throws GoogleError. */
export async function googleIdentity(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  flow: GoogleFlow;
  fetch: typeof fetch;
  now?: number;
}): Promise<{ email: string; name: string | null }> {
  let response: Response;
  try {
    response = await input.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        client_id: input.clientId,
        client_secret: input.clientSecret,
        redirect_uri: input.redirectUri,
        code_verifier: input.flow.verifier,
      }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new GoogleError('Google could not be reached');
  }
  if (!response.ok) throw new GoogleError(`Google refused the sign-in (${response.status})`);
  let claims: Record<string, unknown>;
  try {
    const { id_token: idToken } = (await response.json()) as { id_token?: unknown };
    if (typeof idToken !== 'string') throw new Error('no id_token');
    claims = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new GoogleError('Google sent an answer that could not be read');
  }
  const now = Math.floor((input.now ?? Date.now()) / 1000);
  if (typeof claims.iss !== 'string' || !ISSUERS.includes(claims.iss)) throw new GoogleError('The sign-in did not come from Google');
  if (claims.aud !== input.clientId) throw new GoogleError('The sign-in was issued for another application');
  if (typeof claims.exp !== 'number' || claims.exp <= now) throw new GoogleError('The sign-in expired');
  if (claims.nonce !== input.flow.nonce) throw new GoogleError('The sign-in does not belong to this attempt');
  if (claims.email_verified !== true) throw new GoogleError('Google has not verified that address');
  const email = normalizeEmail(claims.email);
  if (!email) throw new GoogleError('Google did not return an address');
  const name = typeof claims.name === 'string' ? claims.name.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 80) || null : null;
  return { email, name };
}
