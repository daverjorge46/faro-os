/** Tones of a voice that only knows pitch and speed (Microsoft's), and back. */

export const TONES = ['natural', 'kind', 'very-kind', 'warm', 'cheerful', 'calm', 'energetic', 'professional'] as const;
export const LEVELS = ['soft', 'medium', 'strong'] as const;
export type Tone = (typeof TONES)[number];
export type Level = (typeof LEVELS)[number];


/**
 * For a voice that only knows pitch and speed (Microsoft's): what each tone sounds closest to,
 * as pitch and speed changes in percent, made smaller or larger by the level.
 */
const SHAPES: Record<Tone, [number, number]> = {
  natural: [0, 0],
  kind: [4, -3],
  'very-kind': [6, -8],
  warm: [-4, -8],
  cheerful: [8, 8],
  calm: [-6, -15],
  energetic: [6, 14],
  professional: [-2, 0],
};
const SCALE: Record<Level, number> = { soft: 0.5, medium: 1, strong: 1.6 };

export function toneShape(tone: Tone, level: Level): { pitch: number; rate: number } {
  const [pitch, rate] = SHAPES[tone];
  const clamp = (n: number) => Math.max(-30, Math.min(30, Math.round(n * SCALE[level])));
  return { pitch: clamp(pitch), rate: clamp(rate) };
}

/** The tone and level a pitch and speed come from, or null when they were set by hand. */
export function toneOf(pitch: number, rate: number): { tone: Tone; level: Level } | null {
  for (const tone of TONES) {
    for (const level of LEVELS) {
      const shape = toneShape(tone, level);
      if (shape.pitch === pitch && shape.rate === rate) return { tone, level };
    }
  }
  return null;
}

