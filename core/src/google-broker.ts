/**
 * Connect with Google for a Faro run by a service (YoYoClaw): the service holds the Google
 * project, so its secret never enters the Faro. Google answers at the service's one address,
 * which sends the answer on to this Faro (the state names it), and the service adds its secret
 * when the Faro trades the answer, or its lasting permission, for an access token.
 */

import fs from 'node:fs';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface GoogleBroker {
  /** e.g. https://yoyo-claw.com/api/public/faro-google (no trailing slash). */
  url: string;
  /** This Faro's own key at the service (it opens nothing but this Faro's token trades). */
  token: string;
  /** The service's Google client ID (public). */
  clientId: string;
  /** This Faro's name at the service: the first label of its host. */
  slug: string;
}

/**
 * The host's values, from the file the container start wrote for the core alone (the key is
 * kept out of every process's environment), else from the environment (tests, a plain server).
 */
export function brokerValues(env: NodeJS.ProcessEnv, file = '/etc/faro/google-broker.env', read: (f: string) => string = (f) => fs.readFileSync(f, 'utf8')): NodeJS.ProcessEnv {
  try {
    const values: NodeJS.ProcessEnv = {};
    for (const line of read(file).split('\n')) {
      const at = line.indexOf('=');
      if (at > 0) values[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    return { ...env, ...values };
  } catch {
    return env;
  }
}

export function googleBrokerFrom(env: NodeJS.ProcessEnv, origin: string): GoogleBroker | null {
  const url = env.FARO_GOOGLE_BROKER?.trim().replace(/\/+$/, '') ?? '';
  const token = env.FARO_GOOGLE_BROKER_TOKEN?.trim() ?? '';
  const clientId = env.FARO_GOOGLE_CLIENT_ID?.trim() ?? '';
  if (!/^https:\/\/[^\s"'<>]+$/.test(url) || !token || !clientId) return null;
  let slug = '';
  try {
    slug = new URL(origin).hostname.split('.')[0] ?? '';
  } catch {
    return null;
  }
  return slug ? { url, token, clientId, slug } : null;
}

/** Where Google answers: the service's one address. */
export function brokerRedirect(broker: GoogleBroker): string {
  return `${broker.url}/callback`;
}

/** The state Google carries: the service reads the Faro's name before the '~'. */
export function brokerState(broker: GoogleBroker, flowId: string): string {
  return `${broker.slug}~${flowId}`;
}

/** The flow's own id inside a state (with or without the service's prefix). */
export function flowIdOf(state: string): string {
  const at = state.indexOf('~');
  return at >= 0 ? state.slice(at + 1) : state;
}

/**
 * A fetch that sends Google token trades to the service instead (without any secret), and
 * everything else on as it is.
 */
export function brokerFetch(broker: GoogleBroker, base: typeof fetch = fetch): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url !== TOKEN_URL) return base(input, init);
    const params = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')));
    delete params.client_secret;
    delete params.client_id;
    delete params.redirect_uri;
    return base(`${broker.url}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: broker.slug, token: broker.token, params }),
      signal: init?.signal ?? AbortSignal.timeout(20_000),
    });
  }) as typeof fetch;
}
