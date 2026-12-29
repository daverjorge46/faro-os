import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useBack } from './back.ts';
import { useLayer } from './layers.ts';
import { FileSourceContext } from './ChatFiles.tsx';
import { fill, t, lang, errorText } from './i18n.ts';
import { Markdown } from './markdown.tsx';
import { changeList, newId, readList } from './shared-store.ts';
import { noteChanged, settle } from './edit-guard.ts';
import { Expenses } from './Expenses.tsx';
import { Hundred } from './Hundred.tsx';
import { Tasks } from './Tasks.tsx';
import { DictateButton } from './Dictate.tsx';

interface Goal {
  id: string;
  title: string;
  area?: string;
  /** The owner's own words: what the goal is, why, how. Any length, written or dictated. */
  details?: string;
  /** Where it stands, kept up to date by the agent. */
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
export type PlansTab = keyof typeof PATHS | 'tasks' | 'hundred' | 'expenses';
type Tab = PlansTab;
const TABS: Tab[] = ['goals', 'hundred', 'expenses', 'tasks', 'ideas', 'notes'];

const AREAS = ['health', 'relationships', 'finance', 'career', 'interests', 'productivity', 'other'] as const;
const AREA_ICON: Record<string, string> = { health: '♡', relationships: '⚇', finance: '$', career: '▤', interests: '✿', productivity: '▭', other: '◎' };

const day = (at?: number) => (at ? new Date(at).toLocaleDateString(lang, { day: 'numeric', month: 'short' }) : '');

/**
 * Goals, ideas and notes the owner keeps with the agent. They live in the
 * agent's workspace, so the agent reads and updates them as part of its work.
 */
export function Plans({ agent, onAsk, initialTab }: { agent: string; onAsk: (prompt: string) => void; initialTab?: Tab }) {
  const source = useContext(FileSourceContext);
  // Plans opens where it was left, from the bar or the animated screen alike; a link names its own tab.
  const [tab, setTab] = useState<Tab>(initialTab ?? lastTab);
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);
  useEffect(() => {
    lastTab = tab;
  }, [tab]);
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [notes, setNotes] = useState<Note[] | null>(null);
  // A note left half-written when Plans closed (another section, the animated screen) opens again
  // here, as it was: memory only, never written to the device.
  const [editing, setEditing] = useState<Note | null>(() => takeUnsavedNote());
  const [goal, setGoal] = useState<Goal | null>(null);
  // The editors as they are now, for saves that answer late, and one save at a time.
  const editingNow = useRef(editing);
  editingNow.current = editing;
  const goalNow = useRef(goal);
  goalNow.current = goal;
  const saving = useRef(false);
  const [error, setError] = useState('');

  const key = () => source?.sessionKey() ?? 'main';
  const fail = (e: unknown) => setError(errorText(e));

  const load = useCallback(() => {
    if (!source) return;
    setError('');
    readList<Goal>(source.request, key(), PATHS.goals).then((r) => setGoals(r.items), fail);
    readList<Idea>(source.request, key(), PATHS.ideas).then((r) => setIdeas(r.items), fail);
    readList<Note>(source.request, key(), PATHS.notes).then((r) => setNotes(r.items), fail);
  }, [source]);
  useEffect(load, [load]);

  const change = <T,>(path: string, set: (items: T[]) => void, fn: (items: T[]) => T[]) => {
    if (!source) return Promise.resolve(false);
    setError('');
    // Resolves true only when saved: editors close on success and keep what was written otherwise.
    return settle(changeList<T>(source.request, key(), path, fn), set, fail);
  };

  const newGoal = (area: string) => setGoal({ id: newId(), title: '', area, details: '', note: '', done: false });
  // A goal can be written as a whole text without a title: its first line becomes the title.
  const goalTitle = (g: Goal) =>
    g.title.trim() ||
    ((g.details ?? '').split('\n').map((line) => line.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) ?? '').slice(0, 120);
  // Closing keeps what was written: nothing typed or dictated is lost.
  const closeGoal = () => {
    if (!goal) return;
    const before = goals?.find((g) => g.id === goal.id);
    const changed = before ? before.title !== goal.title || (before.details ?? '') !== (goal.details ?? '') || before.area !== goal.area : goalTitle(goal) !== '';
    if (changed && goalTitle(goal)) saveGoal();
    else setGoal(null);
  };
  const saveGoal = () => {
    if (!goal || !goalTitle(goal) || saving.current) return;
    saving.current = true;
    const written = goal;
    const saved: Goal = { ...goal, title: goalTitle(goal), details: (goal.details ?? '').trim(), updatedAt: Date.now() };
    void change<Goal>(PATHS.goals, setGoals, (items) => (items.some((g) => g.id === saved.id) ? items.map((g) => (g.id === saved.id ? { ...g, ...saved } : g)) : [...items, saved])).then((ok) => {
      saving.current = false;
      // Closes only if nothing was written while it saved; otherwise the newer text stays open.
      if (ok && goalNow.current === written) setGoal(null);
    });
  };
  const toggleGoal = (goal: Goal) => void change<Goal>(PATHS.goals, setGoals, (items) => items.map((g) => (g.id === goal.id ? { ...g, done: !g.done, updatedAt: Date.now() } : g)));
  const removeGoal = (gone: Goal) =>
    confirm(fill(t.plansRemoveConfirm, { name: gone.title })) &&
    void change<Goal>(PATHS.goals, setGoals, (items) => items.filter((g) => g.id !== gone.id)).then((ok) => ok && setGoal(null));
  const askAboutGoal = (about: Goal) => onAsk(fill(t.plansGoalAsk, { goal: about.title }));
  const preview = (text?: string) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);

  const acceptIdea = (idea: Idea) => {
    onAsk(idea.prompt || idea.title);
    void change<Idea>(PATHS.ideas, setIdeas, (items) => items.filter((i) => i.id !== idea.id));
  };
  const dismissIdea = (idea: Idea) => void change<Idea>(PATHS.ideas, setIdeas, (items) => items.filter((i) => i.id !== idea.id));

  const saveNote = () => {
    if (!editing || saving.current) return;
    saving.current = true;
    const written = editing;
    const note = { ...editing, title: editing.title.trim() || t.plansUntitled, updatedAt: Date.now() };
    void change<Note>(PATHS.notes, setNotes, (items) => (items.some((n) => n.id === note.id) ? items.map((n) => (n.id === note.id ? note : n)) : [note, ...items])).then((ok) => {
      saving.current = false;
      if (ok && editingNow.current === written) setEditing(null);
    });
  };
  // The X never throws away writing silently: a changed note asks first (Save keeps it).
  const closeNote = () => {
    if (!editing) return;
    if (noteChanged(notes?.find((n) => n.id === editing.id), editing) && !confirm(t.plansDiscardConfirm)) return;
    setError('');
    setEditing(null);
  };
  // Back closes the editor on top first, with the same rule as its X (the goal editor keeps saving itself).
  useBack(!!editing, closeNote);
  useBack(!!goal, closeGoal);
  useLayer(!!editing, closeNote);
  useLayer(!!goal, closeGoal);
  // Leaving Plans some other way with a changed note keeps it for when Plans opens again.
  const notesNow = useRef(notes);
  notesNow.current = notes;
  useEffect(
    () => () => {
      const left = editingNow.current;
      if (left && noteChanged(notesNow.current?.find((n) => n.id === left.id), left)) keepUnsavedNote(left);
    },
    [],
  );
  const removeNote = (note: Note) =>
    confirm(fill(t.plansRemoveConfirm, { name: note.title })) && void change<Note>(PATHS.notes, setNotes, (items) => items.filter((n) => n.id !== note.id)).then((ok) => ok && setEditing(null));

  const open = (goals ?? []).filter((g) => !g.done);
  const done = (goals ?? []).filter((g) => g.done);

  return (
    <section className="pane">
      <header className="pane-head">
        <h2>{t.plansTitle}</h2>
        <p className="muted small">{fill(t.plansIntro, { agent })}</p>
        {/* All six at a glance (three per row on a phone); arrow keys move between them. */}
        <div
          className="pane-tabs plans-tabs"
          role="tablist"
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length]!;
            setTab(next);
            e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
          }}
        >
          {TABS.map((id) => (
            <button key={id} type="button" role="tab" data-tab={id} tabIndex={tab === id ? 0 : -1} aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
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
                  <div className="plan-text" onClick={() => setGoal(goal)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setGoal(goal)}>
                    <strong>
                      <span aria-hidden="true">{AREA_ICON[goal.area ?? 'other'] ?? AREA_ICON.other} </span>
                      {goal.title}
                    </strong>
                    {goal.details && <span className="plan-details">{preview(goal.details)}</span>}
                    <span className="muted small">{goal.note || fill(t.plansNoProgress, { agent })}</span>
                  </div>
                  <button type="button" className="plan-more" onClick={() => askAboutGoal(goal)} aria-label={fill(t.plansAskAgent, { agent })} title={fill(t.plansAskAgent, { agent })}>
                    ›
                  </button>
                </li>
              ))}
            </ul>
            <h3>{t.plansCreate}</h3>
            <ul className="plan-areas">
              {AREAS.map((area) => (
                <li key={area}>
                  <button type="button" onClick={() => newGoal(area)}>
                    <span aria-hidden="true">{AREA_ICON[area]}</span>
                    <span>{t.plansAreas[area]}</span>
                    <span aria-hidden="true">+</span>
                  </button>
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
                      <div className="plan-text" onClick={() => setGoal(goal)}>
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

      {goal && (
        <div className="viewer" role="dialog" aria-modal="true" aria-label={goal.title || t.plansCreate}>
          <header className="viewer-head">
            <input
              className="plan-note-title"
              value={goal.title}
              autoFocus={!goal.title}
              onChange={(e) => setGoal({ ...goal, title: e.target.value })}
              placeholder={t.plansGoalPlaceholder}
              maxLength={200}
            />
            {goals?.some((g) => g.id === goal.id) && (
              <button type="button" className="viewer-action" onClick={() => removeGoal(goal)}>
                {t.remove}
              </button>
            )}
            <button type="button" className="viewer-action" onClick={saveGoal} disabled={!goalTitle(goal)}>
              {t.save}
            </button>
            <button type="button" className="viewer-action close" onClick={closeGoal} aria-label={t.viewerClose}>
              ×
            </button>
          </header>
          <div className="viewer-body goal-editor">
            {error && (
              <p className="conv-error" role="alert">
                {error} {t.plansNotSaved}
              </p>
            )}
            <div className="goal-areas" role="radiogroup" aria-label={t.plansArea}>
              {AREAS.map((area) => (
                <button key={area} type="button" role="radio" aria-checked={goal.area === area} className={goal.area === area ? 'on' : ''} onClick={() => setGoal({ ...goal, area })}>
                  <span aria-hidden="true">{AREA_ICON[area]}</span> {t.plansAreas[area]}
                </button>
              ))}
            </div>
            <div className="goal-details">
              <textarea
                className="agent-editor"
                value={goal.details ?? ''}
                onChange={(e) => setGoal({ ...goal, details: e.target.value })}
                placeholder={t.plansGoalDetails}
              />
              <DictateButton value={goal.details ?? ''} onText={(details) => setGoal((g) => (g ? { ...g, details } : g))} onNotice={setError} />
            </div>
            {goal.note && (
              <p className="goal-progress">
                <strong>{fill(t.plansProgressBy, { agent })}</strong> {goal.note}
              </p>
            )}
            {goals?.some((g) => g.id === goal.id) && (
              <button
                type="button"
                className="desk-toggle"
                onClick={() => {
                  askAboutGoal(goal);
                  setGoal(null);
                }}
              >
                {fill(t.plansAskAgent, { agent })}
              </button>
            )}
          </div>
        </div>
      )}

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
            <button type="button" className="viewer-action close" onClick={closeNote} aria-label={t.viewerClose}>
              ×
            </button>
          </header>
          <div className="viewer-body">
            {error && (
              <p className="conv-error" role="alert">
                {error} {t.plansNotSaved}
              </p>
            )}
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

let lastTab: Tab = 'goals';
let unsavedNote: Note | null = null;
function keepUnsavedNote(note: Note): void {
  unsavedNote = note;
}
function takeUnsavedNote(): Note | null {
  const note = unsavedNote;
  unsavedNote = null;
  return note;
}
