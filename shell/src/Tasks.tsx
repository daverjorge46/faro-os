import { useCallback, useContext, useEffect, useState } from 'react';
import { FileSourceContext } from './ChatFiles.tsx';
import { fill, t, lang } from './i18n.ts';
import { describe, upcoming } from './schedule.ts';
import type { Schedule } from './schedule.ts';

interface Job {
  id: string;
  name?: string;
  description?: string;
  enabled?: boolean;
  declarationKey?: string;
  schedule?: Schedule;
  payload?: { kind?: string; message?: string; text?: string };
  state?: { nextRunAtMs?: number; lastRunAtMs?: number; lastStatus?: string; lastRunStatus?: string; lastError?: string; lastDurationMs?: number; consecutiveErrors?: number };
}

interface RunEntry {
  ts: number;
  runAtMs?: number;
  status?: string;
  durationMs?: number;
  error?: string;
  summary?: string;
}

const WEEK = 7 * 86_400_000;
const dayLabel = (at: number) => {
  const d = new Date(at);
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86_400_000);
  if (d.toDateString() === today.toDateString()) return t.tasksToday;
  if (d.toDateString() === tomorrow.toDateString()) return t.tasksTomorrow;
  return d.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'short' });
};
const clock = (at: number) => new Date(at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
const when = (at: number) => `${dayLabel(at)} ${clock(at)}`;
/** Jobs the engine or a plugin keeps for itself (memory upkeep and the like). */
const isSystem = (job: Job) => /^\[managed-by=/.test(job.description ?? '') || /^[a-z0-9-]+:/.test(job.declarationKey ?? '');
const requestOf = (job: Job) => {
  const text = job.payload?.message ?? job.payload?.text ?? '';
  return text.startsWith('__') ? '' : text;
};
const words = () => ({ daily: t.tasksDaily, weekly: t.tasksWeekly, monthly: t.tasksMonthly, everyMinutes: t.tasksEveryMinutes, everyHours: t.tasksEveryHours, once: t.tasksOnce, custom: t.tasksCustom, weekdays: t.tasksWeekdays });

/**
 * Everything the agent does on its own and when: the week ahead day by day,
 * and each scheduled task with its last result, to pause, run, look back on,
 * change (through the agent) or delete.
 */
export function Tasks({ agent, onAsk }: { agent: string; onAsk: (prompt: string) => void }) {
  const source = useContext(FileSourceContext);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [open, setOpen] = useState('');
  const [runs, setRuns] = useState<Record<string, RunEntry[]>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [showSystem, setShowSystem] = useState(false);

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'error');
  const load = useCallback(() => {
    if (!source) return;
    source.request<{ jobs?: Job[] }>('cron.list', { includeDisabled: true, limit: 200 }).then((r) => setJobs(r.jobs ?? []), fail);
  }, [source]);
  useEffect(load, [load]);

  const act = (job: Job, method: string, params: Record<string, unknown>) => {
    if (!source) return;
    setBusy(job.id);
    setError('');
    source
      .request(method, params)
      .then(load, fail)
      .finally(() => setBusy(''));
  };
  const toggle = (job: Job) => act(job, 'cron.update', { id: job.id, patch: { enabled: job.enabled === false } });
  const runNow = (job: Job) => act(job, 'cron.run', { id: job.id });
  const remove = (job: Job) => confirm(fill(t.tasksDeleteConfirm, { name: job.name ?? job.id })) && act(job, 'cron.remove', { id: job.id });
  const history = (job: Job) => {
    if (open === job.id) return setOpen('');
    setOpen(job.id);
    source
      ?.request<{ entries?: RunEntry[] }>('cron.runs', { id: job.id, limit: 10 })
      .then((r) => setRuns((all) => ({ ...all, [job.id]: r.entries ?? [] })))
      .catch(() => undefined);
  };

  const now = Date.now();
  const mine = (jobs ?? []).filter((job) => !isSystem(job));
  const system = (jobs ?? []).filter(isSystem);
  const nextOf = (job: Job) => (job.enabled === false ? undefined : (job.state?.nextRunAtMs ?? upcoming(job.schedule ?? {}, now, now + 366 * 86_400_000, 1)[0]));
  // The week ahead: every time an active task of the owner's will run.
  const week = mine
    .filter((job) => job.enabled !== false && job.schedule)
    .flatMap((job) => upcoming(job.schedule!, now, now + WEEK, 30).map((at) => ({ at, job })))
    .sort((a, b) => a.at - b.at)
    .slice(0, 60);
  const days: Array<{ label: string; items: typeof week }> = [];
  for (const item of week) {
    const label = dayLabel(item.at);
    const last = days[days.length - 1];
    if (last?.label === label) last.items.push(item);
    else days.push({ label, items: [item] });
  }

  const card = (job: Job) => {
    const next = nextOf(job);
    const status = job.state?.lastRunStatus ?? job.state?.lastStatus;
    const failed = !!status && !/^(ok|succeeded|skipped)$/i.test(status);
    const request = requestOf(job);
    return (
      <li key={job.id} className={`task${job.enabled === false ? ' off' : ''}`}>
        <div className="task-main">
          <strong>{job.name ?? job.id}</strong>
          <p className="small">{job.schedule ? describe(job.schedule, words(), next) : ''}</p>
          <p className="muted small">
            {[job.enabled === false ? t.tasksPaused : next ? fill(t.tasksNext, { when: when(next) }) : t.tasksNoNext, job.state?.lastRunAtMs ? fill(failed ? t.tasksLastFailed : t.tasksLastOk, { when: when(job.state.lastRunAtMs) }) : t.tasksNeverRan]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {failed && job.state?.lastError && <p className="small task-error">{job.state.lastError}</p>}
          {request && open === job.id && <p className="small task-request">{request}</p>}
        </div>
        <label className="task-switch" title={job.enabled === false ? t.tasksResume : t.tasksPause}>
          <input type="checkbox" checked={job.enabled !== false} disabled={busy === job.id} onChange={() => toggle(job)} />
          <span aria-hidden="true" />
        </label>
        <div className="task-actions">
          <button type="button" className="agent-run" onClick={() => runNow(job)} disabled={busy === job.id}>
            ▶ {t.tasksRunNow}
          </button>
          <button type="button" className="agent-run" onClick={() => history(job)}>
            {open === job.id ? t.tasksHide : t.tasksDetails}
          </button>
          <button type="button" className="agent-run" onClick={() => onAsk(fill(t.tasksChangePrompt, { name: job.name ?? job.id }))}>
            {t.tasksChange}
          </button>
          {!isSystem(job) && (
            <button type="button" className="agent-run danger" onClick={() => remove(job)} disabled={busy === job.id}>
              {t.libDelete}
            </button>
          )}
        </div>
        {open === job.id && (
          <ul className="task-runs">
            {runs[job.id] === undefined && <li className="muted small">{t.loading}</li>}
            {runs[job.id]?.length === 0 && <li className="muted small">{t.tasksNeverRan}</li>}
            {runs[job.id]?.map((run) => {
              const at = run.runAtMs ?? run.ts;
              const bad = !!run.status && !/^(ok|succeeded|skipped)$/i.test(run.status);
              return (
                <li key={`${at}${run.status}`} className="small">
                  <span className={bad ? 'task-bad' : 'task-good'}>{bad ? '✕' : '✓'}</span> {when(at)}
                  {run.durationMs ? ` · ${Math.max(1, Math.round(run.durationMs / 1000))} s` : ''}
                  {bad && run.error ? ` · ${run.error}` : ''}
                </li>
              );
            })}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      {error && <p className="conv-error">{error}</p>}
      <button type="button" className="plan-ask" onClick={() => {
        const wish = prompt(t.tasksNewPrompt);
        if (wish?.trim()) onAsk(fill(t.tasksNewAsk, { wish: wish.trim() }));
      }}>
        + {fill(t.tasksNew, { agent })}
      </button>
      {jobs === null && !error && <p className="muted">{t.loading}</p>}

      {jobs !== null && (
        <>
          <h3>{t.tasksWeek}</h3>
          {days.length === 0 && <p className="muted small">{t.tasksWeekEmpty}</p>}
          <div className="task-week">
            {days.map((group) => (
              <div key={group.label}>
                <p className="task-day">{group.label}</p>
                <ul>
                  {group.items.map(({ at, job }) => (
                    <li key={`${job.id}${at}`}>
                      <span className="task-time">{clock(at)}</span> {job.name ?? job.id}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <h3>{fill(t.tasksAll, { count: mine.length })}</h3>
          {mine.length === 0 && <p className="muted small">{fill(t.tasksNone, { agent })}</p>}
          <ul className="task-list">{[...mine].sort((a, b) => Number(a.enabled === false) - Number(b.enabled === false) || (nextOf(a) ?? Infinity) - (nextOf(b) ?? Infinity)).map(card)}</ul>

          {system.length > 0 && (
            <>
              <button type="button" className="task-system" onClick={() => setShowSystem(!showSystem)}>
                {showSystem ? '▾' : '▸'} {fill(t.tasksSystem, { count: system.length })}
              </button>
              {showSystem && <ul className="task-list">{system.map(card)}</ul>}
            </>
          )}
        </>
      )}
    </>
  );
}
