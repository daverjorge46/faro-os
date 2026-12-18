/**
 * The agent's picture made from a few words ("un perezoso zen con un collar de cuentas"), drawn by
 * an image model straight from Faro with the keys in the Key vault: Gemini first (its free key),
 * then Grok. The engine has no way to do this itself in every version, so Faro does not depend on it.
 */

type Fetch = typeof fetch;

export class AvatarError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The models tried, newest first: a name the provider does not know is skipped. */
const GEMINI_MODELS = ['gemini-3.1-flash-image', 'gemini-3.1-flash-image-preview', 'gemini-2.5-flash-image'];
const XAI_MODELS = ['grok-imagine-image', 'grok-2-image'];

export function avatarPrompt(words: string): string {
  return `A square profile picture (avatar) for a friendly personal AI assistant: ${words.trim().slice(0, 400)}. One character, centred, head and shoulders, looking at the viewer, warm and expressive, soft light, simple uncluttered background, high detail. No text, no letters, no logo, no border.`;
}

/** A data: URL of the picture, or an error saying what is missing. */
export async function makeAvatar(words: string, keys: { gemini?: string; xai?: string }, doFetch: Fetch = fetch): Promise<string> {
  if (!words.trim()) throw new AvatarError(400, 'Say what the picture should show.');
  if (!keys.gemini && !keys.xai) throw new AvatarError(409, 'To create a picture, add a Gemini key (free) or an xAI key in Faro: menu, Key vault.');
  const prompt = avatarPrompt(words);
  const failures: string[] = [];
  if (keys.gemini) {
    for (const model of GEMINI_MODELS) {
      const response = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': keys.gemini },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }),
        signal: AbortSignal.timeout(90_000),
      }).catch((e: unknown) => ({ ok: false, status: 0, text: async () => (e instanceof Error ? e.message : 'network') }) as unknown as Response);
      if (response.status === 404) continue;
      if (!response.ok) {
        failures.push(`Gemini ${response.status}: ${(await response.text().catch(() => '')).slice(0, 160)}`);
        break;
      }
      const body = (await response.json()) as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }> } }> };
      for (const part of body.candidates?.[0]?.content?.parts ?? []) {
        const data = part.inlineData?.data ?? part.inline_data?.data;
        const type = part.inlineData?.mimeType ?? part.inline_data?.mime_type ?? 'image/png';
        if (data) return `data:${type};base64,${data}`;
      }
      failures.push(`Gemini ${model}: no picture in the answer`);
      break;
    }
  }
  if (keys.xai) {
    for (const model of XAI_MODELS) {
      const response = await doFetch('https://api.x.ai/v1/images/generations', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${keys.xai}` },
        body: JSON.stringify({ model, prompt, n: 1, response_format: 'b64_json' }),
        signal: AbortSignal.timeout(90_000),
      }).catch((e: unknown) => ({ ok: false, status: 0, text: async () => (e instanceof Error ? e.message : 'network') }) as unknown as Response);
      if (response.status === 404) continue;
      if (!response.ok) {
        failures.push(`xAI ${response.status}: ${(await response.text().catch(() => '')).slice(0, 160)}`);
        break;
      }
      const body = (await response.json()) as { data?: Array<{ b64_json?: string }> };
      const data = body.data?.[0]?.b64_json;
      if (data) return `data:image/jpeg;base64,${data}`;
      failures.push(`xAI ${model}: no picture in the answer`);
      break;
    }
  }
  throw new AvatarError(502, `The picture could not be made. ${failures.join(' · ') || 'No image model answered.'}`.slice(0, 400));
}
