// What the AI models screen reads from /api/ai-roles.

export interface Roles {
  companion: string;
  voice: { model: string; chosen?: string; models?: string[]; voice: string; hasKey: boolean };
  hands: { provider: 'agent' | 'gemini' | 'anthropic'; model: string };
  media: { image: string[]; video: string[] };
}

/** A reply that really is the roles (a failed or partial one must not blank the whole screen). */
export function rolesFrom(body: unknown): Roles | null {
  const r = body as Partial<Roles> | null;
  if (!r || typeof r !== 'object' || !r.voice || typeof r.voice.hasKey !== 'boolean' || !r.media || !Array.isArray(r.media.image) || !Array.isArray(r.media.video)) return null;
  return r as Roles;
}
