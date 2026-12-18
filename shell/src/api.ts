import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

export interface Device {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
  current: boolean;
}

export interface SystemState {
  systemName: string;
  agentName: string;
  /** Set on a hosted Faro (YoYoClaw): who issues its sign-in links, and where. */
  managedBy?: string | null;
  managedUrl?: string | null;
  /** A notice from that host (the trial, the payment), shown on top of every view. */
  managedNotice?: { level: 'info' | 'warning'; title: string; body: string; actionLabel?: string; actionUrl?: string } | null;
  /** Calls from Faro Phone go through the engine's realtime voice (FARO_REALTIME_VOICE=on). */
  realtimeVoice?: boolean;
  claimed: boolean;
  authenticated: boolean;
  device: Device | null;
  /** True for a passkey device and for the administrator signed in with Google. */
  admin: boolean;
  /** Set when signed in with Google. */
  user: { email: string; name: string | null } | null;
  /** Whether this server offers sign-in with Google. */
  google: boolean;
  /** Whether the owner has been through the first-run guide (or the system predates it). */
  setupDone: boolean;
  /** The agent picture the installed app's icon was last drawn from (administrator only). */
  appIconSource: string;
  /** Whether the engine's own apps (a paired phone) may connect through Faro's door. */
  engineDevices: boolean;
}

export interface Invite {
  code: string;
  url: string;
  expiresAt: number;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/faro${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(response.status, data.error ?? `Request failed (${response.status})`);
  return data as T;
}

export const translateTexts = (texts: string[], to: 'es' | 'en') => call<{ texts: string[]; translated: boolean }>('POST', '/api/translate', { texts, to });
export interface LiveVoices {
  available: boolean;
  voice: string;
  voices: Array<{ id: string; style: string }>;
  tone: string;
  level: string;
  tones: string[];
  levels: string[];
  /** How the last call sounded (a line of the call log), or null before any call. */
  lastCall?: string | null;
}
export const getLiveVoices = () => call<LiveVoices>('GET', '/api/voice/live');
export const setLiveVoice = (voice: string, tone?: string, level?: string) => call<{ voice: string; tone: string; level: string }>('POST', '/api/voice/live', { voice, tone, level });
/** A sample of a call voice (WAV), said by Gemini Live itself. */
export async function liveVoiceSample(voice: string, text: string, tone?: string, level?: string): Promise<Blob> {
  const response = await fetch('/faro/api/voice/live/sample', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voice, text, tone, level }) });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, body.error ?? `HTTP ${response.status}`);
  }
  return response.blob();
}
export interface HandsSettings {
  provider: 'agent' | 'gemini' | 'anthropic';
  model: string;
  providers: Array<{ id: 'agent' | 'gemini' | 'anthropic'; available: boolean; models: Array<{ id: string; recommended: boolean }> }>;
  recent: Array<{ at: number; goal: string; provider: string; model: string; steps: number; ms: number; thinkMs: number; actMs: number; outcome: string; summary: string }>;
}
export const getHands = () => call<HandsSettings>('GET', '/api/voice/hands');
export const setHands = (provider: string, model: string) => call<{ provider: string; model: string }>('POST', '/api/voice/hands', { provider, model });
export const getState = () => call<SystemState>('GET', '/api/state');
export const logout = () => call<{ ok: true }>('POST', '/api/logout', {});
export const listDevices = () => call<{ devices: Device[] }>('GET', '/api/devices').then((r) => r.devices);
export const removeDevice = (id: string) => call<{ ok: true }>('DELETE', `/api/devices/${encodeURIComponent(id)}`);
export const createInvite = () => call<Invite>('POST', '/api/devices/invite', {});
export const saveNames = (names: { systemName?: string; agentName?: string; setupDone?: boolean; engineDevices?: boolean }) =>
  call<{ systemName: string; agentName: string; setupDone: boolean; engineDevices: boolean }>('PATCH', '/api/settings', names);

type RegistrationOptions = Parameters<typeof startRegistration>[0]['optionsJSON'];
type AuthenticationOptions = Parameters<typeof startAuthentication>[0]['optionsJSON'];

export async function enroll(input: {
  code: string;
  deviceName: string;
  systemName?: string;
  agentName?: string;
}): Promise<void> {
  const { flowId, options } = await call<{ flowId: string; options: RegistrationOptions }>(
    'POST',
    '/api/enroll/options',
    { code: input.code, deviceName: input.deviceName },
  );
  const response = await startRegistration({ optionsJSON: options });
  await call('POST', '/api/enroll/verify', {
    flowId,
    response,
    systemName: input.systemName,
    agentName: input.agentName,
  });
}

export async function signIn(): Promise<void> {
  const { flowId, options } = await call<{ flowId: string; options: AuthenticationOptions }>(
    'POST',
    '/api/login/options',
    {},
  );
  const response = await startAuthentication({ optionsJSON: options });
  await call('POST', '/api/login/verify', { flowId, response });
}

/** A readable default so the device list is useful without typing anything. */
export function guessDeviceName(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? /Mobile/.test(ua)
          ? 'Android phone'
          : 'Android tablet'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows PC'
            : /Linux/.test(ua)
              ? 'Linux PC'
              : 'Device';
  return `${device} · ${browser}`;
}

export interface RootRequest {
  id: string;
  argv: string[];
  cwd: string;
  createdAt: number;
  expiresAt: number;
}

export interface RootAudit {
  id: number;
  argv: string[];
  cwd: string;
  decision: 'approved' | 'denied' | 'expired' | 'rule' | 'trusted';
  decidedBy: string | null;
  createdAt: number;
  exitCode: number | null;
}

export interface RootState {
  /** 0 = ask every time, otherwise the epoch-ms the trust window closes (at most a day). */
  trustUntil: number;
  pending: RootRequest[];
  /** Always-allow rules: that command, in that folder, with those very files. */
  rules: Array<{ argv: string[]; cwd: string; files: Record<string, string> }>;
  audit: RootAudit[];
}

export const getRoot = () => call<RootState>('GET', '/api/root');
export const answerRoot = (id: string, approve: boolean, remember = false) =>
  call<{ ok: true }>('POST', `/api/root/requests/${encodeURIComponent(id)}`, { approve, remember });
export const setRootTrust = (minutes: number | null) => call<RootState>('PATCH', '/api/root/trust', { minutes });
export const removeRootRule = (argv: string[], cwd: string) => call<RootState>('POST', '/api/root/rules/remove', { argv, cwd });

/** Shell-style rendering of an argv, for display only. */
export function formatCommand(argv: string[]): string {
  return argv.map((part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : `'${part.replaceAll("'", "'\\''")}'`)).join(' ');
}

export interface UpdateStatus {
  installed: { commit: string; date: string; repo: string } | null;
  latest: { commit: string; date: string; summary: string } | null;
  available: boolean;
  updating: boolean;
  /** False when this install has no update unit: it must be updated from the server console. */
  canUpdate: boolean;
  /** Set in a hosted container: who installs its updates (a new image). */
  managedBy?: string | null;
  checkedAt: number | null;
  error: string | null;
  /** The last update's check of the release signature (absent before the first signed update). */
  signature?: { verdict: string; at: string; mode: string } | null;
}

export const getUpdate = () => call<UpdateStatus>('GET', '/api/update');
export const restartEngine = () => call<{ restarting: boolean }>('POST', '/api/engine/restart', {});
export const checkUpdate = () => call<UpdateStatus>('POST', '/api/update/check', {});
/** The agent's picture made from a few words (a data: URL), with the image keys in the vault. */
export const makeAvatar = (prompt: string) => call<{ image: string }>('POST', '/api/avatar/generate', { prompt });
export const applyUpdate = () => call<UpdateStatus>('POST', '/api/update/apply', {});

export type Target = 'agent' | 'xai' | 'gemini';
export type ApiTarget = Exclude<Target, 'agent'>;

export interface ProviderState {
  id: ApiTarget;
  configured: boolean;
  /** Last four characters of the stored key. The key itself never comes back from the server. */
  hint: string | null;
  updatedAt: number | null;
  model: string | null;
}

export interface VaultEntry {
  name: string;
  hint: string;
  updatedAt: number;
}

export interface TaskRecord {
  id: number;
  prompt: string;
  target: Target;
  reason: 'manual' | 'realtime' | 'video' | 'default' | 'not-configured';
  model: string | null;
  answer: string | null;
  error: string | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  createdAt: number;
  durationMs: number;
  /** Set on a task just run: whether the brain went along with it. */
  brain?: boolean;
}

export interface HubState {
  providers: ProviderState[];
  others: VaultEntry[];
  history: TaskRecord[];
}

export const getHub = () => call<HubState>('GET', '/api/hub');
export const saveKey = (name: string, secret: string) => call<HubState>('PUT', `/api/vault/${encodeURIComponent(name)}`, { secret });
export const removeKey = (name: string) => call<HubState>('DELETE', `/api/vault/${encodeURIComponent(name)}`);
export const listModels = (id: ApiTarget) => call<{ models: string[] }>('GET', `/api/providers/${id}/models`).then((r) => r.models);
export const chooseModel = (id: ApiTarget, model: string) => call<HubState>('PATCH', `/api/providers/${id}`, { model });
export const ask = (prompt: string, target: Target | 'auto', spoken = false) => call<TaskRecord>('POST', '/api/ask', { prompt, target, spoken });
export const clearHistory = () => call<HubState>('DELETE', '/api/ask/history');

export interface Person {
  email: string;
  role: 'admin' | 'member';
  name: string | null;
  addedAt: number;
  lastSignInAt: number | null;
}

export interface PeopleState {
  google: boolean;
  adminEmail: string | null;
  users: Person[];
}

export const getPeople = () => call<PeopleState>('GET', '/api/users');
export const removePerson = (email: string) => call<PeopleState>('DELETE', `/api/users/${encodeURIComponent(email)}`);

export interface BrainStatus {
  repo: string | null;
  publicKey: string | null;
  ready: boolean;
  commit: string | null;
  syncedAt: number | null;
  error: string | null;
  files: Array<{ path: string; size: number }>;
  /** Skills with scripts, handed to the agent's engine. Managed in the repository, under agent-skills/. */
  agentSkills: string[];
}

export const getBrain = () => call<BrainStatus>('GET', '/api/brain');
export const setBrainRepo = (repo: string) => call<BrainStatus>('PUT', '/api/brain/repo', { repo });
export const syncBrain = () => call<BrainStatus>('POST', '/api/brain/sync', {});
export const readBrainFile = (path: string) => call<{ path: string; content: string }>('GET', `/api/brain/file?path=${encodeURIComponent(path)}`);
export const writeBrainFile = (path: string, content: string) => call<BrainStatus>('PUT', '/api/brain/file', { path, content });
export const removeBrainFile = (path: string) => call<BrainStatus>('POST', '/api/brain/file/remove', { path });

/** A secret the agent reads for itself, as a file. Only its name and where it is come back, never the secret. */
export interface AgentSecret {
  name: string;
  path: string;
  updatedAt: number;
}
export const listAgentSecrets = () => call<{ secrets: AgentSecret[] }>('GET', '/api/agent-secrets').then((r) => r.secrets);
export const saveAgentSecret = (name: string, secret: string) => call<{ secrets: AgentSecret[] }>('PUT', `/api/agent-secrets/${encodeURIComponent(name)}`, { secret }).then((r) => r.secrets);
export const removeAgentSecret = (name: string) => call<{ secrets: AgentSecret[] }>('DELETE', `/api/agent-secrets/${encodeURIComponent(name)}`).then((r) => r.secrets);

// ---- the owner's documents (sealed on the server, opened after a passkey check) ----------
export type DocCategory = 'id' | 'driving' | 'insurance' | 'health' | 'car' | 'home' | 'bills' | 'other';
export interface DocEntry {
  id: string;
  title: string;
  category: DocCategory;
  mime: string;
  size: number;
  expires: string | null;
  source: 'owner' | 'agent';
  addedAt: number;
  updatedAt: number;
}

/** How this device opens them: its own passkey, a phone's fingerprint key, or none set up yet. */
export type DocFingerprint = 'device' | 'ready' | 'none';
export const listDocuments = () => call<{ documents: DocEntry[]; unlocked: boolean; fingerprint?: DocFingerprint }>('GET', '/api/documents');

/** Turns on this phone's fingerprint for the documents (Faro Phone, signed in with Google). */
export async function enableDocumentsFingerprint(): Promise<void> {
  const { flowId, options } = await call<{ flowId: string; options: RegistrationOptions }>('POST', '/api/documents/key/options', {});
  const response = await startRegistration({ optionsJSON: options });
  await call('POST', '/api/documents/key/verify', { flowId, response });
}

export async function unlockDocuments(): Promise<void> {
  const { flowId, options } = await call<{ flowId: string; options: AuthenticationOptions }>('POST', '/api/documents/unlock/options', {});
  const response = await startAuthentication({ optionsJSON: options });
  await call('POST', '/api/documents/unlock/verify', { flowId, response });
}

export const lockDocuments = () => call('POST', '/api/documents/lock', {});
export const updateDocument = (id: string, meta: { title?: string; category?: DocCategory; expires?: string | null }) =>
  call<{ document: DocEntry }>('PATCH', `/api/documents/${id}`, meta);
export const removeDocument = (id: string) => call('DELETE', `/api/documents/${id}`);

export async function addDocument(file: File, meta: { title: string; category: DocCategory; expires?: string; replaces?: string }): Promise<DocEntry> {
  const headers: Record<string, string> = {
    'content-type': file.type || 'application/octet-stream',
    'x-file-name': encodeURIComponent(file.name || 'document.jpg'),
    'x-doc-title': encodeURIComponent(meta.title),
    'x-doc-category': meta.category,
  };
  if (meta.expires) headers['x-doc-expires'] = meta.expires;
  if (meta.replaces) headers['x-doc-replaces'] = meta.replaces;
  const response = await fetch('/faro/api/documents', { method: 'POST', headers, body: file, credentials: 'same-origin' });
  const body = (await response.json().catch(() => ({}))) as { document?: DocEntry; error?: string };
  if (!response.ok || !body.document) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body.document;
}

/** The document's file, as a local link (only while the vault is open). */
export async function documentUrl(id: string): Promise<string> {
  const response = await fetch(`/faro/api/documents/${id}/file`, { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${response.status}`);
  return URL.createObjectURL(await response.blob());
}
