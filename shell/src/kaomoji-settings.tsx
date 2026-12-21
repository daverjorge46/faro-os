import { useState } from 'react';
import { fill, lang, t } from './i18n.ts';
import { KAOMOJI, KAOMOJI_IDS, kaomojiPrefs, saveKaomojiPrefs, type KaomojiPrefs } from './kaomoji.ts';

/** What a kaomoji set is called, in the screen's language ("gato", "cat"). */
const nameOf = (id: string) => {
  const word = (lang === 'es' ? KAOMOJI[id]?.es[0] : KAOMOJI[id]?.en[0]) ?? id;
  return word.charAt(0).toUpperCase() + word.slice(1);
};

/**
 * The owner's kaomoji, chosen by touch: favourites (used first), their own pasted from the phone's
 * keyboard, and whether one pops up beside the face now and then. Kept on this device.
 */
export function KaomojiSettings() {
  const [prefs, setPrefs] = useState<KaomojiPrefs>(() => kaomojiPrefs());
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState('');
  const [mood, setMood] = useState('happy');
  const change = (next: KaomojiPrefs) => {
    saveKaomojiPrefs(next);
    setPrefs(next);
  };
  const toggle = (k: string) => change({ ...prefs, fav: prefs.fav.includes(k) ? prefs.fav.filter((f) => f !== k) : [...prefs.fav, k] });
  const add = () => {
    const k = own.trim().slice(0, 40);
    if (!k || prefs.own.some((o) => o.k === k)) return;
    change({ ...prefs, own: [...prefs.own, { id: mood, k }] });
    setOwn('');
  };
  const removeOwn = (k: string) => change({ ...prefs, own: prefs.own.filter((o) => o.k !== k), fav: prefs.fav.filter((f) => f !== k) });
  const favourites = prefs.fav.length + prefs.own.length;
  return (
    <div className={`backdrop-settings kaomoji-settings${open ? ' open' : ''}`}>
      <button type="button" className="backdrop-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <strong>{t.kaoTitle} (◕‿◕)</strong>
          <span className="muted small">{fill(t.kaoSummary, { count: String(favourites), pop: prefs.pop ? t.kaoPopOn : t.kaoPopOff })}</span>
        </span>
        <svg className="backdrop-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <>
          <p className="muted small">{t.kaoHint}</p>
          <label className="voice-check">
            <input type="checkbox" checked={prefs.pop} onChange={(e) => change({ ...prefs, pop: e.target.checked })} />
            <span>{t.kaoPop}</span>
          </label>
          {KAOMOJI_IDS.map((id) => {
            const mine = prefs.own.filter((o) => o.id === id);
            return (
              <div key={id} className="kaomoji-group">
                <span className="kaomoji-group-name">{nameOf(id)}</span>
                <div className="kaomoji-row">
                  {KAOMOJI[id]!.k.map((k) => (
                    <button key={k} type="button" className={`kaomoji-chip${prefs.fav.includes(k) ? ' on' : ''}`} aria-pressed={prefs.fav.includes(k)} onClick={() => toggle(k)}>
                      {k}
                    </button>
                  ))}
                  {mine.map((o) => (
                    <button key={o.k} type="button" className="kaomoji-chip on own" title={t.kaoYours} onClick={() => removeOwn(o.k)}>
                      {o.k} <span aria-hidden="true">×</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
          <strong className="kaomoji-own-title">{t.kaoOwn}</strong>
          <p className="muted small">{t.kaoOwnHint}</p>
          <form
            className="backdrop-own kaomoji-own"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input value={own} onChange={(e) => setOwn(e.target.value)} placeholder={t.kaoOwnPlaceholder} maxLength={40} aria-label={t.kaoOwn} />
            <select value={mood} onChange={(e) => setMood(e.target.value)} aria-label={t.kaoOwn}>
              {KAOMOJI_IDS.map((id) => (
                <option key={id} value={id}>
                  {nameOf(id)}
                </option>
              ))}
            </select>
            <button className="button" type="submit" disabled={!own.trim()}>
              {t.kaoAdd}
            </button>
          </form>
        </>
      )}
    </div>
  );
}
