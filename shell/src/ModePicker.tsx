import type React from 'react';
import { useRef } from 'react';
import { useFocusTrap, useLayer } from './layers.ts';
import { Icon } from './Icons.tsx';
import { MODE_LOOKS, slideDownToClose } from './companion-menus.tsx';
import { lang, t } from './i18n.ts';
import { MODES } from './modes.ts';

/** The ways the agent can talk: the normal assistant, then the fun ones, then the children's. */
export function ModePicker({ current, onPick, onClose, glass = false }: { current: string | null; onPick: (id: string | null) => void; onClose: () => void; glass?: boolean }) {
  // A layer: Escape closes it, and the keyboard stays inside until it closes.
  const box = useRef<HTMLDivElement>(null);
  useLayer(true, onClose);
  useFocusTrap(box, true);
  const tile = (id: string | null, name: string, kids = false) => {
    const look = MODE_LOOKS[id ?? 'assistant'] ?? { icon: 'sparkles', color: '#7fd3ff' };
    return (
      <button key={id ?? 'assistant'} type="button" className={`comp-tile${current === id ? ' on' : ''}`} style={{ '--tile': look.color } as React.CSSProperties} onClick={() => onPick(id)} aria-pressed={current === id}>
        {kids && <span className="comp-tile-kids" aria-label={t.modesKids}>👶</span>}
        <span className="comp-tile-icon">
          <Icon name={look.icon} size={26} soft />
        </span>
        <span className="comp-tile-label">{name}</span>
      </button>
    );
  };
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
  // On the animated screen: soft icons and a name only, closed with ✕ or a slide down.
  if (glass)
    return (
      <div className="mode-sheet glass" role="dialog" aria-modal="true" aria-label={t.modesTitle} onClick={onClose}>
        <div ref={box} className="mode-panel" onClick={(e) => e.stopPropagation()} {...slideDownToClose(onClose)}>
          <span className="comp-grabber" aria-hidden="true" />
          <header>
            <h2>{t.modesTitle}</h2>
            <button type="button" className="comp-close" onClick={onClose} aria-label={t.close}>
              <Icon name="close" size={18} soft />
            </button>
          </header>
          <div className="mode-grid tiles">
            {tile(null, t.modesAssistant)}
            {MODES.filter((m) => !m.companion).map((m) => tile(m.id, m.name[lang], m.kids))}
          </div>
        </div>
      </div>
    );
  return (
    <div className={`mode-sheet${glass ? ' glass' : ''}`} role="dialog" aria-modal="true" aria-label={t.modesTitle} onClick={onClose}>
      <div ref={box} className="mode-panel" onClick={(e) => e.stopPropagation()}>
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
