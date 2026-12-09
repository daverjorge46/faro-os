import { t } from './i18n.ts';

export const TONES = ['natural', 'kind', 'very-kind', 'warm', 'cheerful', 'calm', 'energetic', 'professional'] as const;
export const LEVELS = ['soft', 'medium', 'strong'] as const;
export type Tone = (typeof TONES)[number];
export type Level = (typeof LEVELS)[number];

const ICONS: Record<Tone, string> = { natural: '🙂', kind: '😊', 'very-kind': '🤗', warm: '☕', cheerful: '😄', calm: '🌙', energetic: '⚡', professional: '💼' };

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

/** Big, plain choices: the kind of voice, then how much of it. */
export function ToneChooser({ tone, level, onChange }: { tone: Tone; level: Level; onChange: (tone: Tone, level: Level) => void }) {
  return (
    <div className="tone-chooser">
      <span className="tone-label">{t.voiceTone}</span>
      <div className="tone-grid" role="radiogroup" aria-label={t.voiceTone}>
        {TONES.map((id) => (
          <button key={id} type="button" role="radio" aria-checked={tone === id} className={`tone-chip${tone === id ? ' on' : ''}`} onClick={() => onChange(id, level)}>
            <span aria-hidden="true">{ICONS[id]}</span>
            {t.voiceTones[id]}
          </button>
        ))}
      </div>
      {tone !== 'natural' && (
        <>
          <span className="tone-label">{t.voiceToneLevel}</span>
          <div className="tone-levels" role="radiogroup" aria-label={t.voiceToneLevel}>
            {LEVELS.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={level === id} className={`tone-level${level === id ? ' on' : ''}`} onClick={() => onChange(tone, id)}>
                {t.voiceToneLevels[id]}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
