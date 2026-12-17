/**
 * Images and short videos: the engine tries a list of providers in order, the next one when the
 * one before fails (out of quota, busy, no key). Faro builds that list by itself from what the
 * owner has, cheapest first: what they already pay for (their ChatGPT), then Gemini on its free
 * key, then Grok (xAI, about two cents an image), then the rest. For videos Grok comes first
 * (Google's Veo is far dearer). The keys the owner put in the Key vault are handed to the engine,
 * so it can use them for this.
 */

export interface MediaHave {
  /** The owner's ChatGPT (or an OpenAI key) is connected in the engine. */
  openai: boolean;
  /** A Gemini key is in the Key vault. */
  gemini: boolean;
  /** An xAI (Grok) key is in the Key vault. */
  xai: boolean;
}

export interface MediaOrder {
  image: { primary: string; fallbacks: string[]; timeoutMs: number };
  video?: { primary: string; fallbacks: string[]; timeoutMs: number };
}

export const IMAGE_MODELS = { openai: 'openai/gpt-image-2', gemini: 'google/gemini-3.1-flash-image', xai: 'xai/grok-imagine-image' } as const;
export const VIDEO_MODELS = { xai: 'xai/grok-imagine-video', gemini: 'google/veo-3.1-fast-generate-preview' } as const;

/** The order for what the owner has, or null when there is nothing to choose from. */
export function mediaOrder(have: MediaHave): MediaOrder | null {
  const image: string[] = [];
  if (have.openai) image.push(IMAGE_MODELS.openai);
  // Gemini's free key first when it works (free), then Grok (cheapest paid).
  if (have.gemini) image.push(IMAGE_MODELS.gemini);
  if (have.xai) image.push(IMAGE_MODELS.xai);
  if (!image.length) return null;
  const order: MediaOrder = { image: { primary: image[0]!, fallbacks: image.slice(1), timeoutMs: 180_000 } };
  const video: string[] = [];
  if (have.xai) video.push(VIDEO_MODELS.xai);
  if (have.gemini) video.push(VIDEO_MODELS.gemini);
  if (video.length) order.video = { primary: video[0]!, fallbacks: video.slice(1), timeoutMs: 600_000 };
  return order;
}

type Request = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;
type Raw = Record<string, unknown>;

/**
 * Hands the vault's image keys to the engine and writes the order into its settings. Leaves the
 * order alone when the owner changed it by hand (it differs from the last one Faro wrote).
 * Returns what it did, for the log.
 */
export async function syncMediaModels(request: Request, keys: { gemini?: string; xai?: string }, lastWritten: string | undefined): Promise<{ written?: string; note: string }> {
  for (const [vaultName, provider] of [['gemini', 'google'], ['xai', 'xai']] as const) {
    const apiKey = keys[vaultName];
    if (apiKey) await request('models.authSetApiKey', { provider, apiKey }, 20_000);
  }
  const current = (await request('config.get', {}, 20_000)) as { hash?: string; config?: Raw };
  const agents = (current.config?.agents ?? {}) as Raw;
  const defaults = (agents.defaults ?? {}) as Raw;
  // ChatGPT (or an OpenAI key) in use by the agent: its model names start with openai.
  const { mediaModels, ...rest } = defaults;
  const list = (await request('models.list', {}, 20_000).catch(() => ({}))) as { models?: Raw[] };
  const ids = (list.models ?? []).map((m) => String(m.id ?? m.value ?? m.key ?? ''));
  const openai = ids.some((id) => /^openai(-codex)?\//.test(id)) || /"openai(-codex)?\//.test(JSON.stringify({ ...agents, defaults: rest }));
  const order = mediaOrder({ openai, gemini: !!keys.gemini, xai: !!keys.xai });
  if (!order) return { note: 'no image provider yet' };
  const existing = mediaModels ? JSON.stringify(mediaModels) : '';
  // One provider and nothing else (as the first setup leaves it) is extended; a list the owner
  // made by hand is theirs.
  const media = (mediaModels ?? {}) as { image?: { fallbacks?: unknown[] }; video?: unknown };
  const plain = !media.video && !(media.image?.fallbacks?.length);
  if (existing && existing !== lastWritten && !plain) return { note: 'kept the order set by hand' };
  const next = JSON.stringify(order);
  if (existing === next) return { written: next, note: 'unchanged' };
  await request('config.patch', { raw: JSON.stringify({ agents: { defaults: { mediaModels: order } } }), ...(current.hash ? { baseHash: current.hash } : {}) }, 20_000);
  return { written: next, note: `images: ${[order.image.primary, ...order.image.fallbacks].join(' → ')}${order.video ? `; videos: ${[order.video.primary, ...order.video.fallbacks].join(' → ')}` : ''}` };
}
