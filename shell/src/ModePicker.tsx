import { lang, t } from './i18n.ts';
import { MODES } from './modes.ts';

/** The ways the agent can talk: the normal assistant, then the fun ones, then the children's. */
export function ModePicker({ current, onPick, onClose, glass = false }: { current: string | null; onPick: (id: string | null) => void; onClose: () => void; glass?: boolean }) {
  const card = (id: string | null, icon: string, name: string, hint: string, kids = false) => (
    <button key={id ?? 'assistant'} type="button" className={`mode-card${current === id ? ' on' : ''}`} onClick={() => onPick(id)} aria-pressed={current === id}>
      <span className="mode-icon" aria-hidden="true">
        {icon}
      </span>
      <strong>{name}</strong>
      <span className="mode-hint">{hint}</span>
      {kids && <span className="mode-kids">{t.modesKids}</span>}
    </button>
  );
  return (
    <div className={`mode-sheet${glass ? ' glass' : ''}`} role="dialog" aria-modal="true" aria-label={t.modesTitle} onClick={onClose}>
      <div className="mode-panel" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{t.modesTitle}</h2>
          <button type="button" className="mode-close" onClick={onClose} aria-label={t.close}>
            ✕
          </button>
        </header>
        <p className="muted small">{t.modesIntro}</p>
        <div className="mode-grid">
          {card(null, '🤖', t.modesAssistant, t.modesAssistantHint)}
          {MODES.filter((m) => !m.companion).map((m) => card(m.id, m.icon, m.name[lang], m.hint[lang], m.kids))}
        </div>
      </div>
    </div>
  );
}
