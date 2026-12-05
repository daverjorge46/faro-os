import { createHash } from 'node:crypto';
import type { Config } from './config.ts';
import { identityHeaders } from './proxy.ts';
import type { Store } from './store.ts';
import type { Vault } from './vault.ts';

/**
 * One box, several AIs. A task goes to the resident agent (the engine, on the
 * owner's subscriptions) unless it is plainly better served by a provider the
 * owner has put a key in the vault for.
 *
 * The choice is made by rules, not by a model: it is free, instant, and the
 * owner can always see why a task went where it did, and override it.
 */

export type Target = 'agent' | 'xai' | 'gemini';
export type Reason = 'manual' | 'realtime' | 'video' | 'default' | 'not-configured';

export const API_TARGETS = ['xai', 'gemini'] as const;
export type ApiTarget = (typeof API_TARGETS)[number];

export function isApiTarget(value: unknown): value is ApiTarget {
  return value === 'xai' || value === 'gemini';
}

const MAX_PROMPT = 32_000;
const API_TIMEOUT_MS = 120_000;
/** The agent may run tools for a while before it answers. */
const AGENT_TIMEOUT_MS = 10 * 60_000;
const HISTORY_LIMIT = 30;
/**
 * The client address faro-core states for its own calls. The engine refuses forwarded
 * requests that claim to come from loopback, so this is an RFC 5737 documentation address.
 */
const OWN_CLIENT_IP = '192.0.2.1';

/** What is happening right now, and what people are saying about it: live search on X. */
const REALTIME =
  /(?<![\p{L}\p{N}])(twitter|tweets?|tuits?|trending|trends?|tendencias?|viral(es)?|breaking news|última hora|ultima hora|en x|on x|what are people saying|qu[eé] dice la gente)(?![\p{L}\p{N}])/iu;
/** A YouTube link: Gemini can watch the video itself, not just read about it. */
const YOUTUBE = /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s]*v=|shorts\/|live\/)|youtu\.be\/)[\w-]{6,}[^\s]*/i;

export function youtubeUrl(prompt: string): string | undefined {
  return YOUTUBE.exec(prompt)?.[0];
}

export function classify(prompt: string): { target: Target; reason: Reason } {
  if (youtubeUrl(prompt)) return { target: 'gemini', reason: 'video' };
  if (REALTIME.test(prompt)) return { target: 'xai', reason: 'realtime' };
  return { target: 'agent', reason: 'default' };
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface TaskRecord {
  id: number;
  prompt: string;
  target: Target;
  reason: Reason;
  model: string | null;
  answer: string | null;
  error: string | null;
  usage: Usage | null;
  createdAt: number;
  durationMs: number;
  /** Whether the owner's brain went along with the task. Not stored; known only for a task just run. */
  brain?: boolean;
}

export class RouterError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type FetchLike = typeof fetch;

/** Error text from a provider is shown to the owner; keep it short and never echo a key. */
async function providerError(name: string, response: Response): Promise<RouterError> {
  let detail = '';
  try {
    const body = (await response.json()) as { error?: { message?: string } | string };
    detail = typeof body.error === 'string' ? body.error : (body.error?.message ?? '');
  } catch {
    // Not JSON: the status code is all we can say.
  }
  detail = detail.replace(/\s+/g, ' ').slice(0, 200);
  return new RouterError(502, `${name} answered ${response.status}${detail ? `: ${detail}` : ''}`);
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function openAiUsage(usage: unknown): Usage | null {
  const u = usage as { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined;
  const input = number(u?.prompt_tokens);
  const output = number(u?.completion_tokens);
  return input === undefined || output === undefined ? null : { inputTokens: input, outputTokens: output };
}

function openAiAnswer(body: unknown): string {
  const content = (body as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new RouterError(502, 'The answer came back empty');
  return content;
}

const SPOKEN_NOTE =
  'This message was spoken, and your answer will be read aloud. Answer in the language it was spoken in, briefly, in plain ' +
  'conversational sentences: no markdown, lists, tables, code or links. Do the task with your tools as usual; then say what you did or found.';

function withSystem(prompt: string, system: string | undefined): Array<{ role: string; content: string }> {
  return system ? [{ role: 'system', content: system }, { role: 'user', content: prompt }] : [{ role: 'user', content: prompt }];
}

export class TaskRouter {
  private readonly config: Config;
  private readonly store: Store;
  private readonly vault: Vault;
  private readonly fetch: FetchLike;
  private readonly brain: { contextFor(prompt: string): string | undefined } | undefined;

  constructor(options: { config: Config; store: Store; vault: Vault; fetch?: FetchLike; brain?: { contextFor(prompt: string): string | undefined } }) {
    this.brain = options.brain;
    this.config = options.config;
    this.store = options.store;
    this.vault = options.vault;
    this.fetch = options.fetch ?? fetch;
    this.store.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        prompt TEXT NOT NULL,
        target TEXT NOT NULL,
        reason TEXT NOT NULL,
        model TEXT,
        answer TEXT,
        error TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        created_at INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL
      );
    `);
    // Whose task it is: 'owner' for the administrator, otherwise a member's address.
    const columns = this.store.db.prepare('PRAGMA table_info(tasks)').all() as Array<{ name: string }>;
    if (!columns.some((c) => c.name === 'owner')) this.store.db.exec("ALTER TABLE tasks ADD COLUMN owner TEXT NOT NULL DEFAULT 'owner'");
  }

  // ---- models ---------------------------------------------------------------

  /** The model the owner picked for a provider. There is no built-in default: model names go stale. */
  model(target: ApiTarget): string | undefined {
    return this.store.getMeta(`model_${target}`);
  }

  setModel(target: ApiTarget, model: string): void {
    if (!/^[\w.:/-]{1,100}$/.test(model)) throw new RouterError(400, 'That is not a valid model name');
    this.store.setMeta(`model_${target}`, model);
  }

  /** Ready to take tasks: a key in the vault and a model chosen. */
  ready(target: ApiTarget): boolean {
    return this.vault.has(target) && !!this.model(target);
  }

  /** Asks the provider which models this key can use, so the owner chooses from what exists today. */
  async listModels(target: ApiTarget): Promise<string[]> {
    try {
      return await this.fetchModels(target);
    } catch (cause) {
      if (cause instanceof RouterError) throw cause;
      throw new RouterError(502, this.describe(cause));
    }
  }

  private async fetchModels(target: ApiTarget): Promise<string[]> {
    const key = this.vault.reveal(target);
    if (!key) throw new RouterError(409, 'Add a key for this provider first');
    const signal = AbortSignal.timeout(20_000);
    if (target === 'xai') {
      const response = await this.fetch('https://api.x.ai/v1/models', { headers: { authorization: `Bearer ${key}` }, signal });
      if (!response.ok) throw await providerError('xAI', response);
      const body = (await response.json()) as { data?: Array<{ id?: unknown }> };
      return (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string').sort();
    }
    const response = await this.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
      headers: { 'x-goog-api-key': key },
      signal,
    });
    if (!response.ok) throw await providerError('Gemini', response);
    const body = (await response.json()) as { models?: Array<{ name?: unknown; supportedGenerationMethods?: unknown }> };
    return (body.models ?? [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => (typeof m.name === 'string' ? m.name.replace(/^models\//, '') : ''))
      .filter(Boolean)
      .sort();
  }

  // ---- routing --------------------------------------------------------------

  /** Where a task would go. A provider that is not set up falls back to the agent, and says so. */
  route(prompt: string, requested: Target | 'auto'): { target: Target; reason: Reason } {
    if (requested !== 'auto') {
      if (requested !== 'agent' && !this.ready(requested)) throw new RouterError(409, 'Add a key and choose a model for that provider first');
      return { target: requested, reason: 'manual' };
    }
    const choice = classify(prompt);
    if (choice.target !== 'agent' && !this.ready(choice.target)) return { target: 'agent', reason: 'not-configured' };
    return choice;
  }

  async ask(prompt: string, requested: Target | 'auto', owner = 'owner', now = Date.now(), spoken = false): Promise<TaskRecord> {
    const text = prompt.trim();
    if (!text) throw new RouterError(400, 'Write a task first');
    if (text.length > MAX_PROMPT) throw new RouterError(413, 'That task is too long');
    const { target, reason } = this.route(text, requested);
    const model = target === 'agent' ? null : (this.model(target) ?? null);
    // The brain is the owner's. A member's task goes without it, or they could simply ask for it.
    let system: string | undefined;
    try {
      system = owner === 'owner' ? this.brain?.contextFor(text) : undefined;
    } catch (cause) {
      console.error('[faro-core] brain context unavailable', cause);
    }
    // Said aloud and read aloud: the answer has to work for the ear.
    if (spoken) system = [system, SPOKEN_NOTE].filter(Boolean).join('\n\n');
    let answer: string | null = null;
    let usage: Usage | null = null;
    let error: string | null = null;
    try {
      const result = target === 'agent' ? await this.askAgent(text, owner === 'owner' ? this.config.engineUser : this.config.engineMemberUser, system, owner) : target === 'xai' ? await this.askXai(text, model!, system) : await this.askGemini(text, model!, system);
      answer = result.answer;
      usage = result.usage;
    } catch (cause) {
      error = this.describe(cause);
    }
    const durationMs = Date.now() - now;
    const { lastInsertRowid } = this.store.db
      .prepare(
        'INSERT INTO tasks (prompt, target, reason, model, answer, error, input_tokens, output_tokens, created_at, duration_ms, owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(text, target, reason, model, answer, error, usage?.inputTokens ?? null, usage?.outputTokens ?? null, now, durationMs, owner);
    return { id: Number(lastInsertRowid), prompt: text, target, reason, model, answer, error, usage, createdAt: now, durationMs, brain: !!system };
  }

  history(owner = 'owner'): TaskRecord[] {
    const rows = this.store.db.prepare('SELECT * FROM tasks WHERE owner = ? ORDER BY id DESC LIMIT ?').all(owner, HISTORY_LIMIT) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: Number(row.id),
      prompt: row.prompt as string,
      target: row.target as Target,
      reason: row.reason as Reason,
      model: (row.model as string | null) ?? null,
      answer: (row.answer as string | null) ?? null,
      error: (row.error as string | null) ?? null,
      usage: row.input_tokens == null || row.output_tokens == null ? null : { inputTokens: Number(row.input_tokens), outputTokens: Number(row.output_tokens) },
      createdAt: Number(row.created_at),
      durationMs: Number(row.duration_ms),
    }));
  }

  clearHistory(owner = 'owner'): void {
    this.store.db.prepare('DELETE FROM tasks WHERE owner = ?').run(owner);
  }

  private describe(cause: unknown): string {
    if (cause instanceof RouterError) return cause.message;
    if (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) return 'No answer in time';
    console.error('[faro-core] task failed', cause);
    return 'Could not reach that AI';
  }

  // ---- providers ------------------------------------------------------------

  /**
   * The resident agent, through the engine's OpenAI-compatible endpoint on
   * loopback. faro-core is the engine's trusted proxy, so it states the owner
   * identity exactly as it does for the browser.
   */
  private async askAgent(prompt: string, user: string, system: string | undefined, owner: string): Promise<{ answer: string; usage: Usage | null }> {
    // Without `user` the engine opens a new session for every request, and each task became a
    // separate chat in the agent's list. One session per person keeps the box to one thread.
    const thread = owner === 'owner' ? 'faro-box' : `faro-box-${createHash('sha256').update(owner).digest('hex').slice(0, 16)}`;
    const base = this.config.engineUrl.replace(/^ws/, 'http').replace(/\/+$/, '');
    const response = await this.fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...identityHeaders(this.config, OWN_CLIENT_IP, user) },
      body: JSON.stringify({ model: 'openclaw/default', user: thread, messages: withSystem(prompt, system) }),
      signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
    });
    if (response.status === 404 || response.status === 405) {
      throw new RouterError(502, 'The agent engine is not accepting tasks from Faro yet. Update Faro OS on the server to turn that on.');
    }
    if (!response.ok) throw await providerError('The agent', response);
    const body: unknown = await response.json();
    return { answer: openAiAnswer(body), usage: openAiUsage((body as { usage?: unknown }).usage) };
  }

  private async askXai(prompt: string, model: string, system?: string): Promise<{ answer: string; usage: Usage | null }> {
    const response = await this.fetch('https://api.x.ai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.vault.reveal('xai')}` },
      body: JSON.stringify({ model, messages: withSystem(prompt, system) }),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!response.ok) throw await providerError('xAI', response);
    const body: unknown = await response.json();
    return { answer: openAiAnswer(body), usage: openAiUsage((body as { usage?: unknown }).usage) };
  }

  private async askGemini(prompt: string, model: string, system?: string, watch = true): Promise<{ answer: string; usage: Usage | null }> {
    const video = watch ? youtubeUrl(prompt) : undefined;
    const parts = video ? [{ file_data: { file_uri: video } }, { text: prompt }] : [{ text: prompt }];
    const response = await this.fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.vault.reveal('gemini') ?? '' },
      body: JSON.stringify({ ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: [{ role: 'user', parts }] }),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!response.ok) throw await providerError('Gemini', response);
    const body = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
      usageMetadata?: { promptTokenCount?: unknown; candidatesTokenCount?: unknown };
    };
    const answer = (body.candidates?.[0]?.content?.parts ?? []).map((part) => (typeof part.text === 'string' ? part.text : '')).join('');
    if (!answer.trim()) throw new RouterError(502, 'The answer came back empty');
    const input = number(body.usageMetadata?.promptTokenCount);
    const output = number(body.usageMetadata?.candidatesTokenCount);
    return { answer, usage: input === undefined || output === undefined ? null : { inputTokens: input, outputTokens: output } };
  }

  // ---- translation ------------------------------------------------------------

  private readonly translated = new Map<string, string>();

  /** Whether texts can be put into the owner's language: a provider ready in the vault. */
  canTranslate(): boolean {
    return this.ready('gemini') || this.ready('xai');
  }

  /**
   * Texts the engine writes in English (the agent's dreams, skill descriptions) in the language
   * the owner reads Faro in. Through a provider the owner put in the vault (Gemini first, it is
   * quick), never through the agent: its conversations feed its memory. Each text is put into
   * the language once; the result is kept.
   */
  async translate(texts: string[], to: 'es' | 'en'): Promise<string[]> {
    const key = (text: string) => createHash('sha256').update(`${to}\n${text}`).digest('hex').slice(0, 32);
    const stored = (k: string) => this.translated.get(k) ?? this.store.getMeta(`tr_${k}`);
    const missing = [...new Set(texts.filter((text) => text.trim() && stored(key(text)) === undefined))];
    if (missing.length) {
      const target: ApiTarget | undefined = this.ready('gemini') ? 'gemini' : this.ready('xai') ? 'xai' : undefined;
      if (!target) throw new RouterError(503, 'No provider to translate with');
      const language = to === 'es' ? 'Spanish (neutral, natural)' : 'English';
      const system = `Translate each string of the JSON array into ${language}. Keep Markdown, names, numbers, emoji and line breaks. If a string is already in ${language}, return it unchanged. Answer with only a JSON array of strings, same length and order.`;
      for (let i = 0; i < missing.length; i += 20) {
        const batch = missing.slice(i, i + 20);
        const model = this.model(target)!;
        const { answer } = target === 'gemini' ? await this.askGemini(JSON.stringify(batch), model, system, false) : await this.askXai(JSON.stringify(batch), model, system);
        const list = jsonArray(answer);
        if (!list || list.length !== batch.length) throw new RouterError(502, 'The translation came back incomplete');
        batch.forEach((text, j) => {
          const k = key(text);
          this.translated.set(k, list[j]!);
          this.store.setMeta(`tr_${k}`, list[j]!);
        });
      }
    }
    return texts.map((text) => (text.trim() ? (stored(key(text)) ?? text) : text));
  }
}

/** A JSON array of strings in a model's answer (it may wrap it in a code fence). */
export function jsonArray(answer: string): string[] | null {
  const start = answer.indexOf('[');
  const end = answer.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  try {
    const value: unknown = JSON.parse(answer.slice(start, end + 1));
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? (value as string[]) : null;
  } catch {
    return null;
  }
}
