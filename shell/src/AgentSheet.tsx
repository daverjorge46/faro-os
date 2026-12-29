import { PaneTabs } from './PaneTabs.tsx';
import { useTranslated } from './translate.ts';
import { useBack } from './back.ts';
import { useFocusTrap, useLayer } from './layers.ts';
import { useId, useRef, useContext, useEffect, useState } from 'react';
import { FileSourceContext } from './ChatFiles.tsx';
import { conversationTitle } from './Conversations.tsx';
import { fill, t, lang, errorText } from './i18n.ts';
import { Markdown } from './markdown.tsx';
import { Mail } from './Mail.tsx';
import { Dreams } from './Dreams.tsx';
import { Orb } from './Orb.tsx';

interface Job {
  id: string;
  name?: string;
  description?: string;
  enabled?: boolean;
  schedule?: { kind?: string; expr?: string; tz?: string };
  state?: { nextRunAtMs?: number; lastRunAtMs?: number; lastStatus?: string };
}

interface AuditEvent {
  eventId: string;
  occurredAt: number;
  sessionKey?: string;
  runId?: string;
  kind?: string;
  action?: string;
  status?: string;
}

interface Run {
  id: string;
  at: number;
  status: string;
  sessionKey: string;
  steps: number;
}

type Tab = 'activity' | 'mail' | 'approvals' | 'identity' | 'dreams';

const clock = (at: number) => new Date(at).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
const day = (at: number) => {
  const date = new Date(at);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return t.agentToday;
  if (date.toDateString() === new Date(now.getTime() - 86_400_000).toDateString()) return t.agentYesterday;
  return date.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
};

/** The engine's record, one line per piece of work: when it ended, how, where, and how many steps it took. */
function runsOf(events: AuditEvent[]): Run[] {
  const runs = new Map<string, Run>();
  for (const event of events) {
    if (!event.runId) continue;
    const run = runs.get(event.runId) ?? { id: event.runId, at: event.occurredAt, status: '', sessionKey: event.sessionKey ?? '', steps: 0 };
    run.at = Math.max(run.at, event.occurredAt);
    if (event.kind === 'agent_run' && event.action?.endsWith('.finished')) run.status = event.status ?? '';
    else if (event.kind !== 'agent_run') run.steps += 1;
    runs.set(event.runId, run);
  }
  return [...runs.values()].sort((a, b) => b.at - a.at);
}

/** What a piece of work was about: what was asked, in a few words, and how the agent answered. */
interface Told {
  ask: string;
  answer: string;
}

function plain(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => (part && typeof part === 'object' && (part as { type?: string }).type === 'text' ? String((part as { text?: string }).text ?? '') : '')).join(' ');
}

/** The words the person used, without what channels and Faro add around them. */
function asked(text: string): string {
  return text
    .replace(/\[Spoken through[^\]]*\]/g, '')
    .replace(/\[Attached files[\s\S]*$/, '')
    .replace(/^\s*\[Audio transcript[^\]]*\]:\s*/, '')
    .replace(/^["“]|["”]$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Reads a conversation and tells, for each piece of work in it, what was asked and what came of it. */
function toldBy(messages: Array<Record<string, unknown>>): Record<string, Told> {
  const told: Record<string, Told> = {};
  let ask = '';
  for (const message of messages) {
    const text = plain(message.content);
    if (message.role === 'user') {
      const cleaned = asked(text);
      if (cleaned) ask = cleaned;
      continue;
    }
    const runId = (message.__openclaw as { runId?: string } | undefined)?.runId;
    if (message.role !== 'assistant' || !runId) continue;
    const answer = text.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
    told[runId] = { ask: told[runId]?.ask || ask, answer: answer || told[runId]?.answer || '' };
  }
  return told;
}

/** A scheduled task's description as a person would put it: without the engine's own tags and settings. */
function readable(description: string): string {
  return description
    .replace(/^\[[^\]]*\]\s*/, '')
    .replace(/\s*\((?:[a-zA-Z]+=[^,)]+,?\s*)+\)/g, '')
    .trim();
}

interface Editing {
  path: string;
  title: string;
  content: string;
  hash: string;
  draft: string | null;
}

const IDENTITY = [
  { path: 'SOUL.md', title: 'SOUL' },
  { path: 'MEMORY.md', title: 'MEMORY' },
  { path: 'IDENTITY.md', title: 'IDENTITY' },
  { path: 'USER.md', title: 'USER' },
];

/**
 * The agent itself: what it does on its own and when, what it has done,
 * what it was allowed, and the files that say who it is.
 */
export function AgentSheet({ agent, avatar, online, onAsk, start = 'activity', onProfile }: { agent: string; avatar: string; online: boolean; onAsk: (prompt: string) => void; start?: Tab; onProfile?: () => void }) {
  const source = useContext(FileSourceContext);
  const panel = useId();
  const [tab, setTab] = useState<Tab>(start);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const jobNotes = useTranslated((jobs ?? []).map((job) => (job.description ? readable(job.description) : '')));
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [approvals, setApprovals] = useState<Array<Record<string, unknown>> | null>(null);
  const [busy, setBusy] = useState('');
  const [told, setTold] = useState<Record<string, Told>>({});
  const [editing, setEditing] = useState<Editing | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const closeEditor = () => {
    if (!editing || busy === editing.path) return;
    if (editing.draft === null || editing.draft === editing.content || confirm(t.viewerDiscard)) setEditing(null);
  };
  useFocusTrap(editor, !!editing);
  useBack(!!editing, closeEditor);
  useLayer(!!editing, closeEditor);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!source) return;
    const fail = (e: unknown) => setError(errorText(e));
    if (tab === 'activity') {
      source.request<{ jobs?: Job[] }>('cron.list', {}).then((r) => setJobs(r.jobs ?? []), fail);
      source.request<{ events?: AuditEvent[] }>('audit.list', {}).then((r) => setRuns(runsOf(r.events ?? [])), fail);
      source
        .request<{ sessions?: Array<Record<string, unknown>> }>('sessions.list', { limit: 200 })
        .then((r) => setTitles(Object.fromEntries((r.sessions ?? []).map((s) => [String(s.key), conversationTitle(s)]))))
        .catch(() => undefined);
      source
        .request<{ messages?: Array<Record<string, unknown>> }>('chat.history', { sessionKey: 'main', limit: 300 })
        .then((r) => setTold(toldBy(r.messages ?? [])))
        .catch(() => undefined);
    }
    if (tab === 'approvals') source.request<{ items?: Array<Record<string, unknown>> }>('approval.history', {}).then((r) => setApprovals(r.items ?? []), fail);
  }, [source, tab]);

  const runNow = (job: Job) => {
    if (!source) return;
    setBusy(job.id);
    source
      .request('cron.run', { id: job.id })
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(''));
  };
  // The agent's own files, straight from its workspace (agents.files): they exist before any
  // conversation does, and a file the agent has not written yet can be created from here.
  const agentIdNow = () => /^agent:([^:]+):/.exec(source?.sessionKey() ?? '')?.[1] ?? 'main';
  const openFile = (path: string, title: string) => {
    if (!source) return;
    setError('');
    source
      .request<{ file?: { content?: string; hash?: string; missing?: boolean } }>('agents.files.get', { agentId: agentIdNow(), name: path })
      .then((r) => setEditing({ path, title, content: r.file?.missing ? '' : r.file?.content ?? '', hash: r.file?.missing ? '' : r.file?.hash ?? '', draft: null }))
      .catch((e: unknown) => setError(errorText(e)));
  };
  const saveFile = () => {
    if (!source || !editing || editing.draft === null) return;
    const { path, title, draft, hash } = editing;
    setBusy(path);
    // The engine only takes the change if the file is still as it was read: the agent writes these too.
    source
      .request('agents.files.set', { agentId: agentIdNow(), name: path, content: draft, ...(hash ? { expectedHash: hash } : { expectedMissing: true }) })
      .then(() => openFile(path, title))
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => setBusy(''));
  };

  const days: Array<{ label: string; runs: Run[] }> = [];
  for (const run of runs ?? []) {
    const label = day(run.at);
    const last = days[days.length - 1];
    if (last && last.label === label) last.runs.push(run);
    else days.push({ label, runs: [run] });
  }

  return (
    <section className="pane">
      <header className="pane-head agent">
        <button type="button" className="chat-avatar" aria-label={fill(t.profileTitle, { agent })} onClick={onProfile} disabled={!onProfile}>
          <Orb avatar={avatar} className={`big ${online ? 'online' : 'offline'}`} />
        </button>
        <h2>{agent}</h2>
        <p className="muted small">{online ? t.agentOnline : t.chatOffline}</p>
        <PaneTabs panel={panel} kind="agent" label={agent} active={tab} onSelect={(id) => { setTab(id); setError(''); }}
          tabs={(['activity', 'mail', 'approvals', 'identity', 'dreams'] as Tab[]).map((id) => ({ id, text: t.agentTabs[id] }))} />
      </header>
      <div className="pane-body" role="tabpanel" id={panel} tabIndex={0} aria-labelledby={`${panel}-${tab}`}>
        {error && <p className="conv-error">{error}</p>}
        {tab === 'activity' && (
          <>
            <h3>{fill(t.agentScheduled, { count: jobs?.length ?? 0 })}</h3>
            {jobs === null && <p className="muted">{t.loading}</p>}
            <ul className="agent-list">
              {jobs?.map((job, index) => (
                <li key={job.id} className={job.enabled === false ? 'off' : ''}>
                  <div>
                    <strong>{job.name ?? job.id}</strong>
                    {job.description && readable(job.description) && <p className="muted small">{jobNotes[index] || readable(job.description)}</p>}
                    <p className="muted small">
                      {[job.enabled === false ? t.agentPaused : job.state?.nextRunAtMs ? fill(t.agentNext, { when: `${day(job.state.nextRunAtMs)} ${clock(job.state.nextRunAtMs)}` }) : '', job.state?.lastRunAtMs ? fill(t.agentLast, { when: `${day(job.state.lastRunAtMs)} ${clock(job.state.lastRunAtMs)}`, status: job.state.lastStatus ?? '' }) : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <button type="button" className="agent-run" onClick={() => runNow(job)} disabled={busy === job.id}>
                    {t.agentRunNow}
                  </button>
                </li>
              ))}
            </ul>
            {days.map((group) => (
              <div key={group.label}>
                <h3>{group.label}</h3>
                <ul className="agent-list">
                  {group.runs.map((run) => (
                    <li key={run.id}>
                      <div>
                        <strong>{told[run.id]?.ask ? short(told[run.id]!.ask, 70) : (titles[run.sessionKey] ?? t.agentWork)}</strong>
                        {told[run.id]?.answer && <p className="muted small">{short(told[run.id]!.answer, 110)}</p>}
                        <p className="muted small">{[clock(run.at), told[run.id]?.ask ? titles[run.sessionKey] : '', run.steps ? fill(t.agentSteps, { count: run.steps }) : '', run.status && run.status !== 'succeeded' ? run.status : ''].filter(Boolean).join(' · ')}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        )}
        {tab === 'mail' && <Mail agent={agent} onAsk={onAsk} />}
        {tab === 'dreams' && <Dreams agent={agent} />}
        {tab === 'approvals' && (
          <>
            <h3>{t.agentApprovals}</h3>
            {approvals === null && <p className="muted">{t.loading}</p>}
            {approvals?.length === 0 && <p className="muted">{t.agentNoApprovals}</p>}
            <ul className="agent-list">
              {approvals?.map((item, index) => {
                const text = (key: string) => (typeof item[key] === 'string' ? (item[key] as string) : '');
                const at = typeof item.resolvedAtMs === 'number' ? item.resolvedAtMs : typeof item.createdAtMs === 'number' ? item.createdAtMs : 0;
                return (
                  <li key={text('id') || index}>
                    <div>
                      <strong>{text('title') || text('summary') || text('kind') || text('id')}</strong>
                      {(text('description') || text('command')) && <p className="muted small">{text('description') || text('command')}</p>}
                      <p className="muted small">{[text('decision') || text('status'), at ? `${day(at)} ${clock(at)}` : ''].filter(Boolean).join(' · ')}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {tab === 'identity' && (
          <>
            <p className="muted small">{fill(t.agentIdentityIntro, { agent })}</p>
            <div className="agent-cards">
              {IDENTITY.map((file) => (
                <button key={file.path} type="button" className={`agent-card ${file.title.toLowerCase()}`} onClick={() => openFile(file.path, file.title)}>
                  <strong>{file.title}</strong>
                  <span>{t.agentIdentityNote[file.title as keyof typeof t.agentIdentityNote]}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {editing && (
        <div ref={editor} className="viewer" role="dialog" aria-modal="true" aria-label={editing.title}>
          <header className="viewer-head">
            <strong>{editing.title}</strong>
            {editing.draft === null ? (
              <button type="button" className="viewer-action" onClick={() => setEditing({ ...editing, draft: editing.content })}>
                {t.agentEdit}
              </button>
            ) : (
              <button type="button" className="viewer-action" onClick={saveFile} disabled={busy === editing.path || editing.draft === editing.content}>
                {t.save}
              </button>
            )}
            <button type="button" className="viewer-action close" onClick={closeEditor} disabled={busy === editing.path} aria-label={t.viewerClose}>
              ×
            </button>
          </header>
          <div className="viewer-body">
            {error && <p className="conv-error">{error}</p>}
            {editing.draft === null ? (
              <div className="viewer-text">
                <Markdown text={editing.content} />
              </div>
            ) : (
              <>
                <p className="muted small">{fill(t.agentEditNote, { agent })}</p>
                <textarea className="agent-editor" value={editing.draft} onChange={(e) => setEditing({ ...editing, draft: e.target.value })} spellCheck={false} aria-label={editing.title} />
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
