/**
 * How the call's voice (Gemini Live) sounds: a tone (kind, warm, cheerful…) and how much of it.
 * Gemini's voices follow a spoken style given in their instructions, so the tone is said there.
 */

export const LIVE_TONES = [
  { id: 'natural', style: '' },
  { id: 'kind', style: 'kind and friendly, with a gentle smile in the voice' },
  { id: 'very-kind', style: 'very kind, sweet and patient, like talking to someone you care for deeply' },
  { id: 'warm', style: 'warm and close, soft and reassuring, like a trusted friend at home' },
  { id: 'cheerful', style: 'cheerful and upbeat, bright and positive' },
  { id: 'calm', style: 'calm and serene, slow and soothing, with relaxed pauses' },
  { id: 'energetic', style: 'energetic and lively, enthusiastic and quick' },
  { id: 'professional', style: 'clear, composed and professional, polite and to the point' },
] as const;

export type LiveToneId = (typeof LIVE_TONES)[number]['id'];
export const LIVE_TONE_LEVELS = ['soft', 'medium', 'strong'] as const;
export type LiveToneLevel = (typeof LIVE_TONE_LEVELS)[number];

export interface LiveTone {
  tone: LiveToneId;
  level: LiveToneLevel;
}

export const DEFAULT_LIVE_TONE: LiveTone = { tone: 'warm', level: 'medium' };

/** A saved tone, or the default when there is none or it is not one of these. */
export function readLiveTone(saved: string | null | undefined): LiveTone {
  try {
    const value = JSON.parse(saved ?? '') as Partial<LiveTone>;
    const tone = LIVE_TONES.find((t) => t.id === value.tone)?.id;
    const level = LIVE_TONE_LEVELS.find((l) => l === value.level);
    if (tone && level) return { tone, level };
  } catch {
    /* nothing saved yet */
  }
  return DEFAULT_LIVE_TONE;
}

/** The line that tells the voice how to sound ("" for natural). */
export function toneInstruction(tone: LiveTone): string {
  const style = LIVE_TONES.find((t) => t.id === tone.tone)?.style;
  if (!style) return '';
  const how = tone.level === 'soft' ? 'a little' : tone.level === 'strong' ? 'clearly and expressively' : 'noticeably';
  return `Your voice and intonation: ${style}. Let it show ${how}, always natural and never theatrical, in every answer.`;
}
