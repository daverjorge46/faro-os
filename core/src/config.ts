import path from 'node:path';

export interface Config {
  /** Address faro-core listens on. Loopback only: Caddy is the public face. */
  host: string;
  port: number;
  /** Public origin the shell is served from, e.g. https://faro.example.com */
  origin: string;
  /** WebAuthn relying-party id: the hostname of `origin`. */
  rpId: string;
  dataDir: string;
  /** Where the brain's agent skills are put for the engine to load. Empty: not exported. */
  agentSkillsDir: string;
  /** The skills every Faro OS ships with. */
  defaultSkillsDir: string;
  /** Where files the owner attaches in the chat are left for the agent to read. Empty when there is none. */
  agentInboxDir: string;
  /** Where faro-phone-build leaves the Faro Phone app, its log and its status. */
  phoneBuildDir: string;
  /** faro-stt's socket: speech to text on this server. */
  sttSocket: string;
  /** Built shell (PWA) directory served as static files. */
  shellDir: string;
  /** Loopback WebSocket URL of the agent engine gateway. */
  engineUrl: string;
  /** Chrome's DevTools endpoint for the browser the owner and the agent share (loopback only). */
  browserCdpUrl: string;
  /** Identity presented to the engine's trusted-proxy auth. */
  engineUser: string;
  /** Identity presented for members signed in with Google: fewer engine permissions than the owner. */
  engineMemberUser: string;
  /** Defaults used until the owner changes them during enrollment. */
  defaultSystemName: string;
  defaultAgentName: string;
  /** Unix socket where the faro-root daemon asks for decisions; null disables root access. */
  rootSocket: string | null;
  /** Written by the installer: which commit of which repository is installed. Null when unknown. */
  versionFile: string | null;
  /** Base URL of the GitHub API used to look for a newer commit. */
  updateApi: string;
  /** Flag file the root-owned update unit watches. Null when this install cannot update itself. */
  updateFlag: string | null;
  /** Who installs updates when this runs as a hosted container (for example "YoYoClaw"); null on a server of your own. */
  managedBy: string | null;
  /** Where the person gets a sign-in link from the host (https only), shown on the sign-in page. */
  managedUrl: string | null;
  /**
   * The one Faro Phone published for every Faro (signed once in CI), when this Faro does not
   * build its own: where to download it, its signing certificate's SHA-256 and its version.
   */
  phoneApp: { url: string; fingerprint: string; version: string | null; packageName: string } | null;
  /** Local development: plain http on localhost, relaxed cookie prefix. */
  dev: boolean;
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`Missing required setting ${key}`);
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const origin = required(env, 'FARO_ORIGIN').replace(/\/+$/, '');
  const url = new URL(origin);
  const dev = env.FARO_DEV === '1';
  if (url.protocol !== 'https:' && !dev) {
    throw new Error('FARO_ORIGIN must be https (set FARO_DEV=1 only for local development)');
  }
  const port = Number(env.FARO_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('FARO_PORT is not a valid port');
  return {
    host: env.FARO_HOST ?? '127.0.0.1',
    port,
    origin,
    rpId: url.hostname,
    dataDir: path.resolve(env.FARO_DATA_DIR ?? '/var/lib/faro'),
    agentSkillsDir: env.FARO_AGENT_SKILLS_DIR ? path.resolve(env.FARO_AGENT_SKILLS_DIR) : '',
    defaultSkillsDir: path.resolve(env.FARO_DEFAULT_SKILLS_DIR ?? '/opt/faro/skills'),
    sttSocket: env.FARO_STT_SOCKET ?? '/run/faro-stt/stt.sock',
    phoneBuildDir: path.resolve(env.FARO_PHONE_BUILD_DIR ?? '/var/lib/faro-build/out'),
    agentInboxDir: env.FARO_AGENT_INBOX_DIR ? path.resolve(env.FARO_AGENT_INBOX_DIR) : '',
    shellDir: path.resolve(env.FARO_SHELL_DIR ?? '/opt/faro/shell'),
    engineUrl: env.FARO_ENGINE_URL ?? 'ws://127.0.0.1:18789',
    browserCdpUrl: env.FARO_BROWSER_CDP_URL ?? 'http://127.0.0.1:9333',
    engineUser: env.FARO_ENGINE_USER ?? 'owner@faro.local',
    engineMemberUser: env.FARO_ENGINE_MEMBER_USER ?? 'member@faro.local',
    defaultSystemName: env.FARO_SYSTEM_NAME?.trim() || 'Faro',
    defaultAgentName: env.FARO_AGENT_NAME?.trim() || 'Lumen',
    rootSocket: env.FARO_ROOT_SOCKET?.trim() || (dev ? null : '/run/faro/core.sock'),
    versionFile: env.FARO_VERSION_FILE?.trim() || (dev ? null : '/opt/faro/VERSION'),
    updateApi: env.FARO_UPDATE_API?.trim().replace(/\/+$/, '') || 'https://api.github.com',
    updateFlag: env.FARO_UPDATE_FLAG?.trim() || (dev ? null : '/run/faro/update-requested'),
    managedBy: env.FARO_MANAGED_BY?.trim().slice(0, 40) || null,
    phoneApp: publishedPhoneApp(env),
    managedUrl: /^https:\/\/[^\s"'<>]+$/.test(env.FARO_MANAGED_URL?.trim() ?? '') ? env.FARO_MANAGED_URL!.trim() : null,
    dev,
  };
}

function publishedPhoneApp(env: NodeJS.ProcessEnv): Config['phoneApp'] {
  const url = env.FARO_PHONE_APP_URL?.trim() ?? '';
  const fingerprint = env.FARO_PHONE_APP_FINGERPRINT?.trim().toUpperCase() ?? '';
  if (!/^https:\/\/[^\s"'<>]+$/.test(url) || !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint)) return null;
  const version = env.FARO_PHONE_APP_VERSION?.trim() ?? '';
  const pkg = env.FARO_PHONE_APP_PACKAGE?.trim() ?? '';
  return { url, fingerprint, version: /^[0-9][0-9A-Za-z.+-]{0,30}$/.test(version) ? version : null, packageName: /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(pkg) ? pkg : 'os.faro.phone' };
}
