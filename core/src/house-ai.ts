/**
 * The host's own AI for a Faro whose owner has none of their own (YoYoClaw: family and friends
 * the admin lets use it for free). The host gives a provider, a model and its API key; Faro hands
 * the key to the engine and, the first time, makes that model the agent's. The owner can still
 * connect their own ChatGPT or Claude later and choose it in Menu → AI models: Faro never takes
 * the model back. When the host stops giving it, the key Faro added is removed.
 */
import fs from 'node:fs';

export interface HouseAi {
  provider: string;
  model: string;
  key: string;
}

type Request = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;
interface Meta {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
}

const PROVIDER = /^[a-z0-9][a-z0-9-]{1,30}$/;
const MODEL = /^[a-z0-9][a-z0-9-]{1,30}\/[A-Za-z0-9._:-]{1,80}$/;

/** The host's values, from the file the container start wrote for the core alone. */
export function houseAiFrom(file = '/etc/faro/house-ai.env', read: (f: string) => string = (f) => fs.readFileSync(f, 'utf8')): HouseAi | null {
  let text = '';
  try {
    text = read(file);
  } catch {
    return null;
  }
  const values: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) values[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  const provider = values.FARO_HOUSE_AI_PROVIDER ?? '';
  const model = values.FARO_HOUSE_AI_MODEL ?? '';
  const key = values.FARO_HOUSE_AI_KEY ?? '';
  if (!PROVIDER.test(provider) || !MODEL.test(model) || !model.startsWith(`${provider}/`) || key.length < 8) return null;
  return { provider, model, key };
}

/** The host's Gemini key, for the realtime voice of calls (and pictures), from the same file. */
export function houseGeminiFrom(file = '/etc/faro/house-ai.env', read: (f: string) => string = (f) => fs.readFileSync(f, 'utf8')): string | null {
  try {
    const line = read(file).split('\n').find((l) => l.startsWith('FARO_HOUSE_GEMINI_KEY='));
    const key = line?.slice('FARO_HOUSE_GEMINI_KEY='.length).trim() ?? '';
    return /^[A-Za-z0-9._-]{20,200}$/.test(key) ? key : null;
  } catch {
    return null;
  }
}

interface Keys {
  has(name: string): boolean;
  set(name: string, secret: string): unknown;
  delete(name: string): unknown;
}

/**
 * The host's Gemini key goes into the vault as the owner's 'gemini' key, unless the owner put
 * their own there first (theirs is never replaced); it leaves when the host stops giving it.
 */
export function applyHouseGemini(key: string | null, vault: Keys, meta: Meta): string {
  const ours = meta.get('house_gemini') === '1';
  if (!key) {
    if (!ours) return 'none';
    vault.delete('gemini');
    meta.delete('house_gemini');
    return "removed the host's Gemini key";
  }
  if (vault.has('gemini') && !ours) return "the owner's own Gemini key is kept";
  vault.set('gemini', key);
  meta.set('house_gemini', '1');
  return "the host's Gemini key is in the vault (voice of calls)";
}

/** What it did, for the log. */
export async function applyHouseAi(request: Request, house: HouseAi | null, meta: Meta, force = false): Promise<string> {
  const added = meta.get('house_ai');
  if (!house) {
    if (!added) return 'none';
    await request('models.authLogout', { provider: added, credentialType: 'api_key' }, 20_000).catch(() => undefined);
    meta.delete('house_ai');
    return `removed the host's ${added} key`;
  }
  await request('models.authSetApiKey', { provider: house.provider, apiKey: house.key }, 20_000);
  meta.set('house_ai', house.provider);
  // The model only once: afterwards it is the owner's choice (they may connect their own account).
  if (!force && meta.get('house_ai_model') === house.model) return `key for ${house.provider} up to date`;
  const list = (await request('agents.list', {}, 20_000)) as { defaultId?: string; agents?: Array<{ id: string }> };
  const agentId = list.defaultId ?? list.agents?.[0]?.id;
  if (!agentId) throw new Error('no agent yet');
  await request('agents.update', { agentId, model: house.model }, 20_000);
  const { hash } = (await request('config.get', {}, 20_000)) as { hash?: string };
  await request(
    'config.patch',
    {
      raw: JSON.stringify({ agents: { entries: { [agentId]: { model: { primary: house.model, fallbacks: [] }, subagents: { model: { primary: house.model, fallbacks: [] } } } } } }),
      replacePaths: [`agents.entries.${agentId}.model.fallbacks`, `agents.entries.${agentId}.subagents.model.fallbacks`],
      ...(hash ? { baseHash: hash } : {}),
    },
    20_000,
  );
  meta.set('house_ai_model', house.model);
  return `the agent thinks with ${house.model} (the host's)`;
}
