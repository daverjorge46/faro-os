import { t } from './i18n.ts';
import { LEVELS, TONES, type Level, type Tone } from './voice-tone.ts';

export { toneOf, toneShape, type Level, type Tone } from './voice-tone.ts';

const ICONS: Record<Tone, string> = { natural: '🙂', kind: '😊', 'very-kind': '🤗', warm: '☕', cheerful: '😄', calm: '🌙', energetic: '⚡', professional: '💼' };

/** Big, plain choices: the kind of voice, then how much of it. A null tone means set by hand. */
export function ToneChooser({ tone, level, onChange }: { tone: Tone | null; level: Level; onChange: (tone: Tone, level: Level) => void }) {
  return (
    <div className="tone-chooser">
      <span className="tone-label">
        {t.voiceTone}
        {tone === null && <span className="muted"> · {t.voiceToneCustom}</span>}
      </span>
      <div className="tone-grid" role="radiogroup" aria-label={t.voiceTone}>
        {TONES.map((id) => (
          <button key={id} type="button" role="radio" aria-checked={tone === id} className={`tone-chip${tone === id ? ' on' : ''}`} onClick={() => onChange(id, level)}>
            <span aria-hidden="true">{ICONS[id]}</span>
            {t.voiceTones[id]}
          </button>
        ))}
      </div>
      {tone !== null && tone !== 'natural' && (
        <>
          <span className="tone-label">{t.voiceToneLevel}</span>
          <div className="tone-levels" role="radiogroup" aria-label={t.voiceToneLevel}>
            {LEVELS.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={level === id} className={`tone-level${level === id ? ' on' : ''}`} onClick={() => tone && onChange(tone, id)}>
                {t.voiceToneLevels[id]}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
