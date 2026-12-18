import { useState } from 'react';
import { BackdropScene } from './companion-background.tsx';
import { type Backdrop, backdropSky, parseBackdrop, saveBackdrop, savedBackdrop } from './companion-backdrop.ts';
import { t } from './i18n.ts';

/** Backgrounds ready to pick for the animated screen: what each is called and what it draws. */
const PRESETS: Array<{ name: keyof typeof t.backdropNames; spec: string }> = [
  { name: 'city', spec: 'city stars moon' },
  { name: 'beach', spec: 'beach sunset birds' },
  { name: 'mountains', spec: 'mountains stars moon' },
  { name: 'desert', spec: 'desert sunset birds' },
  { name: 'lighthouse', spec: 'lighthouse stars moon' },
  { name: 'sea', spec: 'fish bubbles' },
  { name: 'garden', spec: 'flowers rainbow' },
  { name: 'fireworks', spec: 'fireworks city' },
  { name: 'planets', spec: 'planets' },
  { name: 'meteors', spec: 'meteors mountains' },
  { name: 'aurora', spec: 'aurora mountains stars' },
  { name: 'forest', spec: 'forest fireflies moon' },
  { name: 'rainCity', spec: 'city rain' },
  { name: 'snow', spec: 'mountains snow' },
  { name: 'balloons', spec: 'balloons clouds' },
  { name: 'hearts', spec: 'pink hearts' },
  { name: 'party', spec: 'confetti balloons' },
  { name: 'space', spec: 'space' },
];

const same = (a: Backdrop | null, b: Backdrop | null) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The background of the animated screen, chosen by touch: the sky of the hour, a ready-made scene,
 * or one made from a few words ("playa con luna y 🐬"). Kept on this device; the agent can still
 * change it when asked.
 */
export function BackdropSettings() {
  const [chosen, setChosen] = useState<Backdrop | null>(() => savedBackdrop());
  const [own, setOwn] = useState('');
  const [missed, setMissed] = useState(false);
  // Folded by default: one line saying which background is on; the choices open on a touch.
  const [open, setOpen] = useState(false);
  const pick = (next: Backdrop | null) => {
    saveBackdrop(next);
    setChosen(next);
    window.dispatchEvent(new CustomEvent('faro:backdrop'));
  };
  const make = () => {
    const next = parseBackdrop(own);
    setMissed(next === null);
    if (next === null) return;
    pick(next === 'auto' ? null : next);
    setOwn('');
  };
  const tile = (key: string, label: string, backdrop: Backdrop | null) => {
    const [a, b] = backdrop ? backdropSky(backdrop) : ['#2b3f7a', '#0a1022'];
    return (
      <button key={key} type="button" className={`backdrop-tile${same(chosen, backdrop) ? ' on' : ''}`} aria-pressed={same(chosen, backdrop)} onClick={() => pick(backdrop)}>
        <span className="backdrop-tile-art" style={{ background: `radial-gradient(circle at 50% 40%, ${a}, ${b})` }}>
          {backdrop ? <BackdropScene backdrop={backdrop} preview /> : <span className="backdrop-tile-auto" aria-hidden="true">🌗</span>}
        </span>
        <span className="backdrop-tile-name">{label}</span>
      </button>
    );
  };
  const preset = PRESETS.map((p) => ({ ...p, backdrop: parseBackdrop(p.spec) as Backdrop }));
  const custom = chosen && !preset.some((p) => same(p.backdrop, chosen)) ? chosen : null;
  const current = !chosen ? t.backdropAuto : custom ? t.backdropYours : t.backdropNames[preset.find((p) => same(p.backdrop, chosen))!.name];
  return (
    <div className={`backdrop-settings${open ? ' open' : ''}`}>
      <button type="button" className="backdrop-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <strong>{t.backdropTitle}</strong>
          <span className="muted small">{current}</span>
        </span>
        <svg className="backdrop-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
      <>
      <p className="muted small">{t.backdropHint}</p>
      <div className="backdrop-grid">
        {tile('auto', t.backdropAuto, null)}
        {custom && tile('custom', t.backdropYours, custom)}
        {preset.map((p) => tile(p.name, t.backdropNames[p.name], p.backdrop))}
      </div>
      <form
        className="backdrop-own"
        onSubmit={(e) => {
          e.preventDefault();
          make();
        }}
      >
        <input value={own} onChange={(e) => { setOwn(e.target.value); setMissed(false); }} placeholder={t.backdropOwnPlaceholder} maxLength={80} aria-label={t.backdropOwn} />
        <button className="button" type="submit" disabled={!own.trim()}>{t.backdropOwn}</button>
      </form>
      <p className="muted small">{missed ? t.backdropMissed : t.backdropOwnHint}</p>
      </>
      )}
    </div>
  );
}
