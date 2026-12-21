import { useEffect, useState } from 'react';
import { fill, lang, t } from './i18n.ts';

type Part = 'morning' | 'midday' | 'afternoon' | 'evening';
type Style = 'company' | 'health' | 'ideas' | 'learn' | 'fun' | 'interests';

interface CareConfig {
  on: boolean;
  slots: Array<{ part: Part; on: boolean; time: string }>;
  days: 'all' | 'weekdays' | 'weekends';
  how: 'ring' | 'auto';
  length: 'short' | 'chat';
  styles: Style[];
  quietFrom: string;
  quietTo: string;
  maxPerDay: number;
  pausedUntil: number;
  tz: string;
  lang: 'es' | 'en';
  note: string;
}

interface LogEntry {
  at: number;
  part: Part | 'test';
  answer: 'talk' | 'auto' | 'fine' | 'written' | 'later' | 'missed';
}

const PART_ICON: Record<Part, string> = { morning: '🌅', midday: '☀️', afternoon: '🌇', evening: '🌙' };
const STYLE_ICON: Record<Style, string> = { company: '🤗', health: '💊', ideas: '💡', learn: '📚', fun: '🎲', interests: '📰' };

/**
 * Care: when and how the agent calls the owner by itself. Three plain steps (when, how, what
 * about), then quiet hours and a pause; every change is saved at once.
 */
export function CareSection({ agent }: { agent: string }) {
  const [cfg, setCfg] = useState<CareConfig | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [note, setNote] = useState('');
  const [tested, setTested] = useState('');
  // A failure is said, never hidden: a change that did not save must not look saved.
  const [failed, setFailed] = useState('');
  const [tries, setTries] = useState(0);
  useEffect(() => {
    void fetch('/faro/api/care')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { config: CareConfig; log: LogEntry[] }) => {
        setCfg(body.config);
        setLog(body.log ?? []);
        setFailed('');
      })
      .catch(() => setFailed(t.errFailed));
  }, [tries]);
  const save = (change: Partial<CareConfig>) => {
    if (!cfg) return;
    // The phone's own time zone and language go with every change.
    const next = { ...cfg, ...change, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || cfg.tz, lang: lang === 'en' ? 'en' : 'es' } as CareConfig;
    const before = cfg;
    setCfg(next);
    setFailed('');
    void fetch('/faro/api/care', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { config?: CareConfig }) => body.config && setCfg(body.config))
      .catch(() => {
        // Not saved: back to what is really set, and said.
        setCfg(before);
        setFailed(t.errFailed);
      });
  };
  if (!cfg)
    return failed ? (
      <p className="conv-error">
        {failed}{' '}
        <button type="button" className="link" onClick={() => setTries((n) => n + 1)}>
          {t.retry}
        </button>
      </p>
    ) : (
      <p className="muted">{t.loading}</p>
    );
  const paused = cfg.pausedUntil > Date.now();
  const slot = (part: Part) => cfg.slots.find((s) => s.part === part)!;
  const setSlot = (part: Part, change: Partial<{ on: boolean; time: string }>) => save({ slots: cfg.slots.map((s) => (s.part === part ? { ...s, ...change } : s)) });
  const toggleStyle = (style: Style) => {
    const has = cfg.styles.includes(style);
    const styles = has ? cfg.styles.filter((s) => s !== style) : [...cfg.styles, style];
    if (styles.length) save({ styles });
  };
  return (
    <div className="care">
      <p className="muted">{fill(t.careIntro, { agent })}</p>
      {failed && <p className="conv-error">{failed}</p>}
      <label className="care-switch">
        <input type="checkbox" checked={cfg.on} onChange={(e) => save({ on: e.target.checked, pausedUntil: 0 })} />
        <span>{fill(t.careOn, { agent })}</span>
      </label>

      <fieldset className="care-step" disabled={!cfg.on}>
        <legend>
          <span className="care-n">1</span> {t.careWhen}
        </legend>
        <div className="care-slots">
          {(['morning', 'midday', 'afternoon', 'evening'] as Part[]).map((part) => (
            <div key={part} className={`care-slot${slot(part).on ? ' on' : ''}`}>
              <label>
                <input type="checkbox" checked={slot(part).on} onChange={(e) => setSlot(part, { on: e.target.checked })} />
                <span aria-hidden="true">{PART_ICON[part]}</span> {t.careParts[part]}
              </label>
              <input type="time" value={slot(part).time} disabled={!slot(part).on} onChange={(e) => e.target.value && setSlot(part, { time: e.target.value })} aria-label={t.careParts[part]} />
            </div>
          ))}
        </div>
        <div className="care-choice">
          {(['all', 'weekdays', 'weekends'] as const).map((days) => (
            <button key={days} type="button" className={cfg.days === days ? 'on' : ''} onClick={() => save({ days })}>
              {t.careDays[days]}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="care-step" disabled={!cfg.on}>
        <legend>
          <span className="care-n">2</span> {t.careHow}
        </legend>
        <div className="care-choice big">
          <button type="button" className={cfg.how === 'ring' ? 'on' : ''} onClick={() => save({ how: 'ring' })}>
            <strong>📞 {t.careRing}</strong>
            <span>{t.careRingHint}</span>
          </button>
          <button type="button" className={cfg.how === 'auto' ? 'on' : ''} onClick={() => save({ how: 'auto' })}>
            <strong>🔊 {t.careAuto}</strong>
            <span>{t.careAutoHint}</span>
          </button>
        </div>
        <div className="care-choice">
          <button type="button" className={cfg.length === 'short' ? 'on' : ''} onClick={() => save({ length: 'short' })}>
            {t.careShort}
          </button>
          <button type="button" className={cfg.length === 'chat' ? 'on' : ''} onClick={() => save({ length: 'chat' })}>
            {t.careChat}
          </button>
        </div>
      </fieldset>

      <fieldset className="care-step" disabled={!cfg.on}>
        <legend>
          <span className="care-n">3</span> {t.careWhat}
        </legend>
        <div className="care-styles">
          {(Object.keys(STYLE_ICON) as Style[]).map((style) => (
            <button key={style} type="button" className={cfg.styles.includes(style) ? 'on' : ''} onClick={() => toggleStyle(style)} aria-pressed={cfg.styles.includes(style)}>
              <span aria-hidden="true">{STYLE_ICON[style]}</span>
              {t.careStyles[style]}
            </button>
          ))}
        </div>
        <label className="care-note">
          {fill(t.careNoteLabel, { agent })}
          <textarea
            rows={2}
            maxLength={300}
            placeholder={t.careNotePlaceholder}
            value={note || cfg.note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={() => note !== '' && save({ note })}
          />
        </label>
      </fieldset>

      <fieldset className="care-step" disabled={!cfg.on}>
        <legend>{t.careLimits}</legend>
        <div className="care-row">
          <span>{t.careQuiet}</span>
          <input type="time" value={cfg.quietFrom} onChange={(e) => e.target.value && save({ quietFrom: e.target.value })} aria-label={t.careQuietFrom} />
          <span>–</span>
          <input type="time" value={cfg.quietTo} onChange={(e) => e.target.value && save({ quietTo: e.target.value })} aria-label={t.careQuietTo} />
        </div>
        <div className="care-row">
          <span>{t.careMax}</span>
          <select value={cfg.maxPerDay} onChange={(e) => save({ maxPerDay: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="care-choice">
          {paused ? (
            <button type="button" onClick={() => save({ pausedUntil: 0 })}>
              ▶️ {fill(t.careResume, { date: new Date(cfg.pausedUntil).toLocaleDateString() })}
            </button>
          ) : (
            <>
              <button type="button" onClick={() => save({ pausedUntil: Date.now() + 86_400_000 })}>
                ⏸ {t.carePauseDay}
              </button>
              <button type="button" onClick={() => save({ pausedUntil: Date.now() + 7 * 86_400_000 })}>
                ⏸ {t.carePauseWeek}
              </button>
            </>
          )}
        </div>
      </fieldset>

      <div className="care-row">
        <button
          type="button"
          className="care-test"
          onClick={() =>
            void fetch('/faro/api/care/test', { method: 'POST' })
              .then((r) => r.json())
              .then((body: { ringing?: boolean }) => setTested(body.ringing ? t.careTestRinging : t.careTestNoPhone))
              .catch(() => setTested(t.careTestNoPhone))
          }
        >
          {fill(t.careTest, { agent })}
        </button>
        {tested && <span className="muted small">{tested}</span>}
      </div>
      <p className="muted small">{fill(t.careVoiceHint, { agent })}</p>

      {log.length > 0 && (
        <>
          <h3 className="care-h">{t.careRecent}</h3>
          <ul className="care-log">
            {log.slice(0, 10).map((e) => (
              <li key={e.at}>
                <span>{new Date(e.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                <span>{e.part === 'test' ? t.careTestShort : t.careParts[e.part]}</span>
                <span>{t.careAnswers[e.answer]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
