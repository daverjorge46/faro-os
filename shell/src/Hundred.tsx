import { useCallback, useContext, useEffect, useState } from 'react';
import { FileSourceContext } from './ChatFiles.tsx';
import { fill, lang, t } from './i18n.ts';
import { changeList, newId, readList } from './shared-store.ts';
import { CHALLENGE_DAYS, addDays, challengeState, cleanChallenges, localDay } from './trackers.ts';
import type { Challenge } from './trackers.ts';

export const HUNDRED_PATH = 'faro/hundred-days.json';

const dayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString(lang, { day: 'numeric', month: 'short' });
};

/**
 * 100-day challenges: one habit a day for 100 days. A big "done today" button,
 * the 100 days at a glance, and the streak. The agent can mark a day too.
 */
export function Hundred({ agent, onAsk }: { agent: string; onAsk: (prompt: string) => void }) {
  const source = useContext(FileSourceContext);
  const [items, setItems] = useState<Challenge[] | null>(null);
  const [title, setTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const today = localDay();

  const key = () => source?.sessionKey() ?? 'main';
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'error');

  const load = useCallback(() => {
    if (!source) return;
    setError('');
    readList<Challenge>(source.request, key(), HUNDRED_PATH).then((r) => setItems(cleanChallenges(r.items)), fail);
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);

  const change = (fn: (list: Challenge[]) => Challenge[]) => {
    if (!source) return Promise.resolve();
    setError('');
    return changeList<Challenge>(source.request, key(), HUNDRED_PATH, fn).then((next) => setItems(cleanChallenges(next)), fail);
  };

  const create = (name: string) => {
    const text = name.trim().slice(0, 80);
    if (!text) return;
    void change((list) => [...list, { id: newId(), title: text, start: today, done: [], createdAt: Date.now() }]).then(() => {
      setTitle('');
      setAdding(false);
    });
  };
  /** Marks a day done, or not done (for a day forgotten or ticked by mistake). Never a day still to come. */
  const toggle = (challenge: Challenge, day: string) => {
    if (day > today) return;
    void change((list) =>
      list.map((c) => {
        if (c.id !== challenge.id) return c;
        const done = new Set(Array.isArray(c.done) ? c.done : []);
        if (done.has(day)) done.delete(day);
        else done.add(day);
        return { ...c, done: [...done].sort() };
      }),
    );
  };
  const remove = (challenge: Challenge) => confirm(fill(t.plansRemoveConfirm, { name: challenge.title })) && void change((list) => list.filter((c) => c.id !== challenge.id));

  const active = (items ?? []).filter((c) => !challengeState(c, today).finished);
  const finished = (items ?? []).filter((c) => challengeState(c, today).finished);

  return (
    <div className="track">
      {error && <p className="conv-error">{error}</p>}
      <p className="muted small">{fill(t.hundredIntro, { agent })}</p>
      {items === null && !error && <p className="muted">{t.loading}</p>}

      {active.map((c) => {
        const s = challengeState(c, today);
        return (
          <article key={c.id} className="track-card hundred">
            <header className="hundred-head">
              <h3>{c.title}</h3>
              <button type="button" className="plan-more" onClick={() => remove(c)} aria-label={t.remove}>
                ×
              </button>
            </header>
            <p className="hundred-day">
              {s.day < 1 ? fill(t.hundredStarts, { day: dayLabel(c.start) }) : fill(t.hundredDayOf, { day: s.day, total: CHALLENGE_DAYS })}
            </p>
            <p className="muted small">
              {[fill(s.doneCount === 1 ? t.hundredDoneOne : t.hundredDone, { n: s.doneCount }), s.streak > 0 ? `🔥 ${fill(s.streak === 1 ? t.hundredStreakOne : t.hundredStreak, { n: s.streak })}` : ''].filter(Boolean).join(' · ')}
            </p>
            <button type="button" className={`track-big${s.doneToday ? ' done' : ''}`} onClick={() => toggle(c, today)} aria-pressed={s.doneToday} disabled={s.day < 1}>
              {s.doneToday ? `✓ ${t.hundredDoneToday}` : t.hundredMarkToday}
            </button>
            <div className="hundred-grid" role="grid" aria-label={fill(t.hundredGrid, { title: c.title })}>
              {s.cells.map((cell, i) => {
                const day = addDays(c.start, i);
                return (
                  <button
                    key={day}
                    type="button"
                    className={`hundred-cell ${cell}`}
                    onClick={() => toggle(c, day)}
                    disabled={cell === 'future'}
                    title={`${fill(t.hundredDayN, { n: i + 1 })} · ${dayLabel(day)}`}
                    aria-label={`${fill(t.hundredDayN, { n: i + 1 })}, ${dayLabel(day)}: ${t.hundredCell[cell]}`}
                  />
                );
              })}
            </div>
            <button type="button" className="plan-ask" onClick={() => onAsk(fill(t.hundredRemind, { title: c.title }))}>
              {fill(t.hundredRemindButton, { agent })}
            </button>
          </article>
        );
      })}

      {items !== null && (
        <div className="track-card track-add">
          <h3>{t.hundredNew}</h3>
          {adding || active.length === 0 ? (
            <>
              <form
                className="track-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  create(title);
                }}
              >
                <input autoFocus={adding} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t.hundredPlaceholder} aria-label={t.hundredNew} maxLength={80} />
                <button type="submit" className="track-small" disabled={!title.trim()}>
                  {t.hundredStart}
                </button>
              </form>
              <div className="track-chips">
                {t.hundredIdeas.map((idea) => (
                  <button key={idea} type="button" onClick={() => create(idea)}>
                    {idea}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <button type="button" className="plan-ask" onClick={() => setAdding(true)}>
              + {t.hundredNew}
            </button>
          )}
        </div>
      )}

      {finished.length > 0 && (
        <>
          <h3>{t.hundredFinished}</h3>
          <ul className="plan-list done">
            {finished.map((c) => {
              const s = challengeState(c, today);
              return (
                <li key={c.id}>
                  <span className="track-icon" aria-hidden="true">
                    {s.doneCount >= CHALLENGE_DAYS ? '🏆' : '✓'}
                  </span>
                  <div className="plan-text">
                    <strong>{c.title}</strong>
                    <span className="muted small">{fill(t.hundredFinishedLine, { n: s.doneCount, total: CHALLENGE_DAYS, from: dayLabel(c.start) })}</span>
                  </div>
                  <button type="button" className="plan-more" onClick={() => remove(c)} aria-label={t.remove}>
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
