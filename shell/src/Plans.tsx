import { useCallback, useContext, useEffect, useState } from 'react';
import { FileSourceContext } from './ChatFiles.tsx';
import { fill, t, lang } from './i18n.ts';
import { Markdown } from './markdown.tsx';
import { changeList, newId, readList } from './shared-store.ts';
import { Expenses } from './Expenses.tsx';
import { Hundred } from './Hundred.tsx';
import { Tasks } from './Tasks.tsx';

interface Goal {
  id: string;
  title: string;
  area?: string;
  note?: string;
  done?: boolean;
  updatedAt?: number;
}

interface Idea {
  id: string;
  title: string;
  tldr?: string;
  prompt?: string;
  createdAt?: number;
}

interface Note {
  id: string;
  title: string;
  body?: string;
  updatedAt?: number;
}

const PATHS = { goals: 'faro/goals.json', ideas: 'faro/ideas.json', notes: 'faro/notes.json' } as const;
type Tab = keyof typeof PATHS | 'tasks' | 'hundred' | 'expenses';
const TABS: Tab[] = ['goals', 'hundred', 'expenses', 'tasks', 'ideas', 'notes'];

const AREAS = ['health', 'relationships', 'finance', 'career', 'interests', 'productivity', 'other'] as const;
const AREA_ICON: Record<string, string> = { health: '♡', relationships: '⚇', finance: '$', career: '▤', interests: '✿', productivity: '▭', other: '◎' };

const day = (at?: number) => (at ? new Date(at).toLocaleDateString(lang, { day: 'numeric', month: 'short' }) : '');

/**
 * Goals, ideas and notes the owner keeps with the agent. They live in the
 * agent's workspace, so the agent reads and updates them as part of its work.
 */
export function Plans({ agent, onAsk }: { agent: string; onAsk: (prompt: string) => void }) {
  const source = useContext(FileSourceContext);
  const [tab, setTab] = useState<Tab>('goals');
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [adding, setAdding] = useState<string>('');
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState<Note | null>(null);
  const [error, setError] = useState('');

  const key = () => source?.sessionKey() ?? 'main';
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'error');

  const load = useCallback(() => {
    if (!source) return;
    setError('');
    readList<Goal>(source.request, key(), PATHS.goals).then((r) => setGoals(r.items), fail);
    readList<Idea>(source.request, key(), PATHS.ideas).then((r) => setIdeas(r.items), fail);
    readList<Note>(source.request, key(), PATHS.notes).then((r) => setNotes(r.items), fail);
  }, [source]);
  useEffect(load, [load]);

  const change = <T,>(path: string, set: (items: T[]) => void, fn: (items: T[]) => T[]) => {
    if (!source) return Promise.resolve();
    setError('');
    return changeList<T>(source.request, key(), path, fn).then(set, fail);
  };

  const addGoal = () => {
    const name = title.trim();
    if (!name) return;
    void change<Goal>(PATHS.goals, setGoals, (items) => [...items, { id: newId(), title: name, area: adding, note: '', done: false, updatedAt: Date.now() }]).then(() => {
      setTitle('');
      setAdding('');
    });
  };
  const toggleGoal = (goal: Goal) => void change<Goal>(PATHS.goals, setGoals, (items) => items.map((g) => (g.id === goal.id ? { ...g, done: !g.done, updatedAt: Date.now() } : g)));
  const removeGoal = (goal: Goal) => confirm(fill(t.plansRemoveConfirm, { name: goal.title })) && void change<Goal>(PATHS.goals, setGoals, (items) => items.filter((g) => g.id !== goal.id));
  const askAboutGoal = (goal: Goal) => onAsk(fill(t.plansGoalAsk, { goal: goal.title }));

  const acceptIdea = (idea: Idea) => {
    onAsk(idea.prompt || idea.title);
    void change<Idea>(PATHS.ideas, setIdeas, (items) => items.filter((i) => i.id !== idea.id));
  };
  const dismissIdea = (idea: Idea) => void change<Idea>(PATHS.ideas, setIdeas, (items) => items.filter((i) => i.id !== idea.id));

  const saveNote = () => {
    if (!editing) return;
    const note = { ...editing, title: editing.title.trim() || t.plansUntitled, updatedAt: Date.now() };
    void change<Note>(PATHS.notes, setNotes, (items) => (items.some((n) => n.id === note.id) ? items.map((n) => (n.id === note.id ? note : n)) : [note, ...items])).then(() => setEditing(null));
  };
  const removeNote = (note: Note) =>
    confirm(fill(t.plansRemoveConfirm, { name: note.title })) && void change<Note>(PATHS.notes, setNotes, (items) => items.filter((n) => n.id !== note.id)).then(() => setEditing(null));

  const open = (goals ?? []).filter((g) => !g.done);
  const done = (goals ?? []).filter((g) => g.done);

  return (
    <section className="pane">
      <header className="pane-head">
        <h2>{t.plansTitle}</h2>
        <p className="muted small">{fill(t.plansIntro, { agent })}</p>
        <div className="pane-tabs" role="tablist">
          {TABS.map((id) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
              {t.plansTabs[id]}
              {id === 'ideas' && ideas && ideas.length > 0 ? ` · ${ideas.length}` : ''}
            </button>
          ))}
        </div>
      </header>
      <div className="pane-body">
        {error && <p className="conv-error">{error}</p>}

        {tab === 'tasks' && <Tasks agent={agent} onAsk={onAsk} />}
        {tab === 'hundred' && <Hundred agent={agent} onAsk={onAsk} />}
        {tab === 'expenses' && <Expenses agent={agent} onAsk={onAsk} />}
        {tab === 'goals' && (
          <>
            {goals === null && !error && <p className="muted">{t.loading}</p>}
            <ul className="plan-list">
              {open.map((goal) => (
                <li key={goal.id}>
                  <button type="button" className="plan-check" onClick={() => toggleGoal(goal)} aria-label={t.plansMarkDone} />
                  <div className="plan-text" onClick={() => askAboutGoal(goal)}>
                    <strong>{goal.title}</strong>
                    <span className="muted small">{goal.note || fill(t.plansNoProgress, { agent })}</span>
                  </div>
                  <button type="button" className="plan-more" onClick={() => removeGoal(goal)} aria-label={t.remove}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <h3>{t.plansCreate}</h3>
            <ul className="plan-areas">
              {AREAS.map((area) => (
                <li key={area}>
                  {adding === area ? (
                    <form
                      className="plan-add"
                      onSubmit={(e) => {
                        e.preventDefault();
                        addGoal();
                      }}
                    >
                      <span aria-hidden="true">{AREA_ICON[area]}</span>
                      <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t.plansGoalPlaceholder} maxLength={120} />
                      <button type="submit" disabled={!title.trim()}>
                        {t.save}
                      </button>
                    </form>
                  ) : (
                    <button type="button" onClick={() => (setAdding(area), setTitle(''))}>
                      <span aria-hidden="true">{AREA_ICON[area]}</span>
                      <span>{t.plansAreas[area]}</span>
                      <span aria-hidden="true">+</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {done.length > 0 && (
              <>
                <h3>{t.plansDone}</h3>
                <ul className="plan-list done">
                  {done.map((goal) => (
                    <li key={goal.id}>
                      <button type="button" className="plan-check on" onClick={() => toggleGoal(goal)} aria-label={t.plansMarkOpen} />
                      <div className="plan-text">
                        <strong>{goal.title}</strong>
                        <span className="muted small">{day(goal.updatedAt)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}

        {tab === 'ideas' && (
          <>
            {ideas === null && !error && <p className="muted">{t.loading}</p>}
            {ideas?.length === 0 && <p className="muted">{fill(t.plansNoIdeas, { agent })}</p>}
            <ul className="plan-ideas">
              {ideas?.map((idea) => (
                <li key={idea.id}>
                  <strong>{idea.title}</strong>
                  {idea.tldr && <p className="muted small">{idea.tldr}</p>}
                  <div className="plan-idea-buttons">
                    <button type="button" onClick={() => dismissIdea(idea)}>
                      {t.plansDismiss}
                    </button>
                    <button type="button" className="primary" onClick={() => acceptIdea(idea)}>
                      {t.plansAccept}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <button type="button" className="plan-ask" onClick={() => onAsk(t.plansIdeasAsk)}>
              {fill(t.plansIdeasAskButton, { agent })}
            </button>
          </>
        )}

        {tab === 'notes' && (
          <>
            <button type="button" className="plan-ask" onClick={() => setEditing({ id: newId(), title: '', body: '' })}>
              + {t.plansNewNote}
            </button>
            {notes === null && !error && <p className="muted">{t.loading}</p>}
            {notes?.length === 0 && <p className="muted">{t.plansNoNotes}</p>}
            <ul className="lib-list">
              {[...(notes ?? [])]
                .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
                .map((note) => (
                  <li key={note.id}>
                    <button type="button" onClick={() => setEditing(note)}>
                      <span className="lib-kind">✎</span>
                      <span className="lib-name">
                        <strong>{note.title}</strong>
                        <span className="muted small">{[day(note.updatedAt), (note.body ?? '').replace(/\s+/g, ' ').slice(0, 60)].filter(Boolean).join(' · ')}</span>
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          </>
        )}
      </div>

      {editing && (
        <div className="viewer" role="dialog" aria-modal="true" aria-label={editing.title || t.plansNewNote}>
          <header className="viewer-head">
            <input className="plan-note-title" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder={t.plansNoteTitle} maxLength={120} />
            {notes?.some((n) => n.id === editing.id) && (
              <button type="button" className="viewer-action" onClick={() => removeNote(editing)}>
                {t.remove}
              </button>
            )}
            <button type="button" className="viewer-action" onClick={saveNote}>
              {t.save}
            </button>
            <button type="button" className="viewer-action close" onClick={() => setEditing(null)} aria-label={t.viewerClose}>
              ×
            </button>
          </header>
          <div className="viewer-body">
            <textarea className="agent-editor" value={editing.body ?? ''} onChange={(e) => setEditing({ ...editing, body: e.target.value })} placeholder={t.plansNoteBody} />
            {editing.body && (
              <div className="viewer-text">
                <Markdown text={editing.body} />
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
