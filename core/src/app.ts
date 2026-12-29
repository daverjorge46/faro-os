import { AvatarError, makeAvatar } from './avatar-image.ts';
import { syncMediaModels } from './media-models.ts';
import { LIVE_TONES, LIVE_TONE_LEVELS, readLiveTone, toneInstruction } from './voice-tone.ts';
import { Usage } from './usage.ts';
import http from 'node:http';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { AuthenticatorTransport } from '@simplewebauthn/server';
import type { Config } from './config.ts';
import { Store } from './store.ts';
import type { Credential } from './store.ts';
import { RateLimiter } from './ratelimit.ts';
import { attachEngineBridge, clientIpFor } from './bridge.ts';
import { attachBrowserBridge, browsableUrl, BrowserUnavailable, SharedBrowser } from './browser.ts';
import { PhoneChannel, PhoneError, isPhoneCommand } from './phone.ts';
import { DEFAULT_LIVE_VOICE, LIVE_VOICES, liveSample, listLiveModels, pickLiveModel } from './gemini-live.ts';
import { ANTHROPIC_MODELS, chooseHandsModels, PhoneHands, type HandsChoice, type HandsModel } from './phone-hands.ts';
import { PhoneVoice } from './phone-voice.ts';
import { proxyToEngine } from './proxy.ts';
import { RootAccess, isValidArgv, startRootSocket } from './root.ts';
import { Updater, fetchLatestFromGitHub } from './update.ts';
import type { FetchLatest } from './update.ts';
import { Vault, isValidSecret, isValidVaultName } from './vault.ts';
import { API_TARGETS, RouterError, TaskRouter, isApiTarget } from './router.ts';
import { Users, normalizeEmail } from './users.ts';
import type { User } from './users.ts';
import { GoogleError, googleAuthUrl, googleIdentity, newGoogleFlow } from './google.ts';
import type { GoogleFlow } from './google.ts';
import { Brain, BrainError } from './brain.ts';
import { DocumentKeys } from './document-keys.ts';
import { readManagedNotice } from './managed-notice.ts';
import { FamilyStore, MAX_FAMILY_BYTES, cleanFamily } from './family-store.ts';
import { Documents, MAX_DOCUMENT_BYTES, cleanCategory, cleanExpires, cleanTitle, mimeFor } from './documents.ts';
import { phoneLinkLanguage, renderPhoneLinkPage } from './phone-link-page.ts';
import { CARE_STYLES, Care } from './care.ts';
import { connectionsView } from './connections.ts';
import { animatedEmoji, cleanCode } from './animated-emoji.ts';
import { listAgentSkills, readAgentSkill } from './agent-skills.ts';
import { applyHouseAi, applyHouseGemini, houseAiFrom, houseGeminiFrom } from './house-ai.ts';
import { DriveBackup } from './drive-backup.ts';
import { brokerFetch, brokerRedirect, brokerValues, brokerState, flowIdOf, googleBrokerFrom } from './google-broker.ts';
import { GOOGLE_REFRESH_NAME, GOOGLE_TOKEN_FILE, type GoogleAccess, type GoogleService, googleConnectUrl, isGoogleAccess, googleGrant, googleNote, googleRefresh, googleRevoke } from './google-connect.ts';
import type { CareAnswer } from './care.ts';
import type { BrainOptions } from './brain.ts';

const CORE_AGENT_FILES = new Set(['SOUL.md', 'IDENTITY.md', 'USER.md', 'AGENTS.md', 'MEMORY.md', 'SKILLS.md', 'TOOLS.md', 'HEARTBEAT.md', 'DREAMS.md', 'BOOTSTRAP.md']);

const FLOW_TTL_MS = 5 * 60 * 1000;
const INVITE_TTL_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
const AGENT_SECRET_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024;
/** The installed app's icons, as Faro's shell names them. */
const APP_ICONS = ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'] as const;
const ATTACHMENT_DAYS = 30;
const MAX_NAME_LENGTH = 40;

interface Flow {
  kind: 'enroll' | 'login' | 'google' | 'gconnect' | 'unlock' | 'dockey';
  challenge: string;
  expiresAt: number;
  code?: string;
  deviceName?: string;
  google?: GoogleFlow;
  /** Started from Faro Phone: the SHA-256 (base64url) of a secret only the app holds. */
  app?: string;
}

class HttpError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

function cleanName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  // Printable text only: these names end up in page titles and the agent prompt.
  const cleaned = value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, MAX_NAME_LENGTH);
  return cleaned || fallback;
}

export interface FaroApp {
  server: http.Server;
  store: Store;
  root: RootAccess;
  vault: Vault;
  users: Users;
  brain: Brain;
  close(): Promise<void>;
}

export function createApp(config: Config, store = new Store(config.dataDir), options: { fetchLatest?: FetchLatest; fetch?: typeof fetch; brain?: Partial<BrainOptions>; phoneVoice?: boolean } = {}): FaroApp {
  const flows = new Map<string, Flow>();
  const root = new RootAccess(store);
  const rootSocket = config.rootSocket ? startRootSocket(root, config.rootSocket) : null;
  const updater = new Updater({ versionFile: config.versionFile, flagFile: config.updateFlag, fetchLatest: options.fetchLatest ?? fetchLatestFromGitHub(config.updateApi), managedBy: config.managedBy });
  const vault = new Vault(store, config.dataDir);
  const documents = new Documents(store, config.dataDir);
  const family = new FamilyStore(config.dataDir);
  const documentKeys = new DocumentKeys(store);
  // The agent hands in document copies here; Faro seals them and empties the folder.
  const documentsDrop = config.agentInboxDir ? path.join(config.agentInboxDir, 'documents-drop') : '';
  if (documentsDrop && fs.existsSync(config.agentInboxDir)) {
    try {
      fs.mkdirSync(documentsDrop, { recursive: true, mode: 0o2770 });
      fs.chmodSync(documentsDrop, 0o2770);
    } catch {
      // The installer makes it too.
    }
  }
  setInterval(() => documents.importDrop(documentsDrop, (line) => console.log(line)), 30_000).unref();
  /** Devices that just confirmed the owner's passkey may open documents for a few minutes. */
  const documentsUnlocked = new Map<string, number>();
  const DOCUMENTS_UNLOCK_MS = 5 * 60_000;
  const brain = new Brain({
    store,
    dataDir: config.dataDir,
    agentSkillsDir: config.agentSkillsDir,
    defaultSkillsDir: config.defaultSkillsDir,
    author: { name: 'Faro OS', email: `faro@${config.rpId}` },
    // Built here, the app wears the agent's name; the one published for hosted Faros is "YoYoClaw".
    about: () => ({
      agent: store.getMeta('agent_name') ?? config.defaultAgentName,
      system: store.getMeta('system_name') ?? config.defaultSystemName,
      phoneApp: config.phoneApp && config.managedBy ? 'YoYoClaw' : (store.getMeta('agent_name') ?? config.defaultAgentName),
      phonePackage: config.phoneApp && config.managedBy ? config.phoneApp.packageName : 'os.faro.phone',
      address: `${config.origin}/faro/`,
    }),
    ...options.brain,
  });
  brain.exportSkills();
  void brain.start().catch(() => undefined);
  const router = new TaskRouter({ config, store, vault, fetch: options.fetch, brain });
  const users = new Users(store, vault);
  const googleRedirect = `${config.origin}/faro/api/google/callback`;
  const googleCookie = config.dev ? 'faro_dev_google' : '__Host-faro_google';
  // Connect with Google uses the owner's own Google project when one is set on this server, else
  // the Google project of the service running this Faro (whose secret stays at the service).
  const broker = googleBrokerFrom(brokerValues(process.env), config.origin);
  const ownGoogle = () => Boolean(users.clientId() && users.clientSecret());
  const googleClient = (): { clientId: string; clientSecret: string; redirectUri: string; fetch: typeof fetch } | null => {
    const base = options.fetch ?? fetch;
    if (ownGoogle()) return { clientId: users.clientId()!, clientSecret: users.clientSecret()!, redirectUri: `${config.origin}/faro/api/connect/google/callback`, fetch: base };
    if (broker) return { clientId: broker.clientId, clientSecret: '', redirectUri: brokerRedirect(broker), fetch: brokerFetch(broker, base) };
    return null;
  };
  // Connect with Google: what is connected (no secret here; the lasting permission is in the vault).
  interface GoogleLink {
    email: string;
    services: GoogleService[];
    expiresAt: number;
    error?: string;
  }
  const googleLink = (): GoogleLink | null => {
    try {
      const link = JSON.parse(store.getMeta('google_connect') ?? 'null') as GoogleLink | null;
      return link && vault.has(GOOGLE_REFRESH_NAME) ? link : null;
    } catch {
      return null;
    }
  };
  const secretsDir = config.agentInboxDir ? path.join(config.agentInboxDir, 'secrets') : '';
  /** The agent's access token file and its notes on how to use Google, kept in step with the link. */
  const googleForAgent = (accessToken: string | null, services: GoogleService[]) => {
    if (secretsDir && fs.existsSync(path.dirname(secretsDir))) {
      fs.mkdirSync(secretsDir, { recursive: true });
      const file = path.join(secretsDir, GOOGLE_TOKEN_FILE);
      if (accessToken) fs.writeFileSync(file, `${accessToken}\n`, { mode: 0o640 });
      else fs.rmSync(file, { force: true });
    }
    if (config.agentSkillsDir) {
      const dir = path.join(config.agentSkillsDir, 'google-direct');
      if (!accessToken || !services.length) fs.rmSync(dir, { recursive: true, force: true });
      else {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, 'SKILL.md'),
          ['---', 'name: google-direct', `description: The owner's Google (${services.join(', ')}) is connected directly. Read it before any mail, calendar, Drive or YouTube task.`, '---', '', '# Google, connected directly', '', googleNote(services, '/var/lib/faro-inbox/secrets'), ''].join('\n'),
        );
      }
    }
  };
  /** Renews the access token before it runs out (Google's last an hour). */
  const renewGoogle = async (force = false): Promise<void> => {
    const link = googleLink();
    const refreshToken = vault.reveal(GOOGLE_REFRESH_NAME);
    const client = googleClient();
    if (!link || !refreshToken || !client) return;
    if (!force && link.expiresAt - Date.now() > 12 * 60_000) return;
    try {
      const fresh = await googleRefresh({ refreshToken, clientId: client.clientId, clientSecret: client.clientSecret, fetch: client.fetch });
      const services = fresh.services.length ? fresh.services : link.services;
      store.setMeta('google_connect', JSON.stringify({ email: link.email, services, expiresAt: fresh.expiresAt }));
      googleForAgent(fresh.accessToken, services);
    } catch (error) {
      store.setMeta('google_connect', JSON.stringify({ ...link, error: error instanceof Error ? error.message.slice(0, 200) : 'renewal failed' }));
      console.warn(`[faro-core] Google connection: ${error instanceof Error ? error.message : 'renewal failed'}`);
    }
  };
  setInterval(() => void renewGoogle(), 5 * 60_000).unref();
  setTimeout(() => void renewGoogle(true), 15_000).unref();
  /** The copy in the owner's Google Drive (drive-backup.ts): packed by a root unit, sent from here. */
  const driveAllowed = () => {
    const services = googleLink()?.services ?? [];
    return services.includes('driveFile') || services.includes('drive');
  };
  const driveBackup = new DriveBackup({
    dataDir: config.dataDir,
    requestFile: config.updateFlag ? path.join(path.dirname(config.updateFlag), 'backup-requested') : null,
    token: () => {
      if (!secretsDir || !driveAllowed()) return null;
      try {
        return fs.readFileSync(path.join(secretsDir, GOOGLE_TOKEN_FILE), 'utf8').trim() || null;
      } catch {
        return null;
      }
    },
    getMeta: () => store.getMeta('drive_backup'),
    setMeta: (value) => store.setMeta('drive_backup', value),
    agentName: () => agentName(),
    lang: () => (store.getMeta('drive_backup_lang') === 'en' ? 'en' : 'es'),
    fetch: options.fetch,
    log: (line) => console.log(line),
  });
  // Never allowed to throw out of here: an error in a timer stops faro-core (and every call with it).
  setInterval(() => {
    try {
      driveBackup.tick();
    } catch (error) {
      console.warn(`[faro-core] Drive copy: ${error instanceof Error ? error.message : 'error'}`);
    }
  }, 60 * 60_000).unref();
  setInterval(() => void driveBackup.poll().catch((error: unknown) => console.warn(`[faro-core] Drive copy: ${error instanceof Error ? error.message : 'error'}`)), 20_000).unref();
  /** Google sign-ins finished in the phone's browser for Faro Phone, waiting for the app (two minutes). */
  const appSignIns = new Map<string, { token: string; expiresAt: number; challenge: string; until: number }>();
  const cookieName = config.dev ? 'faro_dev_session' : '__Host-faro_session';
  // Guessing an 80-bit code or forging an assertion is hopeless at these rates.
  const secretLimiter = new RateLimiter(10, 10 * 60 * 1000);
  const globalLimiter = new RateLimiter(300, 10 * 60 * 1000);
  const wsUrl = new URL(config.origin);
  wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data: blob:",
    `connect-src 'self' blob: ${wsUrl.origin}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    // Videos the agent plays on the Companion screen (YouTube's privacy-enhanced player only).
    "frame-src https://www.youtube-nocookie.com https://www.youtube.com",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');

  const systemName = () => store.getMeta('system_name') ?? config.defaultSystemName;
  const agentName = () => store.getMeta('agent_name') ?? config.defaultAgentName;
  // The first-run guide is for new systems: one that already has devices when this version starts has been set up.
  if (store.getMeta('setup_done') === undefined && store.countCredentials() > 0) store.setMeta('setup_done', 'existing');
  const setupDone = () => store.getMeta('setup_done') !== undefined;
  const isClaimed = () => store.countCredentials() > 0;

  function clientIp(req: http.IncomingMessage): string {
    // Caddy overwrites X-Forwarded-For with the real peer; faro-core itself
    // only listens on loopback, so the last hop is the one to believe.
    const forwarded = req.headers['x-forwarded-for'];
    const value = Array.isArray(forwarded) ? forwarded[forwarded.length - 1] : forwarded;
    const last = value?.split(',').pop()?.trim();
    return last || req.socket.remoteAddress || 'unknown';
  }

  function sessionToken(req: http.IncomingMessage): string {
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const index = part.indexOf('=');
      if (index > 0 && part.slice(0, index).trim() === cookieName) return part.slice(index + 1).trim();
    }
    return '';
  }

  /**
   * Who is asking. A passkey device is the owner. A Google session is the
   * administrator or a member, as the list on this server says right now.
   */
  interface Auth {
    admin: boolean;
    /** What to call them in logs and in the root audit trail. */
    label: string;
    /** Whose single-box tasks they see. */
    taskOwner: string;
    credential?: Credential;
    user?: User;
  }

  function authenticate(req: http.IncomingMessage): Auth | undefined {
    const token = sessionToken(req);
    const session = store.getSession(token);
    const credential = session ? store.getCredential(session.credentialId) : undefined;
    if (credential) return { admin: true, label: credential.deviceName, taskOwner: 'owner', credential };
    const user = users.session(token);
    if (!user) return undefined;
    const admin = user.role === 'admin';
    return { admin, label: user.email, taskOwner: admin ? 'owner' : user.email, user };
  }

  const sharedBrowser = new SharedBrowser(config);
  // Keys of the private addresses handed to phones, kept as hashes.
  const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');
  const phoneKeys = (): string[] => {
    try {
      const list = JSON.parse(store.getMeta('phone_keys') ?? '[]') as unknown;
      return Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : [];
    } catch {
      return [];
    }
  };
  // Keys of the Faro Phone app links, kept apart: they reach Faro's phone channel, not the engine.
  const phoneAppKeys = (): string[] => {
    try {
      const list = JSON.parse(store.getMeta('phone_app_keys') ?? '[]') as unknown;
      return Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : [];
    } catch {
      return [];
    }
  };
  const phonesOn = () => store.getMeta('engine_devices') === 'on';
  /** The last transcriptions (when, from where, how long the phrase and the wait were; never what was said). */
  const callTrace: string[] = [];
  const voiceLog: Array<{ at: number; from: string; audioKB: number; ms: number; chars?: number; error?: string }> = [];
  const transcribe = async (audio: Buffer, lang: string, from: string): Promise<string> => {
    const started = Date.now();
    const entry = { at: started, from, audioKB: Math.round(audio.length / 1024), ms: 0 } as (typeof voiceLog)[number];
    voiceLog.unshift(entry);
    voiceLog.length = Math.min(voiceLog.length, 20);
    try {
      // The agent's name helps the model spell it (and words around it) right.
      const names = encodeURIComponent(agentName().replace(/[^\p{L}\p{N} '-]/gu, '').trim().slice(0, 30));
      const reply = await sttCall('POST', `/transcribe?lang=${encodeURIComponent(lang.replace(/[^A-Za-z-]/g, '').slice(0, 10))}&names=${names}`, audio).catch(() => {
        throw new HttpError(503, 'Speech to text is not running on this server');
      });
      if (reply.status !== 200) throw new HttpError(502, String(reply.body.error ?? 'Speech to text failed'));
      const text = typeof reply.body.text === 'string' ? reply.body.text.trim() : '';
      // Whisper sometimes "hears" a stock line in noise or music; those are not the owner.
      const kept = /^[.…\s]*$/.test(text) || /amara\.org|suscr[ií]bete|subt[ií]tulos|gracias por ver|thanks? (you )?for watching|like and subscribe/i.test(text) ? '' : text;
      entry.chars = kept.length;
      return kept;
    } catch (error) {
      entry.error = error instanceof Error ? error.message.slice(0, 80) : 'error';
      throw error;
    } finally {
      entry.ms = Date.now() - started;
    }
  };
  /** One request to faro-stt over its private socket. */
  const sttCall = (method: string, target: string, body?: Buffer): Promise<{ status: number; body: Record<string, unknown> }> =>
    new Promise((resolve, reject) => {
      const request = http.request({ socketPath: config.sttSocket, method, path: target, timeout: 60_000, headers: body ? { 'content-type': 'application/octet-stream', 'content-length': String(body.length) } : {} }, (response) => {
        let text = '';
        response.on('data', (c) => (text += c));
        response.on('end', () => {
          try {
            resolve({ status: response.statusCode ?? 0, body: JSON.parse(text || '{}') as Record<string, unknown> });
          } catch {
            reject(new Error('bad answer'));
          }
        });
      });
      request.on('timeout', () => request.destroy(new Error('timeout')));
      request.on('error', reject);
      request.end(body);
    });
  /** The SHA-256 fingerprint of the key this server signs Faro Phone with ("AB:CD:..."), once built. */
  const phoneAppFingerprint = (): string | undefined => {
    try {
      const status = JSON.parse(fs.readFileSync(path.join(config.phoneBuildDir, 'status.json'), 'utf8')) as { fingerprint?: unknown };
      if (typeof status.fingerprint === 'string' && /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(status.fingerprint)) return status.fingerprint.toUpperCase();
    } catch {
      /* not built here */
    }
    // The one published app (a hosted Faro builds none of its own).
    return config.phoneApp?.fingerprint;
  };
  /** The app's package: this server's own build is os.faro.phone; the published one has its own. */
  const phoneAppPackage = (): string => {
    try {
      const status = JSON.parse(fs.readFileSync(path.join(config.phoneBuildDir, 'status.json'), 'utf8')) as { fingerprint?: unknown };
      if (typeof status.fingerprint === 'string') return 'os.faro.phone';
    } catch {
      /* not built here */
    }
    return config.phoneApp?.packageName ?? 'os.faro.phone';
  };
  const phonePackage = phoneAppPackage;
  /**
   * Passkeys used inside Faro Phone come from the app, not from a web page: their origin is the
   * app's signing key. Only this server's own app, so only its own key, is accepted.
   */
  const webAuthnOrigins = (): string[] => {
    const fingerprint = phoneAppFingerprint();
    if (!fingerprint) return [config.origin];
    const key = Buffer.from(fingerprint.replace(/:/g, ''), 'hex').toString('base64url');
    return [config.origin, `android:apk-key-hash:${key}`];
  };
  /**
   * Faro Phone wears the agent's name and picture: when either changes, they go to the build
   * (which runs only once the owner has chosen to build the app), and a new version follows.
   */
  const brandPhoneApp = (): void => {
    try {
      const base = path.dirname(config.phoneBuildDir);
      if (!fs.existsSync(path.join(base, 'licence-accepted'))) return;
      const iconFile = ['icon-maskable-512.png', 'icon-512.png'].map((f) => path.join(appIconDir, f)).find((f) => fs.existsSync(f));
      const icon = iconFile ? fs.readFileSync(iconFile) : undefined;
      const name = agentName().trim().slice(0, 30) || 'Faro';
      const signature = createHash('sha256').update(name).update(icon ?? Buffer.alloc(0)).digest('hex');
      if (store.getMeta('phone_brand') === signature) return;
      const requests = path.join(base, 'requests');
      const put = (file: string, data: string | Buffer) => {
        fs.writeFileSync(path.join(requests, file), data);
        // Read by the build's own account, which is not in Faro's group.
        fs.chmodSync(path.join(requests, file), 0o644);
      };
      put('brand.json', JSON.stringify({ name }));
      if (icon) put('icon.png', icon);
      put('build', 'rebuild\n');
      store.setMeta('phone_brand', signature);
    } catch (error) {
      console.warn('[faro-core] Faro Phone brand:', error instanceof Error ? error.message : error);
    }
  };
  const phoneBuildRequest = () => path.join(path.dirname(config.phoneBuildDir), 'requests', 'build');
  /** What systemd says about the build: whether its trigger is armed, and how the last run ended. */
  const unitState = (unit: string, props: string): Promise<Record<string, string>> =>
    new Promise((resolve) => {
      execFile('systemctl', ['show', unit, '-p', props], { timeout: 3000 }, (error, stdout) => {
        if (error) return resolve({ error: error.message.slice(0, 200) });
        resolve(Object.fromEntries(stdout.trim().split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])));
      });
    });
  /** What faro-phone-build last reported: building, ready or failed, with the app's version. */
  const phoneBuild = async (): Promise<Record<string, unknown>> => {
    const [service, trigger] = await Promise.all([
      unitState('faro-phone-build.service', 'ActiveState,SubState,Result,ExecMainStatus,LoadState'),
      unitState('faro-phone-build.path', 'ActiveState,LoadState'),
    ]);
    const requested = fs.existsSync(phoneBuildRequest());
    const diagnostics = { requested, service, trigger };
    let status: Record<string, unknown> = { state: 'none' };
    try {
      status = JSON.parse(fs.readFileSync(path.join(config.phoneBuildDir, 'status.json'), 'utf8')) as Record<string, unknown>;
    } catch {
      /* never ran */
      if (config.phoneApp) {
        // Nothing built here: the published app is the one to install.
        return { state: 'ready', apk: true, published: true, version: config.phoneApp.version ?? undefined, fingerprint: config.phoneApp.fingerprint };
      }
      // A hosted Faro builds nothing itself: until the published app exists, there is none to offer.
      if (config.managedBy) return { state: 'unavailable', apk: false };
    }
    // Asked for and not finished yet counts as building, so the screen does not fall back to "Build".
    const running = service.ActiveState === 'activating' || service.ActiveState === 'active';
    const state = running || (requested && status.state !== 'building') ? 'building' : status.state;
    const stuck = requested && !running && trigger.ActiveState !== 'active';
    return { ...status, state: stuck ? 'stuck' : state, apk: fs.existsSync(path.join(config.phoneBuildDir, 'faro-phone.apk')), diagnostics };
  };
  const engineIdentity = (auth: Auth) => (auth.admin ? config.engineUser : config.engineMemberUser);

  function sessionCookie(token: string, maxAgeSeconds: number): string {
    const attrs = [`${cookieName}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
    if (!config.dev) attrs.push('Secure');
    return attrs.join('; ');
  }

  function startSession(res: http.ServerResponse, credentialId: string): void {
    const { token, expiresAt } = store.createSession(credentialId);
    res.setHeader('Set-Cookie', sessionCookie(token, Math.floor((expiresAt - Date.now()) / 1000)));
  }

  function newFlow(flow: Omit<Flow, 'expiresAt'>): string {
    const now = Date.now();
    for (const [id, entry] of flows) if (entry.expiresAt <= now) flows.delete(id);
    if (flows.size > 1000) throw new HttpError(503, 'Too many pending sign-ins, try again shortly');
    const id = randomBytes(18).toString('base64url');
    flows.set(id, { ...flow, expiresAt: now + FLOW_TTL_MS });
    return id;
  }

  function takeFlow(id: unknown, kind: Flow['kind']): Flow {
    const flow = typeof id === 'string' ? flows.get(id) : undefined;
    if (typeof id === 'string') flows.delete(id);
    if (!flow || flow.kind !== kind || flow.expiresAt <= Date.now()) {
      throw new HttpError(400, 'This sign-in attempt expired, start again');
    }
    return flow;
  }

  function limitSecret(req: http.IncomingMessage): void {
    const key = clientIp(req);
    if (!secretLimiter.take(key)) {
      throw new HttpError(429, 'Too many attempts, wait before trying again', {
        'Retry-After': String(secretLimiter.retryAfterSeconds(key)),
      });
    }
  }

  async function readJson(req: http.IncomingMessage, limit = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) {
      throw new HttpError(415, 'Expected application/json');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > limit) throw new HttpError(413, 'Request body too large');
      chunks.push(chunk as Buffer);
    }
    try {
      const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      return parsed as Record<string, unknown>;
    } catch {
      throw new HttpError(400, 'Malformed JSON body');
    }
  }

  function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  function deviceView(c: { id: string; deviceName: string; createdAt: number; lastUsedAt: number | null }, currentId?: string) {
    return { id: c.id, name: c.deviceName, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt, current: c.id === currentId };
  }

  async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): Promise<void> {
    const method = req.method ?? 'GET';
    if (!globalLimiter.take(clientIp(req))) throw new HttpError(429, 'Too many requests');
    // Every state-changing call must come from our own pages.
    if (method !== 'GET' && method !== 'HEAD' && req.headers.origin !== config.origin) {
      throw new HttpError(403, 'Cross-origin request refused');
    }
    const route = `${method} ${pathname}`;

    if (route === 'GET /api/state') {
      const auth = authenticate(req);
      return sendJson(res, 200, {
        systemName: systemName(),
        agentName: agentName(),
        // A hosted Faro: who issues its sign-in links (first device and recovery), and where.
        managedBy: config.managedBy,
        managedUrl: config.managedUrl,
        realtimeVoice: process.env.FARO_REALTIME_VOICE === 'on',
        claimed: isClaimed(),
        authenticated: !!auth,
        device: auth?.credential ? deviceView(auth.credential, auth.credential.id) : null,
        admin: !!auth?.admin,
        user: auth?.user ? { email: auth.user.email, name: auth.user.name } : null,
        google: users.googleReady(),
        setupDone: setupDone(),
        appIconSource: auth?.admin ? (store.getMeta('app_icon_source') ?? '') : '',
        engineDevices: !!auth?.admin && store.getMeta('engine_devices') === 'on',
        // A notice from the host (YoYoClaw: the trial, the payment), for the owner only.
        managedNotice: auth?.admin ? readManagedNotice(store) : null,
      });
    }

    if (route === 'POST /api/enroll/options') {
      limitSecret(req);
      const body = await readJson(req);
      const code = typeof body.code === 'string' ? body.code : '';
      if (!store.isEnrollmentValid(code)) throw new HttpError(403, 'That code is not valid or has expired');
      const deviceName = cleanName(body.deviceName, 'Device');
      const options = await generateRegistrationOptions({
        rpName: systemName(),
        rpID: config.rpId,
        userName: 'owner',
        userDisplayName: `${systemName()} owner`,
        userID: store.ownerHandle(),
        attestationType: 'none',
        excludeCredentials: store.listCredentials().map((c) => ({
          id: c.id,
          transports: c.transports as AuthenticatorTransport[],
        })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      const flowId = newFlow({ kind: 'enroll', challenge: options.challenge, code, deviceName });
      return sendJson(res, 200, { flowId, options, claimed: isClaimed() });
    }

    if (route === 'POST /api/enroll/verify') {
      limitSecret(req);
      const body = await readJson(req);
      const flow = takeFlow(body.flowId, 'enroll');
      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response: body.response as Parameters<typeof verifyRegistrationResponse>[0]['response'],
          expectedChallenge: flow.challenge,
          expectedOrigin: webAuthnOrigins(),
          expectedRPID: config.rpId,
          requireUserVerification: true,
        });
      } catch {
        throw new HttpError(400, 'The passkey could not be verified');
      }
      if (!verification.verified || !verification.registrationInfo) {
        throw new HttpError(400, 'The passkey could not be verified');
      }
      // Consume last, so a failed passkey prompt does not burn the code.
      if (!store.consumeEnrollment(flow.code ?? '')) throw new HttpError(403, 'That code was already used');
      const firstDevice = !isClaimed();
      const { credential } = verification.registrationInfo;
      // One device per Faro: the new one replaces the others (and their sessions end with them).
      const previous = store.listCredentials().map((c) => c.id);
      store.addCredential({
        id: credential.id,
        publicKey: credential.publicKey,
        counter: credential.counter,
        transports: credential.transports ?? [],
        deviceName: flow.deviceName ?? 'Device',
      });
      for (const id of previous) if (id !== credential.id) store.deleteCredential(id);
      if (firstDevice) {
        store.setMeta('system_name', cleanName(body.systemName, config.defaultSystemName));
        store.setMeta('agent_name', cleanName(body.agentName, config.defaultAgentName));
        brain.exportAboutSkill();
      }
      startSession(res, credential.id);
      return sendJson(res, 200, { ok: true, firstDevice });
    }

    if (route === 'POST /api/login/options') {
      if (!isClaimed()) throw new HttpError(409, 'This system has not been set up yet');
      const options = await generateAuthenticationOptions({ rpID: config.rpId, userVerification: 'required' });
      const flowId = newFlow({ kind: 'login', challenge: options.challenge });
      return sendJson(res, 200, { flowId, options });
    }

    if (route === 'POST /api/login/verify') {
      limitSecret(req);
      const body = await readJson(req);
      const flow = takeFlow(body.flowId, 'login');
      const response = body.response as Parameters<typeof verifyAuthenticationResponse>[0]['response'];
      const credential = typeof response?.id === 'string' ? store.getCredential(response.id) : undefined;
      if (!credential) throw new HttpError(401, 'This passkey is not registered here');
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response,
          expectedChallenge: flow.challenge,
          expectedOrigin: webAuthnOrigins(),
          expectedRPID: config.rpId,
          requireUserVerification: true,
          credential: {
            id: credential.id,
            publicKey: new Uint8Array(credential.publicKey),
            counter: credential.counter,
            transports: credential.transports as AuthenticatorTransport[],
          },
        });
      } catch {
        throw new HttpError(401, 'Sign-in failed');
      }
      if (!verification.verified) throw new HttpError(401, 'Sign-in failed');
      store.touchCredential(credential.id, verification.authenticationInfo.newCounter);
      startSession(res, credential.id);
      return sendJson(res, 200, { ok: true });
    }

    if (route === 'POST /api/logout') {
      const token = sessionToken(req);
      if (token) {
        store.deleteSession(token);
        users.endSession(token);
      }
      res.setHeader('Set-Cookie', sessionCookie('', 0));
      return sendJson(res, 200, { ok: true });
    }

    // ---- sign in with Google ------------------------------------------------
    if (route === 'GET /api/google/start') {
      if (!users.googleReady()) throw new HttpError(404, 'Google sign-in is not set up on this server');
      const google = newGoogleFlow();
      const appChallenge = new URL(req.url ?? '/', 'http://faro.invalid').searchParams.get('app') ?? '';
      const flowId = newFlow({ kind: 'google', challenge: google.state, google, ...(/^[A-Za-z0-9_-]{43}$/.test(appChallenge) ? { app: appChallenge } : {}) });
      // Lax, not Strict: the browser must send it back when Google returns the person here.
      const attrs = [`${googleCookie}=${flowId}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600'];
      if (!config.dev) attrs.push('Secure');
      res.writeHead(302, {
        Location: googleAuthUrl({ clientId: users.clientId()!, redirectUri: googleRedirect, flow: google }),
        'Set-Cookie': attrs.join('; '),
        'Cache-Control': 'no-store',
      });
      return void res.end();
    }

    if (route === 'GET /api/google/callback') {
      limitSecret(req);
      const query = new URL(req.url ?? '/', 'http://faro.invalid').searchParams;
      // Whatever happens, the attempt is over: clear its cookie and send the browser on with
      // a page of ours, so the next request is same-site and carries the session cookie.
      const finish = (outcome: 'ok' | 'denied' | 'failed', cookies: string[] = []) => {
        const clear = [`${googleCookie}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
        if (!config.dev) clear.push('Secure');
        const target = outcome === 'ok' ? '/faro/' : `/faro/#google=${outcome}`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': [clear.join('; '), ...cookies] });
        res.end(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${target}"><title>${outcome}</title>`);
      };
      let flowId = '';
      for (const part of (req.headers.cookie ?? '').split(';')) {
        const index = part.indexOf('=');
        if (index > 0 && part.slice(0, index).trim() === googleCookie) flowId = part.slice(index + 1).trim();
      }
      let flow: Flow;
      try {
        flow = takeFlow(flowId, 'google');
      } catch {
        return finish('failed');
      }
      const code = query.get('code');
      // The state ties Google's answer to the browser that started the attempt.
      if (!code || !flow.google || query.get('state') !== flow.google.state || !users.googleReady()) return finish('failed');
      let identity;
      try {
        identity = await googleIdentity({
          code,
          clientId: users.clientId()!,
          clientSecret: users.clientSecret()!,
          redirectUri: googleRedirect,
          flow: flow.google,
          fetch: options.fetch ?? fetch,
        });
      } catch (error) {
        if (!(error instanceof GoogleError)) throw error;
        console.warn(`[faro-core] Google sign-in failed: ${error.message}`);
        return finish('failed');
      }
      const session = users.signIn(identity.email, identity.name);
      if (!session) {
        console.warn(`[faro-core] Google sign-in refused: ${identity.email} is not on the list`);
        return finish('denied');
      }
      if (flow.app) {
        // Google does not let apps sign in inside their own web view, so Faro Phone sends the
        // person here through the phone's browser. The session goes back to the app as a one-time
        // code that only the app can redeem (it holds the secret behind flow.app), and only
        // Faro Phone can receive (the link names its package).
        const code = randomBytes(32).toString('base64url');
        appSignIns.set(code, { token: session.token, expiresAt: session.expiresAt, challenge: flow.app, until: Date.now() + 120_000 });
        const intent = `intent://signin?code=${code}#Intent;scheme=farophone;package=${phonePackage()};end`;
        const clear = [`${googleCookie}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
        if (!config.dev) clear.push('Secure');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': clear.join('; ') });
        return void res.end(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Faro Phone</title>` +
            `<body style="background:#0b0f1a;color:#e9edf6;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;text-align:center">` +
            `<div><p style="font-size:18px">✓</p><p><a href="${intent}" style="display:inline-block;padding:14px 22px;border-radius:999px;background:linear-gradient(135deg,#ffb547,#ff7a59);color:#1a1204;font-weight:700;text-decoration:none">Faro Phone</a></p></div>` +
            `<script>location.href=${JSON.stringify(intent)}</script></body>`,
        );
      }
      return finish('ok', [sessionCookie(session.token, Math.floor((session.expiresAt - Date.now()) / 1000))]);
    }

    // Faro Phone redeems the code from its own web view, proving it holds the secret.
    if (route === 'GET /api/app/signin') {
      limitSecret(req);
      const query = new URL(req.url ?? '/', 'http://faro.invalid').searchParams;
      const code = query.get('code') ?? '';
      const waiting = appSignIns.get(code);
      appSignIns.delete(code);
      const verifier = query.get('verifier') ?? '';
      if (!waiting || waiting.until < Date.now() || createHash('sha256').update(verifier).digest('base64url') !== waiting.challenge) {
        res.writeHead(302, { Location: '/faro/#google=failed', 'Cache-Control': 'no-store' });
        return void res.end();
      }
      res.writeHead(302, { Location: '/faro/', 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookie(waiting.token, Math.floor((waiting.expiresAt - Date.now()) / 1000)) });
      return void res.end();
    }

    // ---- Connect with Google: Google comes back here (no session cookie on a cross-site return;
    // the attempt's own cookie, set by the owner's start, ties it to them).
    if (route === 'GET /api/connect/google/callback') {
      limitSecret(req);
      const query = new URL(req.url ?? '/', 'http://faro.invalid').searchParams;
      const finish = (outcome: 'ok' | 'denied' | 'failed', why = '') => {
        if (why) console.warn(`[faro-core] Connect with Google: ${why}`);
        const es = (req.headers['accept-language'] ?? '').toLowerCase().startsWith('es');
        const words = {
          ok: es ? ['Google conectado', 'Ya puedes volver a Faro.'] : ['Google connected', 'You can go back to Faro now.'],
          denied: es ? ['No se dio permiso', 'Vuelve a Faro e inténtalo otra vez, marcando lo que quieras permitir.'] : ['No permission given', 'Go back to Faro and try again, ticking what you want to allow.'],
          failed: es ? ['No se pudo conectar', 'Vuelve a Faro y pulsa otra vez "Conectar con Google".'] : ['Could not connect', 'Go back to Faro and tap "Connect with Google" again.'],
        }[outcome];
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end(`<!doctype html><html lang="${es ? 'es' : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${words[0]}</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1220;color:#eef4ff;font:18px system-ui,sans-serif;text-align:center"><div style="padding:24px"><div style="font-size:56px">${outcome === 'ok' ? '✅' : '⚠️'}</div><h1 style="font-size:24px">${words[0]}</h1><p>${words[1]}</p><p><a style="color:#ffb547" href="/faro/?section=connections">Faro</a></p></div></body></html>`);
      };
      let flow: Flow;
      try {
        flow = takeFlow(flowIdOf(query.get('state') ?? ''), 'gconnect');
      } catch {
        return finish('failed', 'the attempt expired');
      }
      if (query.get('error')) return finish('denied', String(query.get('error')).slice(0, 60));
      const code = query.get('code');
      const client = googleClient();
      if (!code || !flow.google || query.get('state') !== flow.google.state || !client) return finish('failed', 'bad answer');
      try {
        const grant = await googleGrant({ code, clientId: client.clientId, clientSecret: client.clientSecret, redirectUri: client.redirectUri, verifier: flow.google.verifier, fetch: client.fetch });
        vault.set(GOOGLE_REFRESH_NAME, grant.refreshToken);
        store.setMeta('google_connect', JSON.stringify({ email: grant.email, services: grant.services, expiresAt: grant.expiresAt }));
        googleForAgent(grant.accessToken, grant.services);
        console.log(`[faro-core] Google connected: ${grant.services.join(', ') || 'nothing allowed'}`);
        return finish(grant.services.length ? 'ok' : 'denied');
      } catch (error) {
        return finish('failed', error instanceof Error ? error.message : 'exchange failed');
      }
    }

    // ---- everything below requires a signed-in device or person -----------
    const auth = authenticate(req);
    if (!auth) throw new HttpError(401, 'Sign in first');
    // An animated picture for the animated screen (members see that screen too).
    if (method === 'GET' && pathname.startsWith('/api/emoji/anim/')) {
      const code = cleanCode(pathname.slice('/api/emoji/anim/'.length));
      if (!code) throw new HttpError(400, 'Not an emoji');
      const body = await animatedEmoji(code, path.join(config.dataDir, 'emoji-anim'), options.fetch ?? fetch);
      if (!body) {
        res.writeHead(404, { 'Cache-Control': 'private, max-age=86400' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': body.length, 'Cache-Control': 'private, max-age=2592000, immutable' });
      res.end(body);
      return;
    }
    // Members talk to the agent and use the single box. The machine is the administrator's.
    const MEMBER_ROUTES = ['GET /api/hub', 'POST /api/ask', 'DELETE /api/ask/history', 'GET /api/voice/stt', 'POST /api/voice/transcribe', 'POST /api/voice/trace'];
    if (!auth.admin && !MEMBER_ROUTES.includes(route)) throw new HttpError(403, 'Only the administrator can do that');

    // ---- speech to text, on this server (faro-stt) ---------------------------
    if (route === 'GET /api/voice/stt') {
      return sendJson(res, 200, {
        ...(await sttCall('GET', '/health').then(
          (r) => ({ available: r.status === 200, ...r.body }),
          () => ({ available: false }),
        )),
        recent: voiceLog,
        trace: callTrace.slice(-120),
      });
    }
    // The trail of a spoken call on a phone (events only), to understand calls that hang up.
    if (route === 'POST /api/voice/trace') {
      const body = await readJson(req);
      const events = Array.isArray(body.events) ? body.events.filter((e): e is string => typeof e === 'string').slice(0, 60) : [];
      for (const event of events) callTrace.push(`${auth.admin ? '' : 'member '}${event.slice(0, 160)}`);
      callTrace.splice(0, Math.max(0, callTrace.length - 300));
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'POST /api/voice/transcribe') {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > 12 * 1024 * 1024) throw new HttpError(413, 'Too long: speak in shorter turns');
        chunks.push(chunk as Buffer);
      }
      if (!size) throw new HttpError(400, 'No audio');
      const lang = String(new URL(req.url ?? '/', 'http://faro.invalid').searchParams.get('lang') ?? '');
      return sendJson(res, 200, { text: await transcribe(Buffer.concat(chunks), lang, /FaroPhone\//.test(String(req.headers['user-agent'])) ? 'app' : 'web') });
    }

    // ---- files attached in the chat -----------------------------------------
    // Left where the agent can read them and nothing else can; the chat then tells the agent the path.
    if (route === 'POST /api/chat/files') {
      const inbox = config.agentInboxDir;
      if (!inbox || !fs.existsSync(inbox)) throw new HttpError(409, 'This installation has nowhere to leave files for the agent. Update it from the server console.');
      let given = '';
      try {
        given = decodeURIComponent(String(req.headers['x-file-name'] ?? ''));
      } catch {
        // an undecodable name is replaced below
      }
      const name = (path.basename(given.replace(/\\/g, '/')).normalize('NFC').replace(/[^\p{L}\p{N}._ ()-]/gu, '_').replace(/^\.+/, '').slice(-120) || 'file').trim();
      const now = new Date();
      const day = now.toISOString().slice(0, 10);
      // Old days are cleared as new files arrive: this is an inbox, not an archive.
      for (const entry of fs.readdirSync(inbox)) {
        const at = Date.parse(entry);
        if (/^\d{4}-\d{2}-\d{2}$/.test(entry) && Number.isFinite(at) && now.getTime() - at > ATTACHMENT_DAYS * 86_400_000) fs.rmSync(path.join(inbox, entry), { recursive: true, force: true });
      }
      // No chmod on the folder: it inherits the agent's group from the inbox, and must keep doing so.
      fs.mkdirSync(path.join(inbox, day), { recursive: true, mode: 0o750 });
      const file = path.join(inbox, day, `${now.toISOString().slice(11, 19).replace(/:/g, '')}-${randomBytes(3).toString('hex')}-${name}`);
      // Written as it arrives: audio and video for the agent can be large, and need not sit in memory.
      const fd = fs.openSync(file, 'wx', 0o640);
      let size = 0;
      try {
        for await (const chunk of req) {
          size += (chunk as Buffer).length;
          if (size > MAX_ATTACHMENT_BYTES) throw new HttpError(413, 'That file is larger than 200 MB');
          fs.writeSync(fd, chunk as Buffer);
        }
        if (size === 0) throw new HttpError(400, 'That file is empty');
      } catch (error) {
        fs.closeSync(fd);
        fs.rmSync(file, { force: true });
        throw error;
      }
      fs.closeSync(fd);
      fs.chmodSync(file, 0o640);
      return sendJson(res, 201, { path: file, name, size });
    }

    // ---- people who may sign in with Google --------------------------------
    const usersView = () => ({ google: users.googleReady(), adminEmail: users.adminEmail() ?? null, users: users.list() });

    if (route === 'GET /api/users') return sendJson(res, 200, usersView());

    if (route === 'POST /api/users') {
      // Faro is one person's: nobody else is added (anyone added before can still be removed).
      throw new HttpError(409, 'Faro is for one person: other people cannot be added');
    }

    if (method === 'DELETE' && pathname.startsWith('/api/users/')) {
      const email = normalizeEmail(decodeURIComponent(pathname.slice('/api/users/'.length)));
      if (email && email === users.adminEmail()) throw new HttpError(409, 'The administrator is changed on the server: sudo faro google');
      if (!email || !users.remove(email)) throw new HttpError(404, 'Nobody with that address');
      return sendJson(res, 200, usersView());
    }

    if (route === 'POST /api/devices/invite') {
      const { code, expiresAt } = store.createEnrollment(INVITE_TTL_MS);
      return sendJson(res, 200, { code, expiresAt, url: `${config.origin}/faro/#enroll=${code}` });
    }

    if (route === 'GET /api/devices') {
      return sendJson(res, 200, { devices: store.listCredentials().map((c) => deviceView(c, auth.credential?.id)) });
    }

    if (method === 'DELETE' && pathname.startsWith('/api/devices/')) {
      const id = decodeURIComponent(pathname.slice('/api/devices/'.length));
      if (store.countCredentials() <= 1) throw new HttpError(409, 'Add another device before removing the last one');
      if (!store.deleteCredential(id)) throw new HttpError(404, 'Device not found');
      return sendJson(res, 200, { ok: true });
    }

    if (route === 'PATCH /api/settings') {
      const body = await readJson(req);
      if (body.systemName !== undefined) store.setMeta('system_name', cleanName(body.systemName, systemName()));
      if (body.agentName !== undefined) store.setMeta('agent_name', cleanName(body.agentName, agentName()));
      brain.exportAboutSkill();
      if (body.engineDevices === true) store.setMeta('engine_devices', 'on');
      if (body.engineDevices === false) store.deleteMeta('engine_devices');
      if (body.setupDone === true) store.setMeta('setup_done', String(Date.now()));
      if (body.setupDone === false) store.deleteMeta('setup_done');
      return sendJson(res, 200, { systemName: systemName(), agentName: agentName(), setupDone: setupDone(), engineDevices: store.getMeta('engine_devices') === 'on' });
    }

    // ---- updates -------------------------------------------------------------
    // The last update's signature check (written by the installer's update step), if any.
    const signature = (): unknown => {
      try {
        return JSON.parse(fs.readFileSync('/var/lib/faro/update-signature.json', 'utf8')) as unknown;
      } catch {
        return null;
      }
    };
    if (route === 'GET /api/update') return sendJson(res, 200, { ...(await updater.status()), signature: signature() });
    // Restart the agent's engine (OpenClaw) after a change that needs it: a root unit watching
    // this request does it once. The conversations and the agent's state are kept.
    if (route === 'POST /api/engine/restart') {
      if (!config.updateFlag) throw new HttpError(409, 'This installation cannot restart the engine from here: sudo systemctl restart faro-engine');
      fs.writeFileSync(path.join(path.dirname(config.updateFlag), 'engine-restart-requested'), `${new Date().toISOString()}\n`, { mode: 0o600 });
      return sendJson(res, 202, { restarting: true });
    }
    if (route === 'POST /api/update/check') return sendJson(res, 200, await updater.status(true));
    if (route === 'POST /api/update/apply') {
      if (!updater.request()) throw new HttpError(409, 'This installation cannot update itself. Update it from the server console.');
      return sendJson(res, 202, await updater.status());
    }

    // ---- root access: the owner answers the agent's requests for root -----
    if (route === 'GET /api/root') return sendJson(res, 200, root.snapshot());

    if (route === 'GET /api/root/stream') {
      // The stream only says "something changed"; the client then re-reads /api/root.
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.write('data: ready\n\n');
      const unsubscribe = root.subscribe(() => res.write('data: changed\n\n'));
      const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
      req.on('close', () => {
        unsubscribe();
        clearInterval(heartbeat);
      });
      return;
    }

    if (method === 'POST' && pathname.startsWith('/api/root/requests/')) {
      const body = await readJson(req);
      const id = decodeURIComponent(pathname.slice('/api/root/requests/'.length));
      const done = root.decide(id, body.approve === true, body.remember === true, auth.label);
      if (!done) throw new HttpError(404, 'That request is no longer waiting');
      return sendJson(res, 200, { ok: true });
    }

    if (route === 'PATCH /api/root/trust') {
      const { minutes } = await readJson(req);
      // There is no "trust forever": at most a day, then it asks again.
      if (minutes === null) root.setTrust(null);
      else if (typeof minutes === 'number' && Number.isInteger(minutes) && minutes > 0 && minutes <= 24 * 60) root.setTrust(minutes);
      else throw new HttpError(400, 'minutes must be a whole number from 1 to 1440, or null');
      return sendJson(res, 200, root.snapshot());
    }

    if (route === 'POST /api/root/rules/remove') {
      const { argv, cwd } = await readJson(req);
      if (!isValidArgv(argv) || typeof cwd !== 'string') throw new HttpError(400, 'argv must be an array of strings, and cwd its folder');
      root.removeRule(argv, cwd);
      return sendJson(res, 200, root.snapshot());
    }

    // ---- vault and the single box: keys stay here, faro-core calls the providers ----
    const hubView = () => {
      const entries = vault.list();
      return {
        providers: API_TARGETS.map((id) => {
          const entry = entries.find((e) => e.name === id);
          // A member learns which AIs are ready, and nothing about the keys behind them.
          const hint = auth.admin ? (entry?.hint ?? null) : null;
          return { id, configured: !!entry, hint, updatedAt: auth.admin ? (entry?.updatedAt ?? null) : null, model: router.model(id) ?? null };
        }),
        others: auth.admin ? entries.filter((e) => !isApiTarget(e.name) && !e.name.startsWith('faro-')) : [],
        history: router.history(auth.taskOwner),
      };
    };

    if (route === 'GET /api/hub') return sendJson(res, 200, hubView());

    // ---- phones: private addresses for the engine's OpenClaw app ---------------------
    if (route === 'POST /api/phones/link') {
      const key = randomBytes(32).toString('base64url');
      // The newest twenty are kept: old pairing codes that were never used stop working.
      store.setMeta('phone_keys', JSON.stringify([...phoneKeys(), hashKey(key)].slice(-20)));
      return sendJson(res, 201, { path: `/faro-phone/${key}` });
    }
    if (route === 'DELETE /api/phones/links') {
      store.deleteMeta('phone_keys');
      store.deleteMeta('phone_app_keys');
      phones.disconnectAll();
      return sendJson(res, 200, { ok: true });
    }

    // ---- Faro Phone: the app this server builds, and the phones running it --------------
    if (route === 'GET /api/phones/app') {
      return sendJson(res, 200, { build: await phoneBuild(), phones: phones.list(), attempts: phones.connectionLog(), voice: phoneVoice.seen, on: phonesOn() });
    }
    // ---- The host's own AI (YoYoClaw's family AI): its state, and going back to it ----
    // ---- The family the animated screen recognises, kept here too (sealed) so a reinstalled app gets it back ----
    if (route === 'GET /api/family') {
      if (!auth.admin) throw new HttpError(403, 'Only the owner keeps the family');
      return sendJson(res, 200, family.read() ?? { faces: [], consent: false, updatedAt: 0 });
    }
    if (route === 'PUT /api/family') {
      if (!auth.admin) throw new HttpError(403, 'Only the owner keeps the family');
      const clean = cleanFamily(await readJson(req, MAX_FAMILY_BYTES));
      if (!clean) throw new HttpError(400, 'Not a family list');
      const saved = family.write(clean.faces, clean.consent);
      return sendJson(res, 200, { updatedAt: saved.updatedAt, people: saved.faces.length });
    }
    if (route === 'GET /api/house-ai') return sendJson(res, 200, houseState);
    if (route === 'POST /api/house-ai/use') {
      if (!houseState.provider) throw new HttpError(409, 'There is no family AI on this Faro');
      await applyHouse(true).catch((e: unknown) => {
        throw new HttpError(502, e instanceof Error ? e.message : 'The engine did not accept it');
      });
      return sendJson(res, 200, houseState);
    }
    // ---- The skills Faro gives the agent, to read in the Library (read-only: Faro writes them) ----
    if (route === 'GET /api/agent-skills') {
      return sendJson(res, 200, { skills: listAgentSkills(config.agentSkillsDir) });
    }
    if (method === 'GET' && pathname.startsWith('/api/agent-skills/')) {
      const text = readAgentSkill(config.agentSkillsDir, decodeURIComponent(pathname.slice('/api/agent-skills/'.length)));
      if (text === null) throw new HttpError(404, 'No such skill');
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(text);
      return;
    }
    if (route === 'GET /api/voice/work') {
      // What the agent is working on now (the animated screen shows it instead of falling asleep).
      return sendJson(res, 200, { items: phoneVoice.work() });
    }
    // ---- Health: what Faro can check by itself, each with a plain reason (Menu → Health) ----
    if (route === 'GET /api/health') {
      const checks: Array<{ id: string; ok: boolean; detail: string }> = [];
      // Google, really answering (not only "connected").
      const link = googleLink();
      if (link) {
        let ok = false;
        let detail = link.error || '';
        try {
          const token = secretsDir ? fs.readFileSync(path.join(secretsDir, GOOGLE_TOKEN_FILE), 'utf8').trim() : '';
          const answer = token ? await (options.fetch ?? fetch)(`https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(8000) }) : null;
          ok = Boolean(answer?.ok);
          if (!ok) detail = detail || (answer ? `Google HTTP ${answer.status}` : 'no token yet');
        } catch (e) {
          detail = e instanceof Error ? e.message : String(e);
        }
        checks.push({ id: 'google', ok, detail: ok ? link.email : detail });
      }
      // The voice of calls: its key opens Google's live models.
      const geminiKey = vault.reveal('gemini');
      if (geminiKey) {
        const models = await listLiveModels(geminiKey).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
        checks.push({ id: 'voice', ok: Array.isArray(models) && models.length > 0, detail: Array.isArray(models) ? store.getMeta('voice_model') || 'automatic' : models });
      } else checks.push({ id: 'voice', ok: false, detail: 'no Gemini key' });
      // The voice today: sessions Google closed with an error.
      const today = new Date().toISOString().slice(0, 10);
      const broken = phoneVoice.callLogLines(600).filter((l) => l.startsWith(today) && /closed by Google|server's own voice/.test(l)).length;
      checks.push({ id: 'voiceToday', ok: broken < 3, detail: String(broken) });
      if (houseState.provider) checks.push({ id: 'familyAi', ok: houseState.status !== 'error', detail: houseState.status === 'error' ? houseState.error.slice(0, 160) : houseState.model });
      // The phone.
      const list = phones.list();
      checks.push({ id: 'phone', ok: list.length > 0, detail: list.map((p) => p.model).join(', ') });
      // The last update.
      const update = await updater.status().catch(() => null);
      checks.push({ id: 'update', ok: Boolean(update && !update.error), detail: update?.error || update?.installed?.commit?.slice(0, 7) || '' });
      // Room on the disk.
      try {
        const disk = fs.statfsSync('/');
        const free = (disk.bavail * disk.bsize) / 1e9;
        checks.push({ id: 'disk', ok: free > 3, detail: `${free.toFixed(1)} GB` });
      } catch {
        /* not on this system */
      }
      return sendJson(res, 200, { checks, at: Date.now() });
    }
    if (route === 'GET /api/voice/log') {
      // The call log kept on disk (events only, never what was said), for looking back at a day of calls.
      const count = Number(new URL(req.url ?? '/', 'http://faro.invalid').searchParams.get('lines')) || 400;
      return sendJson(res, 200, { lines: phoneVoice.callLogLines(count) });
    }
    if (route === 'POST /api/phones/app-link') {
      if (!phonesOn()) throw new HttpError(409, 'Turn on phones first');
      const key = randomBytes(32).toString('base64url');
      store.setMeta('phone_app_keys', JSON.stringify([...phoneAppKeys(), hashKey(key)].slice(-20)));
      const url = `${config.origin.replace(/^http/, 'ws')}/faro-phone-app/${key}`;
      // page: what the QR code holds (the camera opens it; it installs the app and links it).
      return sendJson(res, 201, { url, link: `farophone://pair?url=${encodeURIComponent(url)}`, page: `${config.origin}/faro/link/${key}` });
    }
    if (route === 'GET /api/phones/app/apk' || route === 'HEAD /api/phones/app/apk') {
      const apk = path.join(config.phoneBuildDir, 'faro-phone.apk');
      let stat: fs.Stats;
      try {
        stat = fs.statSync(apk);
        fs.accessSync(apk, fs.constants.R_OK);
      } catch {
        if (config.phoneApp) {
          // The one published app, signed in CI (docs/faro-phone.md).
          res.writeHead(302, { Location: config.phoneApp.url, 'Cache-Control': 'no-store' });
          return void res.end();
        }
        throw new HttpError(404, 'The app has not been built yet, or Faro cannot read it; re-run the installer');
      }
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': String(stat.size),
        'Content-Disposition': 'attachment; filename="faro-phone.apk"',
        'Cache-Control': 'no-store',
      });
      const stream = fs.createReadStream(apk);
      stream.on('error', (error) => {
        console.error('[faro-core] Faro Phone download:', error.message);
        res.destroy();
      });
      stream.pipe(res);
      return;
    }
    if (route === 'POST /api/phones/app/build') {
      const body = await readJson(req);
      // Building downloads Google's Android SDK, which has its own licence: the owner accepts it here.
      if (body.acceptLicence !== true) throw new HttpError(400, 'The Android SDK licence must be accepted to build the app');
      const requests = path.join(path.dirname(config.phoneBuildDir), 'requests');
      try {
        const file = path.join(requests, 'build');
        fs.writeFileSync(file, 'accept-android-sdk-licence\n');
        // The build runs as another account (group faro): it must be able to read this.
        fs.chmodSync(file, 0o664);
      } catch (error) {
        throw new HttpError(503, `This server cannot ask for the build (${error instanceof Error ? error.message : 'error'}); re-run the installer`);
      }
      return sendJson(res, 202, { ok: true });
    }
    if (route === 'GET /api/phones/app/log') {
      let log = '';
      try {
        log = fs.readFileSync(path.join(config.phoneBuildDir, 'build.log'), 'utf8');
      } catch {
        /* not built yet */
      }
      return sendJson(res, 200, { log: log.slice(-20_000) });
    }
    // The phone's hands: who does tasks on the phone (the agent step by step, or a fast model).
    if (route === 'GET /api/voice/hands') {
      const choice = handsChoice();
      const gemini = await handsModels().catch(() => [] as HandsModel[]);
      return sendJson(res, 200, {
        ...choice,
        providers: [
          { id: 'agent', available: true, models: [] },
          { id: 'gemini', available: Boolean(vault.reveal('gemini')), models: gemini },
          { id: 'anthropic', available: Boolean(vault.reveal('anthropic')), models: ANTHROPIC_MODELS.map((id, i) => ({ id, recommended: i === 0 })) },
        ],
        recent: hands.recent,
      });
    }
    if (route === 'POST /api/voice/hands') {
      const body = (await readJson(req).catch(() => ({}))) as { provider?: unknown; model?: unknown };
      if (body.provider === 'agent') {
        store.setMeta('phone_hands', JSON.stringify({ provider: 'agent', model: '' }));
        return sendJson(res, 200, { provider: 'agent', model: '' });
      }
      if (body.provider !== 'gemini' && body.provider !== 'anthropic') return sendJson(res, 400, { error: 'provider is agent, gemini or anthropic' });
      const model = typeof body.model === 'string' ? body.model.trim() : '';
      const known = body.provider === 'gemini' ? (await handsModels().catch(() => [] as HandsModel[])).some((m) => m.id === model) : ANTHROPIC_MODELS.includes(model);
      if (!known) return sendJson(res, 400, { error: 'pick one of the listed models' });
      if (!vault.reveal(body.provider)) return sendJson(res, 409, { error: body.provider === 'gemini' ? 'no Gemini key in the vault' : 'add the Anthropic key to the vault, named "anthropic"' });
      store.setMeta('phone_hands', JSON.stringify({ provider: body.provider, model }));
      return sendJson(res, 200, { provider: body.provider, model });
    }
    // What Faro used each day (voice minutes, the hands' tasks, requests to the agent) and the limits.
    if (route === 'GET /api/usage') return sendJson(res, 200, usage.view());
    if (route === 'PATCH /api/usage/limits') {
      const body = (await readJson(req).catch(() => ({}))) as Record<string, unknown>;
      return sendJson(res, 200, { limits: usage.setLimits(body as never) });
    }
    if (route === 'POST /api/voice/hands/stop') {
      hands.stop();
      return sendJson(res, 200, { stopped: true });
    }
    // The voice of calls (Gemini Live): the voices, the one chosen, and a sample of each.
    // The agent's picture made from a few words, with the image keys in the vault.
    if (route === 'POST /api/avatar/generate') {
      const body = (await readJson(req).catch(() => ({}))) as { prompt?: unknown };
      try {
        const image = await makeAvatar(typeof body.prompt === 'string' ? body.prompt : '', { gemini: vault.reveal('gemini') ?? undefined, xai: vault.reveal('xai') ?? undefined });
        return sendJson(res, 200, { image });
      } catch (e) {
        if (e instanceof AvatarError) throw new HttpError(e.status, e.message);
        throw e;
      }
    }
    if (route === 'GET /api/voice/live') {
      return sendJson(res, 200, {
        available: Boolean(vault.reveal('gemini')),
        voice: store.getMeta('live_voice') ?? DEFAULT_LIVE_VOICE,
        voices: LIVE_VOICES,
        ...readLiveTone(store.getMeta('live_tone')),
        tones: LIVE_TONES.map((t) => t.id),
        levels: LIVE_TONE_LEVELS,
        // How the last call actually sounded: Gemini's voice (which one), or the server's own and why.
        lastCall: [...phoneVoice.seen.callLog].reverse().find((line) => /realtime voice|server's own voice/.test(line)) ?? null,
      });
    }
    if (route === 'POST /api/voice/live') {
      const body = (await readJson(req).catch(() => ({}))) as { voice?: unknown; tone?: unknown; level?: unknown };
      if (body.voice !== undefined) {
        const voice = LIVE_VOICES.find((v) => v.id === body.voice)?.id;
        if (!voice) return sendJson(res, 400, { error: 'voice is one of the Gemini voices' });
        store.setMeta('live_voice', voice);
      }
      if (body.tone !== undefined || body.level !== undefined) {
        const now = readLiveTone(store.getMeta('live_tone'));
        const tone = LIVE_TONES.find((t) => t.id === (body.tone ?? now.tone))?.id;
        const level = LIVE_TONE_LEVELS.find((l) => l === (body.level ?? now.level));
        if (!tone || !level) return sendJson(res, 400, { error: 'tone or level not known' });
        store.setMeta('live_tone', JSON.stringify({ tone, level }));
      }
      return sendJson(res, 200, { voice: store.getMeta('live_voice') ?? DEFAULT_LIVE_VOICE, ...readLiveTone(store.getMeta('live_tone')) });
    }
    if (route === 'POST /api/voice/live/sample') {
      const body = (await readJson(req).catch(() => ({}))) as { voice?: unknown; text?: unknown; tone?: unknown; level?: unknown };
      const voice = LIVE_VOICES.find((v) => v.id === body.voice)?.id;
      const key = vault.reveal('gemini');
      if (!voice) return sendJson(res, 400, { error: 'voice is one of the Gemini voices' });
      if (!key) return sendJson(res, 409, { error: 'no Gemini key in the vault' });
      const text = typeof body.text === 'string' && body.text.trim() ? body.text.trim().slice(0, 300) : `Hola, soy ${agentName()}. Así sonaré en tus llamadas.`;
      try {
        // The tone being tried (before saving it), or the saved one.
        const saved = readLiveTone(store.getMeta('live_tone'));
        const tone = readLiveTone(JSON.stringify({ tone: body.tone ?? saved.tone, level: body.level ?? saved.level }));
        const audio = await liveSample(key, voice, text, toneInstruction(tone));
        res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': audio.length, 'cache-control': 'no-store' });
        res.end(audio);
      } catch (error) {
        return sendJson(res, 502, { error: error instanceof Error ? error.message.slice(0, 200) : 'Gemini Live failed' });
      }
      return;
    }
    // The conversation the phone's calls talk to: the main one, or a fun mode opened in Faro.
    // ---- Connect with Google: start, state, disconnect ---------------------------------
    // What Faro asks Google for (Menu → Connections). Unchosen: what the current permission
    // already holds, else basic (the one any Google app may offer without an assessment).
    const googleAccess = (): GoogleAccess => {
      const chosen = store.getMeta('google_access');
      if (isGoogleAccess(chosen)) return chosen;
      const held = googleLink()?.services ?? [];
      return held.includes('gmail') || held.includes('drive') ? 'full' : 'basic';
    };
    if (route === 'PUT /api/connect/google/access') {
      const body = (await readJson(req)) as { access?: unknown };
      if (!isGoogleAccess(body.access)) throw new HttpError(400, 'access must be basic or full');
      store.setMeta('google_access', body.access);
      return sendJson(res, 200, { access: body.access });
    }
    if (route === 'POST /api/connect/google/start') {
      const client = googleClient();
      if (!client) throw new HttpError(409, 'Google is not set up on this server');
      // The attempt is known by its state alone (only the signed-in owner can start one): Google
      // asks for it in a real browser, which on the phone is not the one Faro is signed in to.
      const google = newGoogleFlow();
      const flowId = newFlow({ kind: 'gconnect', challenge: '', google });
      google.state = !ownGoogle() && broker ? brokerState(broker, flowId) : flowId;
      return sendJson(res, 200, { url: googleConnectUrl({ clientId: client.clientId, redirectUri: client.redirectUri, flow: google, loginHint: googleLink()?.email || users.adminEmail() || undefined, access: googleAccess() }) });
    }
    // ---- the copy in Google Drive ----------------------------------------------
    if (route === 'GET /api/backup/drive') {
      return sendJson(res, 200, { ...driveBackup.status(), connected: Boolean(googleLink()), allowed: driveAllowed() });
    }
    if (route === 'POST /api/backup/drive') {
      const body = (await readJson(req)) as { on?: unknown; lang?: unknown };
      if (body.lang === 'en' || body.lang === 'es') store.setMeta('drive_backup_lang', body.lang);
      if (body.on === false) {
        driveBackup.disable();
        return sendJson(res, 200, { ...driveBackup.status(), code: null });
      }
      if (!driveAllowed()) throw new HttpError(409, 'Connect Google and allow the copy in Drive first');
      const { code } = driveBackup.enable();
      // The first copy right away, so the owner sees it in Drive today.
      if (code && driveBackup.status().possible) driveBackup.request();
      return sendJson(res, 200, { ...driveBackup.status(), code });
    }
    if (route === 'POST /api/backup/drive/run') {
      if (!driveAllowed()) throw new HttpError(409, 'Connect Google and allow the copy in Drive first');
      try {
        driveBackup.request();
      } catch (error) {
        throw new HttpError(409, error instanceof Error ? error.message : 'The copy cannot be made');
      }
      return sendJson(res, 200, driveBackup.status());
    }
    if (route === 'POST /api/backup/drive/code') {
      // A new key: copies from now on open with the new code; older copies keep the old one.
      return sendJson(res, 200, { code: driveBackup.newKey() });
    }
    if (route === 'GET /api/connect/google') {
      const link = googleLink();
      return sendJson(res, 200, { ready: Boolean(googleClient()), connected: Boolean(link), email: link?.email ?? '', services: link?.services ?? [], error: link?.error ?? '', access: googleAccess() });
    }
    if (route === 'POST /api/connect/google/disconnect') {
      const refreshToken = vault.reveal(GOOGLE_REFRESH_NAME);
      if (refreshToken) await googleRevoke(refreshToken, options.fetch ?? fetch);
      vault.delete(GOOGLE_REFRESH_NAME);
      store.setMeta('google_connect', 'null');
      googleForAgent(null, []);
      return sendJson(res, 200, { connected: false });
    }
    // ---- Connections: the services the owner uses and how the agent reaches each one ----
    if (route === 'GET /api/connections') {
      const query = new URL(req.url ?? '/', 'http://faro.invalid').searchParams;
      const fresh = query.get('fresh') === '1';
      if (fresh || !phoneApps || Date.now() - phoneApps.at > 10 * 60_000) {
        const got = await phones.command(undefined, 'apps', {}, 10_000).catch(() => null);
        const list = Array.isArray(got?.apps) ? (got.apps as Array<{ package?: unknown }>) : null;
        if (list) phoneApps = { at: Date.now(), packages: new Set(list.map((a) => String(a.package ?? ''))) };
      }
      const link = googleLink();
      const googleOn = new Set<string>([...(link && !link.error ? link.services : []), ...(vault.list().some((e) => /gmail/i.test(e.name)) ? ['gmail'] : [])]);
      const lang = query.get('lang') === 'en' ? 'en' : 'es';
      return sendJson(res, 200, { services: connectionsView(phoneApps?.packages ?? null, googleOn, lang), phone: phones.list().length > 0, checkedAt: phoneApps?.at ?? null });
    }
    // ---- The AI roles, in one place: the agent's brain, the animated screen, the call's voice,
    // the phone's hands, images and videos (Menu → AI models).
    if (route === 'GET /api/ai-roles') {
      const geminiKey = vault.reveal('gemini');
      const chosen = store.getMeta('voice_model') || '';
      const voiceModel = chosen || (geminiKey ? await pickLiveModel(geminiKey).catch(() => '') : '');
      const voiceModels = geminiKey ? await listLiveModels(geminiKey).catch(() => [] as string[]) : [];
      const config = (await phoneVoice.engine('config.get', {}, 15_000).catch(() => ({}))) as { config?: { agents?: { defaults?: { mediaModels?: Record<string, { primary?: string; fallbacks?: string[] }> } } } };
      const media = config.config?.agents?.defaults?.mediaModels ?? {};
      const order = (m?: { primary?: string; fallbacks?: string[] }) => (m?.primary ? [m.primary, ...(m.fallbacks ?? [])] : []);
      return sendJson(res, 200, {
        companion: store.getMeta('companion_model') || 'same',
        voice: { model: voiceModel.replace(/^models\//, ''), chosen, models: voiceModels, voice: phoneVoice.liveVoice(), hasKey: Boolean(geminiKey) },
        hands: handsChoice(),
        media: { image: order(media.image), video: order(media.video) },
      });
    }
    if (route === 'PUT /api/ai-roles') {
      const body = (await readJson(req).catch(() => ({}))) as { companion?: unknown; voiceModel?: unknown };
      // Each role changes only when it is sent (sending one no longer resets the other).
      if (body.companion !== undefined) {
        const companion = typeof body.companion === 'string' && /^(same|[a-z0-9-]+\/[\w.:-]+)$/i.test(body.companion) ? body.companion : 'same';
        store.setMeta('companion_model', companion);
      }
      if (body.voiceModel !== undefined) {
        // '' = automatic (Google's newest native-audio model); otherwise a model name. From the next call.
        const model = typeof body.voiceModel === 'string' && /^[\w.:-]{0,80}$/.test(body.voiceModel) ? body.voiceModel : '';
        store.setMeta('voice_model', model);
      }
      return sendJson(res, 200, { companion: store.getMeta('companion_model') || 'same', voiceModel: store.getMeta('voice_model') || '' });
    }
    // ---- Care calls: the agent calls the owner by itself, at the times they chose ----------
    if (route === 'GET /api/care') {
      return sendJson(res, 200, { config: care.config(), log: care.history().slice(-20).reverse(), styles: CARE_STYLES, pending: care.pending() });
    }
    if (route === 'PUT /api/care') {
      const body = await readJson(req).catch(() => ({}));
      return sendJson(res, 200, { config: care.setConfig(body) });
    }
    if (route === 'POST /api/care/test') {
      return sendJson(res, 200, { ringing: care.call('test') });
    }
    if (route === 'POST /api/care/answer') {
      const body = (await readJson(req).catch(() => ({}))) as { id?: unknown; answer?: unknown };
      const answers: CareAnswer[] = ['talk', 'auto', 'fine', 'written', 'later'];
      const answer = answers.find((a) => a === body.answer);
      if (typeof body.id !== 'string' || !answer) return sendJson(res, 400, { error: 'id and answer (talk, auto, fine, written, later)' });
      return sendJson(res, 200, { ok: await care.answer(body.id, answer) });
    }
    if (route === 'POST /api/voice/who') {
      const body = (await readJson(req).catch(() => ({}))) as { name?: unknown; minor?: unknown; note?: unknown };
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 40) : '';
      // How to be with them, in the owner's words ("6 años, le encantan los dinosaurios").
      const note = typeof body.note === 'string' ? body.note.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
      phoneVoice.whoChanged(name, body.minor === true, note);
      return sendJson(res, 200, { ok: true });
    }
    if (route === 'POST /api/voice/tap') {
      const body = (await readJson(req).catch(() => ({}))) as { text?: unknown };
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 80) : '';
      if (!text) return sendJson(res, 400, { error: 'text is what was touched' });
      return sendJson(res, 200, { told: phoneVoice.tapped(text) });
    }
    if (route === 'POST /api/voice/say') {
      // A big button on the animated screen during a call: the call's voice gets it as the owner's words.
      const body = (await readJson(req).catch(() => ({}))) as { text?: unknown };
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 400) : '';
      if (!text) return sendJson(res, 400, { error: 'text is what to say' });
      return sendJson(res, 200, { told: phoneVoice.said(text) });
    }
    if (route === 'POST /api/voice/view') {
      const body = (await readJson(req).catch(() => ({}))) as { view?: unknown };
      const view = typeof body.view === 'string' && ['chat', 'companion', 'simple', 'car'].includes(body.view) ? body.view : null;
      if (!view) return sendJson(res, 400, { error: 'view is chat, companion, simple or car' });
      phoneVoice.viewChanged(view);
      return sendJson(res, 200, { view });
    }
    if (route === 'POST /api/voice/session') {
      const body = (await readJson(req).catch(() => ({}))) as { key?: unknown; move?: unknown };
      // The conversation open in Faro when a call starts there (or a mode's): the call talks to it.
      // During a call it moves only when the owner chose it (move: a mode, a conversation picked).
      const key = typeof body.key === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,159}$/.test(body.key) ? body.key : null;
      if (!key) return sendJson(res, 400, { error: 'key is a conversation key' });
      phoneVoice.chooseSession(key, body.move === true);
      return sendJson(res, 200, { key });
    }
    if (route === 'POST /api/phones/app/cmd') {
      const body = await readJson(req);
      // From the owner's screen only the harmless ones: a look, never a touch.
      if (!isPhoneCommand(body.cmd) || !['info', 'screenshot'].includes(body.cmd)) throw new HttpError(400, 'cmd is info or screenshot');
      try {
        const result = await phones.command(typeof body.phone === 'string' ? body.phone : undefined, body.cmd, body.cmd === 'screenshot' ? { maxSide: 900 } : {});
        return sendJson(res, 200, result);
      } catch (error) {
        if (error instanceof PhoneError) throw new HttpError(error.status, error.message);
        throw error;
      }
    }

    // ---- the app's icon -------------------------------------------------------------
    // Drawn by the owner's browser from the agent's picture (Faro has no image tools of its own),
    // checked to be PNGs of the right size, and served publicly as the installed app's icon.
    if (route === 'PUT /api/app-icon') {
      const body = await readJson(req, 6 * 1024 * 1024);
      const icons = (body.icons ?? {}) as Record<string, unknown>;
      const decoded: Array<[string, Buffer]> = [];
      for (const name of APP_ICONS) {
        const data = String(icons[name] ?? '');
        const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(data);
        if (!match) throw new HttpError(400, `Missing or invalid ${name}`);
        const png = Buffer.from(match[1]!, 'base64');
        const size = Number(/(\d+)\.png$/.exec(name)![1]);
        if (png.length > 1_500_000 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size) {
          throw new HttpError(400, `${name} is not a ${size}×${size} PNG`);
        }
        decoded.push([name, png]);
      }
      fs.mkdirSync(appIconDir, { recursive: true, mode: 0o750 });
      for (const [name, png] of decoded) fs.writeFileSync(path.join(appIconDir, name), png, { mode: 0o640 });
      store.setMeta('app_icon_source', String(body.source ?? '').slice(0, 300));
      brandPhoneApp();
      return sendJson(res, 200, { ok: true });
    }

    // ---- files deleted from the Library -------------------------------------------
    // faro-core cannot reach the agent's workspace. It leaves a request that the agent's own
    // account carries out (faro-trash), moving the file to a trash kept for 30 days.
    // ---- documents: the owner's important papers, sealed, shown after a passkey check ----
    if (pathname === '/api/documents' || pathname.startsWith('/api/documents/')) {
      // The owner: a passkey device, or the administrator signed in with Google (whose phone
      // opens them with its own fingerprint key, below). Members never see them.
      if (!auth.credential && !(auth.user && auth.admin)) throw new HttpError(403, 'Documents open only on the owner\'s devices');
      const token = sessionToken(req) ?? '';
      const unlocked = () => (documentsUnlocked.get(token) ?? 0) > Date.now();
      /** How this device opens them: its passkey, the documents key of a phone, or not yet. */
      const fingerprint = () => (auth.credential ? 'device' : documentKeys.get() ? 'ready' : 'none');
      if (route === 'GET /api/documents') {
        documents.importDrop(documentsDrop, (line) => console.log(line));
        return sendJson(res, 200, { documents: documents.list(), unlocked: unlocked(), fingerprint: fingerprint() });
      }
      // Turning on the fingerprint for documents, from Faro Phone only (the key's origin is the
      // app's signing key, so a stolen Google session in a browser cannot add one).
      if (route === 'POST /api/documents/key/options') {
        if (auth.credential) throw new HttpError(409, 'This device already opens them with its passkey');
        if (!phoneAppFingerprint()) throw new HttpError(409, 'Open Faro inside Faro Phone to use your fingerprint');
        const existing = documentKeys.get();
        const options = await generateRegistrationOptions({
          rpName: systemName(),
          rpID: config.rpId,
          userName: 'documents',
          userDisplayName: `${systemName()} · documents`,
          userID: store.ownerHandle(),
          attestationType: 'none',
          excludeCredentials: existing ? [{ id: existing.id, transports: existing.transports as AuthenticatorTransport[] }] : [],
          authenticatorSelection: { residentKey: 'preferred', userVerification: 'required', authenticatorAttachment: 'platform' },
        });
        return sendJson(res, 200, { flowId: newFlow({ kind: 'dockey', challenge: options.challenge }), options });
      }
      if (route === 'POST /api/documents/key/verify') {
        limitSecret(req);
        if (auth.credential) throw new HttpError(409, 'This device already opens them with its passkey');
        const fingerprintOfApp = phoneAppFingerprint();
        if (!fingerprintOfApp) throw new HttpError(409, 'Open Faro inside Faro Phone to use your fingerprint');
        const body = await readJson(req);
        const flow = takeFlow(body.flowId, 'dockey');
        let verification;
        try {
          verification = await verifyRegistrationResponse({
            response: body.response as Parameters<typeof verifyRegistrationResponse>[0]['response'],
            expectedChallenge: flow.challenge,
            expectedOrigin: webAuthnOrigins().filter((origin) => origin.startsWith('android:apk-key-hash:')),
            expectedRPID: config.rpId,
            requireUserVerification: true,
          });
        } catch {
          throw new HttpError(400, 'Open Faro inside Faro Phone to use your fingerprint');
        }
        if (!verification.verified || !verification.registrationInfo) throw new HttpError(400, 'The fingerprint could not be set up');
        const { credential } = verification.registrationInfo;
        documentKeys.set({ id: credential.id, publicKey: credential.publicKey, counter: credential.counter, transports: credential.transports ?? [] });
        console.log(`documents: fingerprint key set on a phone (${auth.label})`);
        documentsUnlocked.set(token, Date.now() + DOCUMENTS_UNLOCK_MS);
        return sendJson(res, 200, { unlocked: true, fingerprint: 'ready' });
      }
      if (route === 'POST /api/documents/unlock/options') {
        const keys = [...store.listCredentials(), ...(documentKeys.get() ? [documentKeys.get()!] : [])];
        const options = await generateAuthenticationOptions({
          rpID: config.rpId,
          userVerification: 'required',
          allowCredentials: keys.map((k) => ({ id: k.id, transports: k.transports as AuthenticatorTransport[] })),
        });
        return sendJson(res, 200, { flowId: newFlow({ kind: 'unlock', challenge: options.challenge }), options });
      }
      if (route === 'POST /api/documents/unlock/verify') {
        limitSecret(req);
        const body = await readJson(req);
        const flow = takeFlow(body.flowId, 'unlock');
        const response = body.response as Parameters<typeof verifyAuthenticationResponse>[0]['response'];
        const id = typeof response?.id === 'string' ? response.id : '';
        const docKey = id ? documentKeys.find(id) : undefined;
        const credential = (id ? store.getCredential(id) : undefined) ?? docKey;
        if (!credential) throw new HttpError(401, 'This passkey is not registered here');
        let verified = false;
        try {
          const check = await verifyAuthenticationResponse({
            response,
            expectedChallenge: flow.challenge,
            expectedOrigin: webAuthnOrigins(),
            expectedRPID: config.rpId,
            requireUserVerification: true,
            credential: { id: credential.id, publicKey: new Uint8Array(credential.publicKey), counter: credential.counter, transports: credential.transports as AuthenticatorTransport[] },
          });
          verified = check.verified;
          if (verified) {
            if (docKey) documentKeys.touch(docKey.id, check.authenticationInfo.newCounter);
            else store.touchCredential(credential.id, check.authenticationInfo.newCounter);
          }
        } catch {
          verified = false;
        }
        if (!verified) throw new HttpError(401, 'The passkey check failed');
        for (const [key, until] of documentsUnlocked) if (until <= Date.now()) documentsUnlocked.delete(key);
        documentsUnlocked.set(token, Date.now() + DOCUMENTS_UNLOCK_MS);
        return sendJson(res, 200, { unlocked: true, until: Date.now() + DOCUMENTS_UNLOCK_MS });
      }
      if (route === 'POST /api/documents/lock') {
        documentsUnlocked.delete(token);
        return sendJson(res, 200, { unlocked: false });
      }
      if (route === 'POST /api/documents') {
        const name = (() => {
          try {
            return decodeURIComponent(String(req.headers['x-file-name'] ?? ''));
          } catch {
            return '';
          }
        })();
        const mime = mimeFor(name, String(req.headers['content-type'] ?? ''));
        if (!mime) throw new HttpError(400, 'Add a PDF or a picture');
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += (chunk as Buffer).length;
          if (size > MAX_DOCUMENT_BYTES) throw new HttpError(413, 'That file is larger than 30 MB');
          chunks.push(chunk as Buffer);
        }
        if (size === 0) throw new HttpError(400, 'That file is empty');
        const header = (key: string) => {
          try {
            return decodeURIComponent(String(req.headers[key] ?? ''));
          } catch {
            return '';
          }
        };
        const replaces = header('x-doc-replaces');
        const data = Buffer.concat(chunks);
        const doc = replaces
          ? documents.replace(replaces, data, mime)
          : documents.add(data, { title: cleanTitle(header('x-doc-title'), path.basename(name, path.extname(name)).slice(0, 80) || 'Document'), category: cleanCategory(header('x-doc-category')), mime, expires: cleanExpires(header('x-doc-expires')), source: 'owner' });
        if (!doc) throw new HttpError(404, 'That document is not here');
        return sendJson(res, 201, { document: doc });
      }
      const match = /^\/api\/documents\/([A-Za-z0-9_-]{6,32})(\/file)?$/.exec(pathname);
      if (!match) throw new HttpError(404, 'Not found');
      const id = match[1]!;
      if (match[2]) {
        if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed');
        if (!unlocked()) throw new HttpError(423, 'Confirm with your fingerprint or PIN first');
        const doc = documents.get(id);
        const data = doc ? documents.read(id) : undefined;
        if (!doc || !data) throw new HttpError(404, 'That document is not here');
        res.writeHead(200, { 'Content-Type': doc.mime, 'Content-Length': data.length, 'Cache-Control': 'no-store, private', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' });
        return void res.end(data);
      }
      if (req.method === 'PATCH') {
        const body = await readJson(req);
        const doc = documents.update(id, {
          title: body.title === undefined ? undefined : cleanTitle(body.title) || undefined,
          category: body.category === undefined ? undefined : cleanCategory(body.category),
          expires: body.expires === undefined ? undefined : cleanExpires(body.expires),
        });
        if (!doc) throw new HttpError(404, 'That document is not here');
        return sendJson(res, 200, { document: doc });
      }
      if (req.method === 'DELETE') {
        if (!unlocked()) throw new HttpError(423, 'Confirm with your fingerprint or PIN first');
        if (!documents.remove(id)) throw new HttpError(404, 'That document is not here');
        return sendJson(res, 200, { ok: true });
      }
      throw new HttpError(405, 'Method not allowed');
    }

    if (route === 'POST /api/files/trash') {
      if (!auth.admin) throw new HttpError(403, 'Only the owner deletes the agent\'s files');
      const requests = config.agentInboxDir ? path.join(config.agentInboxDir, 'trash-requests') : '';
      if (!requests || !fs.existsSync(requests)) throw new HttpError(409, 'This installation cannot delete files yet. Update it from the menu.');
      // One file, or many at once (the Library's "delete chosen"): one request, one answer line each.
      const body = await readJson(req);
      const many = Array.isArray(body.paths);
      const files = (many ? (body.paths as unknown[]) : [body.path]).map((p) => String(p ?? '').replace(/^\/+/, ''));
      if (!files.length || files.length > 500) throw new HttpError(400, 'Choose between 1 and 500 files');
      for (const file of files) {
        if (!file || file.length > 1024 || /[\u0000-\u001f]/.test(file) || file.split('/').some((part) => part === '..' || part.startsWith('.'))) {
          throw new HttpError(400, 'That is not a file in the agent\'s workspace');
        }
        // The agent's core files (who it is, what it remembers, its skills) are edited, never deleted.
        if (CORE_AGENT_FILES.has(file)) throw new HttpError(403, 'This is one of the agent\'s core files: it can be edited, not deleted');
      }
      const id = randomBytes(12).toString('hex');
      fs.writeFileSync(path.join(requests, `${id}.req`), `${files.join('\n')}\n`, { mode: 0o640 });
      const done = path.join(requests, `${id}.done`);
      for (let waited = 0; waited < 10_000 + files.length * 200; waited += 250) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (!fs.existsSync(done)) continue;
        const answers = fs.readFileSync(done, 'utf8').trim().split('\n');
        fs.rmSync(done, { force: true });
        const failed = files.flatMap((file, i) => ((answers[i] ?? '').trim() === 'ok' ? [] : [{ path: file, error: (answers[i] ?? '').replace(/^error:\s*/, '') || 'not deleted' }]));
        if (many) return sendJson(res, 200, { ok: files.length - failed.length, failed });
        if (!failed.length) return sendJson(res, 200, { ok: true });
        throw new HttpError(422, failed[0]!.error);
      }
      fs.rmSync(path.join(requests, `${id}.req`), { force: true });
      throw new HttpError(504, 'The server did not answer in time; try again');
    }

    // ---- the browser the owner and the agent share ------------------------------
    if (pathname === '/api/browser/tabs' || pathname.startsWith('/api/browser/tabs/')) {
      if (!auth.admin) throw new HttpError(403, 'Only the owner uses the shared browser');
      try {
        if (route === 'GET /api/browser/tabs') return sendJson(res, 200, { tabs: await sharedBrowser.tabs() });
        if (route === 'POST /api/browser/tabs') {
          const url = browsableUrl(String((await readJson(req)).url ?? ''));
          if (!url) throw new HttpError(400, 'Only web addresses (http or https) open here');
          return sendJson(res, 201, { tab: await sharedBrowser.open(url) });
        }
        if (req.method === 'DELETE') {
          await sharedBrowser.close(decodeURIComponent(pathname.slice('/api/browser/tabs/'.length)));
          return sendJson(res, 200, { ok: true });
        }
      } catch (error) {
        if (error instanceof BrowserUnavailable) throw new HttpError(503, error.message);
        throw error;
      }
    }

    // ---- secrets the agent reads for itself -----------------------------------
    // The engine's own secret store only puts a secret into web requests to named hosts; it never
    // hands one to the agent. A mail password for IMAP, a key a command-line tool reads, cannot be
    // used that way. Those are left here as files only the agent's account can read: typed by the
    // owner in this interface, never written in a conversation.
    if (pathname === '/api/agent-secrets' || pathname.startsWith('/api/agent-secrets/')) {
      if (!auth.admin) throw new HttpError(403, 'Only the owner manages the agent\'s secrets');
      const inbox = config.agentInboxDir;
      if (!inbox || !fs.existsSync(inbox)) throw new HttpError(409, 'This installation has nowhere to leave files for the agent. Update it from the server console.');
      const dir = path.join(inbox, 'secrets');
      const list = () =>
        fs.existsSync(dir)
          ? fs
              .readdirSync(dir)
              .filter((name) => AGENT_SECRET_NAME.test(name))
              .sort()
              .map((name) => ({ name, path: path.join(dir, name), updatedAt: Math.round(fs.statSync(path.join(dir, name)).mtimeMs) }))
          : [];
      if (route === 'GET /api/agent-secrets') return sendJson(res, 200, { secrets: list() });
      const name = decodeURIComponent(pathname.slice('/api/agent-secrets/'.length));
      if (!AGENT_SECRET_NAME.test(name)) throw new HttpError(400, 'Use a name in capitals, numbers and underscores, like GMAIL_APP_PASSWORD');
      const file = path.join(dir, name);
      if (req.method === 'PUT') {
        const { secret } = await readJson(req);
        if (typeof secret !== 'string' || !secret.trim() || secret.length > 4096 || /[\r\n]/.test(secret.trim())) throw new HttpError(400, 'Write the secret on one line');
        // No chmod on the folder: it inherits the agent's group from the inbox, and must keep doing so.
        fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
        fs.writeFileSync(file, `${secret.trim()}\n`, { mode: 0o640 });
        fs.chmodSync(file, 0o640);
        return sendJson(res, 200, { secrets: list() });
      }
      if (req.method === 'DELETE') {
        fs.rmSync(file, { force: true });
        return sendJson(res, 200, { secrets: list() });
      }
      throw new HttpError(405, 'Method not allowed');
    }

    if (pathname.startsWith('/api/vault/')) {
      const name = decodeURIComponent(pathname.slice('/api/vault/'.length));
      if (!isValidVaultName(name)) throw new HttpError(400, 'Use a short name: lowercase letters, numbers and dashes');
      if (name.startsWith('faro-')) throw new HttpError(400, 'Names starting with "faro-" are reserved for the system');
      if (method === 'PUT') {
        const { secret } = await readJson(req);
        if (!isValidSecret(secret)) throw new HttpError(400, 'That does not look like a key: 8 to 512 characters, no spaces');
        vault.set(name, secret);
        if (name === 'xai' || name === 'gemini') void syncMedia().catch((e: unknown) => console.warn(`media models: ${e instanceof Error ? e.message : 'failed'}`));
        return sendJson(res, 200, hubView());
      }
      if (method === 'DELETE') {
        if (!vault.delete(name)) throw new HttpError(404, 'No key under that name');
        if (name === 'xai' || name === 'gemini') void syncMedia().catch((e: unknown) => console.warn(`media models: ${e instanceof Error ? e.message : 'failed'}`));
        return sendJson(res, 200, hubView());
      }
    }

    if (pathname.startsWith('/api/providers/')) {
      const [id, action] = pathname.slice('/api/providers/'.length).split('/');
      if (!isApiTarget(id)) throw new HttpError(404, 'Unknown provider');
      try {
        if (method === 'GET' && action === 'models') return sendJson(res, 200, { models: await router.listModels(id) });
        if (method === 'PATCH' && action === undefined) {
          const { model } = await readJson(req);
          router.setModel(id, typeof model === 'string' ? model : '');
          return sendJson(res, 200, hubView());
        }
      } catch (error) {
        if (error instanceof RouterError) throw new HttpError(error.status, error.message);
        throw error;
      }
    }

    if (route === 'POST /api/translate') {
      const { texts, to } = await readJson(req);
      if (to !== 'es' && to !== 'en') throw new HttpError(400, 'Unknown language');
      if (!Array.isArray(texts) || texts.length > 60 || !texts.every((x) => typeof x === 'string' && x.length <= 8000)) throw new HttpError(400, 'Texts missing or too long');
      if (!router.canTranslate()) return sendJson(res, 200, { texts, translated: false });
      try {
        return sendJson(res, 200, { texts: await router.translate(texts as string[], to), translated: true });
      } catch (error) {
        if (error instanceof RouterError) return sendJson(res, 200, { texts, translated: false, error: error.message });
        throw error;
      }
    }

    if (route === 'POST /api/ask') {
      const { prompt, target, spoken } = await readJson(req);
      if (typeof prompt !== 'string') throw new HttpError(400, 'Write a task first');
      if (target !== undefined && target !== 'auto' && target !== 'agent' && !isApiTarget(target)) throw new HttpError(400, 'Unknown target');
      try {
        return sendJson(res, 200, await router.ask(prompt, target ?? 'auto', auth.taskOwner, Date.now(), spoken === true));
      } catch (error) {
        if (error instanceof RouterError) throw new HttpError(error.status, error.message);
        throw error;
      }
    }

    // ---- the brain: the owner's context, memory and skills, kept in their Git repository ----
    if (pathname === '/api/brain' || pathname.startsWith('/api/brain/')) {
      try {
        if (route === 'GET /api/brain') return sendJson(res, 200, brain.status());
        if (route === 'PUT /api/brain/repo') {
          await brain.setRepo((await readJson(req)).repo);
          return sendJson(res, 200, brain.status());
        }
        if (route === 'POST /api/brain/sync') return sendJson(res, 200, await brain.sync());
        if (route === 'GET /api/brain/file') {
          const file = new URL(req.url ?? '/', 'http://faro.invalid').searchParams.get('path') ?? '';
          return sendJson(res, 200, { path: file, content: brain.read(file) });
        }
        if (route === 'PUT /api/brain/file') {
          const body = await readJson(req);
          return sendJson(res, 200, await brain.write(body.path, body.content));
        }
        if (route === 'POST /api/brain/file/remove') return sendJson(res, 200, await brain.remove((await readJson(req)).path));
      } catch (error) {
        if (error instanceof BrainError) throw new HttpError(error.status, error.message);
        throw error;
      }
    }

    if (route === 'DELETE /api/ask/history') {
      router.clearHistory(auth.taskOwner);
      return sendJson(res, 200, hubView());
    }

    throw new HttpError(404, 'Not found');
  }

  const appIconDir = path.join(config.dataDir, 'app-icon');
  const appIconVersion = () => {
    try {
      return String(Math.floor(fs.statSync(path.join(appIconDir, 'icon-512.png')).mtimeMs));
    } catch {
      return '';
    }
  };

  /** The app as phones install it: named after the agent, with its picture as the icon once there is one. */
  function sendManifest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const agent = agentName();
    const v = appIconVersion();
    const q = v ? `?v=${v}` : '';
    const body = JSON.stringify({
      id: '/faro-os',
      name: `${agent} · ${systemName()}`,
      short_name: agent.length <= 12 ? agent : agent.slice(0, 12),
      description: systemName(),
      start_url: '/faro/',
      scope: '/',
      display: 'standalone',
      background_color: '#0b0f1a',
      theme_color: '#0b0f1a',
      icons: [
        { src: `/faro/icon-192.png${q}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: `/faro/icon-512.png${q}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: `/faro/icon-maskable-512.png${q}`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ...(v ? [] : [{ src: '/faro/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }]),
      ],
    });
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
    let relative: string;
    try {
      relative = decodeURIComponent(pathname);
    } catch {
      throw new HttpError(400, 'Bad path');
    }
    let file = path.join(config.shellDir, path.normalize(relative));
    // path.join already collapses "..", this is the belt to that pair of braces.
    if (file !== config.shellDir && !file.startsWith(config.shellDir + path.sep)) throw new HttpError(403, 'Forbidden');
    const hasExtension = path.extname(file) !== '';
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (hasExtension) throw new HttpError(404, 'Not found');
      file = path.join(config.shellDir, 'index.html'); // client-side routes
    }
    if (!fs.existsSync(file)) {
      // Mid-update (or a first install still building): a page that tries again by itself,
      // never a dead end the owner has to back out of.
      if (!hasExtension) {
        res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '3' });
        return void res.end(
          req.method === 'HEAD'
            ? undefined
            : '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="3"><title>Faro</title>' +
                '<body style="margin:0;display:grid;place-items:center;min-height:100vh;font:16px system-ui;background:#0b0f1a;color:#e8e6e3;text-align:center">' +
                '<p>Updating… / Actualizando…<br><small style="opacity:.6">This page reloads by itself. / Esta página se recarga sola.</small></p>',
        );
      }
      throw new HttpError(503, 'The interface has not been installed yet');
    }
    // Built files and the face models never change under the same name: kept by the browser.
    const immutable = relative.startsWith('/assets/') || relative.startsWith('/models/');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') return void res.end();
    fs.createReadStream(file).pipe(res);
  }

  /** Faro's own pages and API carry Faro's security headers; the engine's pages keep the engine's. */
  function setFaroHeaders(res: http.ServerResponse): void {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  }

  const server = http.createServer((req, res) => {
    if (!config.dev) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    const pathname = new URL(req.url ?? '/', 'http://faro.invalid').pathname;

    if (pathname === '/faro') {
      res.writeHead(308, { Location: '/faro/' });
      return void res.end();
    }

    // One installable app on this address, Faro's: the engine's own manifest would offer a second
    // app over the same pages, and phones then ask which one should open them.
    if ((pathname === '/manifest.webmanifest' || pathname === '/manifest.json') && (req.method === 'GET' || req.method === 'HEAD')) {
      setFaroHeaders(res);
      return sendManifest(req, res);
    }

    // Tells Android that Faro Phone, signed by this server, may use this site's passkeys.
    if (pathname === '/.well-known/assetlinks.json' && (req.method === 'GET' || req.method === 'HEAD')) {
      const fingerprint = phoneAppFingerprint();
      const links = fingerprint
        ? [
            {
              relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
              target: { namespace: 'android_app', package_name: phonePackage(), sha256_cert_fingerprints: [fingerprint] },
            },
          ]
        : [];
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=300' });
      return void res.end(req.method === 'HEAD' ? undefined : JSON.stringify(links));
    }

    if (!pathname.startsWith('/faro/')) {
      // The engine's interface, for signed-in devices only.
      const auth = authenticate(req);
      const wantsHtml = req.method === 'GET' && (req.headers.accept ?? '').includes('text/html');
      // The front door is Faro's chat. The engine's own interface stays at its own addresses.
      if (auth && pathname === '/' && wantsHtml) {
        res.writeHead(302, { Location: '/faro/', 'Cache-Control': 'no-store' });
        return void res.end();
      }
      // Members ask through Faro's single box (their own thread). The engine itself, where the
      // owner's conversations are, is the owner's until members have agents of their own.
      if (auth && !auth.admin) {
        res.writeHead(wantsHtml ? 302 : 403, wantsHtml ? { Location: '/faro/', 'Cache-Control': 'no-store' } : { 'Cache-Control': 'no-store' });
        return void res.end();
      }
      // Links into the engine's own pages (a scheduled task's "Inspect" link in a message, an old
      // bookmark) open the same place in Faro. "?engine-ui" still opens the engine's page.
      const engineRoute = /^\/(automations|chat|sessions|settings|agents|channels|logs|skills|nodes|instances|config|usage|cron|overview)(\/|$)/.exec(pathname);
      if (auth && wantsHtml && engineRoute && !new URL(req.url ?? '/', 'http://faro.invalid').searchParams.has('engine-ui')) {
        res.writeHead(302, { Location: engineRoute[1] === 'automations' || engineRoute[1] === 'cron' ? '/faro/#plans=tasks' : '/faro/', 'Cache-Control': 'no-store' });
        return void res.end();
      }
      if (auth) {
        return proxyToEngine({ req, res, config, clientIp: clientIpFor(config, clientIp(req)), cookieName, user: engineIdentity(auth) });
      }
      const wantsPage = req.method === 'GET' && (req.headers.accept ?? '').includes('text/html');
      res.writeHead(wantsPage ? 302 : 401, wantsPage ? { Location: '/faro/', 'Cache-Control': 'no-store' } : { 'Cache-Control': 'no-store' });
      return void res.end();
    }

    setFaroHeaders(res);
    const local = pathname.slice('/faro'.length); // "/api/…" or a shell path

    // The installable app. Public: a phone reads it before signing in.
    if (local === '/manifest.webmanifest' && (req.method === 'GET' || req.method === 'HEAD')) return sendManifest(req, res);
    // The app's icons: the agent's picture once the owner has one, Faro's light until then.
    const icon = APP_ICONS.find((name) => local === `/${name}`);
    if (icon && (req.method === 'GET' || req.method === 'HEAD') && fs.existsSync(path.join(appIconDir, icon))) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
      if (req.method === 'HEAD') return void res.end();
      return void fs.createReadStream(path.join(appIconDir, icon)).pipe(res);
    }
    // The Faro Phone page a phone opens from the QR code (no sign-in: the key in the address is the link).
    const linkPage = /^\/link\/([A-Za-z0-9_-]{20,})(\/faro-phone\.apk)?$/.exec(local);
    if (linkPage && (req.method === 'GET' || req.method === 'HEAD')) {
      if (!globalLimiter.take(clientIp(req))) return sendJson(res, 429, { error: 'Too many requests' });
      return servePhoneLink(req, res, linkPage[1] as string, !!linkPage[2]);
    }
    const run = local.startsWith('/api/')
      ? handleApi(req, res, local)
      : Promise.resolve().then(() => serveStatic(req, res, local));
    run.catch((error: unknown) => {
      if (res.headersSent) return void res.destroy();
      if (error instanceof HttpError) {
        for (const [key, value] of Object.entries(error.headers)) res.setHeader(key, value);
        return sendJson(res, error.status, { error: error.message });
      }
      console.error('[faro-core] unhandled error', error);
      sendJson(res, 500, { error: 'Internal error' });
    });
  });

  /** The page (or the app download) behind a Faro Phone QR code. */
  function servePhoneLink(req: http.IncomingMessage, res: http.ServerResponse, key: string, apk: boolean): void {
    const valid = phoneAppKeys().includes(hashKey(key));
    const state = !phonesOn() ? 'off' : valid ? 'ok' : 'expired';
    if (apk) {
      if (state !== 'ok') return sendJson(res, 404, { error: 'This link has expired' });
      const file = path.join(config.phoneBuildDir, 'faro-phone.apk');
      if (!fs.existsSync(file) && config.phoneApp) {
        res.writeHead(302, { Location: config.phoneApp.url, 'Cache-Control': 'no-store' });
        return void res.end();
      }
      let size = 0;
      try {
        size = fs.statSync(file).size;
      } catch {
        return sendJson(res, 404, { error: 'The app is not ready yet' });
      }
      res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': String(size), 'Content-Disposition': 'attachment; filename="faro-phone.apk"', 'Cache-Control': 'no-store' });
      if (req.method === 'HEAD') return void res.end();
      return void fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    }
    const socket = `${config.origin.replace(/^http/, 'ws')}/faro-phone-app/${key}`;
    const html = renderPhoneLinkPage({
      lang: phoneLinkLanguage(req.headers['accept-language']),
      agent: agentName(),
      host: new URL(config.origin).host,
      state,
      apkUrl: `/faro/link/${key}/faro-phone.apk`,
      appLink: `farophone://pair?url=${encodeURIComponent(socket)}`,
      selfUrl: `${config.origin}/faro/link/${key}`,
      android: /Android/i.test(req.headers['user-agent'] ?? ''),
      packageName: phonePackage(),
    });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
    res.end(req.method === 'HEAD' ? undefined : html);
  }

  const phones = new PhoneChannel({
    server,
    config,
    clientIp,
    agentName,
    inboxDir: config.agentInboxDir,
    keyHashFor: (key) => {
      const hash = hashKey(key);
      return phonesOn() && phoneAppKeys().includes(hash) ? hash : undefined;
    },
  });
  const phoneVoice = new PhoneVoice(config, phones, agentName);
  phoneVoice.liveKey = () => vault.reveal('gemini') ?? null;
  // The apps on the owner's phone (for Connections), looked at now and then.
  let phoneApps: { at: number; packages: Set<string> } | null = null;
  // Care calls: on the schedule the owner chose, the phone rings with the agent's face.
  const care = new Care({
    load: () => store.getMeta('care'),
    save: (json) => store.setMeta('care', json),
    loadLog: () => store.getMeta('care_log'),
    saveLog: (json) => store.setMeta('care_log', json),
    ring: (card) => {
      if (!phones.list().length) return false;
      phones.toAll({ type: 'card', card });
      return true;
    },
    inCall: () => phones.inCall(),
    write: async (note) => {
      await phoneVoice.engine('chat.send', { sessionKey: 'main', message: `[care] ${note}`, deliver: false, thinking: 'low', idempotencyKey: randomBytes(12).toString('hex') });
    },
    log: (line) => phoneVoice.logCall(line),
  });
  phoneVoice.onCare = (action, args) => care.change(action, args);
  setInterval(() => care.tick(), 30_000).unref();
  // The host's own AI for an owner with none (YoYoClaw: family it lets use Faro for free).
  const houseState: { provider: string; model: string; voice: boolean; status: 'none' | 'pending' | 'ready' | 'error'; error: string } = { provider: '', model: '', voice: false, status: 'none', error: '' };
  let applyHouse: (force: boolean) => Promise<void> = async () => undefined;
  {
    const house = houseAiFrom();
    const meta = { get: (k: string) => store.getMeta(k), set: (k: string, v: string) => store.setMeta(k, v), delete: (k: string) => store.deleteMeta(k) };
    // Its Gemini key too, for the realtime voice of calls: at once, it needs no engine.
    const voiceNote = applyHouseGemini(houseGeminiFrom(), vault, meta);
    console.log(`host Gemini: ${voiceNote}`);
    houseState.voice = store.getMeta('house_gemini') === '1';
    if (house) Object.assign(houseState, { provider: house.provider, model: house.model, status: 'pending' as const });
    applyHouse = (force: boolean) =>
      applyHouseAi((m, p, t) => phoneVoice.engine(m, p, t), house, meta, force).then(
        (note) => {
          console.log(`host AI: ${note}`);
          Object.assign(houseState, { status: house ? 'ready' : 'none', error: '' });
        },
        (e: unknown) => {
          const error = e instanceof Error ? e.message : String(e);
          console.warn(`host AI: ${error}`);
          Object.assign(houseState, { status: 'error', error });
          throw e;
        },
      );
    if (house || store.getMeta('house_ai')) {
      let tries = 0;
      const attempt = () =>
        void applyHouse(false).catch(() => {
          if (++tries < 10) setTimeout(attempt, 60_000).unref();
        });
      setTimeout(attempt, 20_000).unref();
    }
  }
  // Images and short videos: the engine gets the vault's image keys and an order, cheapest first.
  const syncMedia = async (): Promise<void> => {
    const result = await syncMediaModels((m, p, t) => phoneVoice.engine(m, p, t), { gemini: vault.reveal('gemini'), xai: vault.reveal('xai') }, store.getMeta('media_models_auto'));
    if (result.written) store.setMeta('media_models_auto', result.written);
    console.log(`media models: ${result.note}`);
  };
  {
    // At start the engine may still be starting: a few tries, a minute apart.
    let tries = 0;
    const attempt = () => void syncMedia().catch((e: unknown) => {
      if (++tries < 10) setTimeout(attempt, 60_000).unref();
      else console.warn(`media models: ${e instanceof Error ? e.message : 'failed'}`);
    });
    setTimeout(attempt, 20_000).unref();
  }
  phoneVoice.liveVoice = () => store.getMeta('live_voice') ?? DEFAULT_LIVE_VOICE;
  // The call's model: the one the owner chose in Menu → AI models, or Google's newest native-audio one.
  phoneVoice.liveModel = async (key: string) => store.getMeta('voice_model') || pickLiveModel(key);
  phoneVoice.liveTone = () => toneInstruction(readLiveTone(store.getMeta('live_tone')));
  // The phone's hands: a fast model that does a whole task on the phone (chosen in Settings → Voice).
  const usage = new Usage(store);
  const hands = new PhoneHands(phones, (provider) => vault.reveal(provider) ?? null);
  const handsChoice = (): HandsChoice => {
    try {
      const saved = JSON.parse(store.getMeta('phone_hands') ?? '{}') as Partial<HandsChoice>;
      if ((saved.provider === 'gemini' || saved.provider === 'anthropic') && typeof saved.model === 'string' && saved.model) return { provider: saved.provider, model: saved.model };
    } catch {
      /* not set */
    }
    return { provider: 'agent', model: '' };
  };
  let geminiHandsModels: { at: number; list: HandsModel[] } | null = null;
  const handsModels = async (): Promise<HandsModel[]> => {
    const key = vault.reveal('gemini');
    if (!key) return [];
    if (geminiHandsModels && Date.now() - geminiHandsModels.at < 3_600_000) return geminiHandsModels.list;
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(10_000) });
    const body = (await response.json().catch(() => ({}))) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
    const list = chooseHandsModels(body.models ?? []);
    geminiHandsModels = { at: Date.now(), list };
    return list;
  };
  // While the hands work, the phone shows a Stop button on the bubble (and Stop there ends the task).
  const withHands = async <T extends { steps?: number }>(work: () => Promise<T>): Promise<T> => {
    if (!usage.handsAllowed()) throw new Error("today's tasks for the phone's hands are used up (Settings → Usage): do it step by step");
    phones.toAll({ type: 'hands', on: true });
    usage.add('handsTasks');
    try {
      const result = await work();
      usage.add('handsSteps', result.steps ?? 0);
      return result;
    } finally {
      phones.toAll({ type: 'hands', on: false });
    }
  };
  phones.onTask = async (goal, phoneId) => {
    const result = await withHands(() => hands.run(goal, handsChoice(), phoneId));
    return { ...result };
  };
  phones.onStopHands = () => hands.stop();
  phoneVoice.phoneTask = (goal) => withHands(() => hands.run(goal, handsChoice()));
  phoneVoice.handsOn = () => handsChoice().provider !== 'agent';
  phoneVoice.stopHands = () => hands.stop();

  phones.onAsk = (text, heardMs) => {
    usage.add('agentAsks');
    return phoneVoice.ask(text, heardMs);
  };
  phoneVoice.onUsage = (kind, amount) => usage.add(kind, amount);
  phoneVoice.liveAllowed = () => usage.liveAllowed();
  phones.voiceFor = (text) => phoneVoice.voiceFor(text);
  phones.sayInCall = (text) => phoneVoice.sayInCall(text);
  setTimeout(brandPhoneApp, 10_000).unref();
  setInterval(brandPhoneApp, 10 * 60_000).unref();
  // faro-sudo asks the owner: the phone says so too.
  let rootPending = 0;
  root.subscribe(() => {
    const now = (root.snapshot() as { pending?: unknown[] }).pending?.length ?? 0;
    if (now > rootPending) phones.notify({ kind: 'approval', title: agentName(), body: 'root' });
    rootPending = now;
  });
  phones.onTranscribe = (audio, lang) => transcribe(audio, lang, 'phone');
  phones.onCall = (id, on, lang, session, ask, dropped) => phoneVoice.callChanged(id, on, lang, session, ask, dropped);
  phones.onMenu = () => phoneVoice.carMenu();
  phones.onAudio = (id, pcm) => phoneVoice.audioFromPhone(id, pcm);
  phones.onRinging = (id, state, number, name) => phoneVoice.ringing(id, state, number, name);
  // One phone per Faro: once a phone connects with its key, every other phone's key stops working.
  phones.onAdopted = (keyHash) => {
    if (phoneAppKeys().length !== 1 || phoneAppKeys()[0] !== keyHash) store.setMeta('phone_app_keys', JSON.stringify([keyHash]));
  };
  phones.onInterrupt = (id) => phoneVoice.interrupted(id);
  phones.onAside = (id, text) => phoneVoice.asideWhileWorking(id, text);
  if (options.phoneVoice ?? !config.dev) phoneVoice.start();
  const browserBridge = attachBrowserBridge({
    server,
    config,
    isOwner: (req) => authenticate(req)?.admin === true,
  });
  const bridge = attachEngineBridge({
    server,
    config,
    clientIp,
    // Only the owner talks to the engine directly; members use the single box (see above).
    identityFor: (req) => {
      const auth = authenticate(req);
      return auth?.admin ? engineIdentity(auth) : undefined;
    },
    // A phone's private address stands for the owner while phones are allowed and its key is current.
    phoneIdentity: (key) => (store.getMeta('engine_devices') === 'on' && phoneKeys().includes(hashKey(key)) ? config.engineUser : undefined),
  });

  return {
    server,
    store,
    root,
    vault,
    users,
    brain,
    async close() {
      bridge.close();
      browserBridge.close();
      phones.close();
      phoneVoice.stop();
      root.close();
      if (rootSocket) {
        rootSocket.closeAllConnections();
        await new Promise<void>((resolve) => rootSocket.close(() => resolve()));
      }
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
      store.close();
    },
  };
}
