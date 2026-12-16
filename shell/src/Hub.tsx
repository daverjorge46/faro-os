import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ask, clearHistory } from './api.ts';
import type { HubState, Target, TaskRecord } from './api.ts';
import { fill, formatDate, t } from './i18n.ts';
import { VoiceMode } from './Voice.tsx';

type Report = (cause: unknown) => void;

function targetName(target: Target, agentName: string): string {
  return fill(t.targets[target], { agent: agentName });
}

function Task({ task, agentName }: { task: TaskRecord; agentName: string }) {
  return (
    <li className="task">
      <p className="task-prompt">{task.prompt}</p>
      <p className="muted small">
        <span className="badge route">{targetName(task.target, agentName)}</span> {t.reasons[task.reason]}
        {task.model ? ` · ${task.model}` : ''} · {formatDate(task.createdAt)}
        {task.brain ? ` · ${t.brainUsed}` : ''}
      </p>
      {task.answer !== null && <div className="task-answer">{task.answer}</div>}
      {task.error !== null && <p className="warning small">{task.error}</p>}
      {task.usage && <p className="muted small">{fill(t.askTokens, { input: task.usage.inputTokens, output: task.usage.outputTokens })}</p>}
    </li>
  );
}

/** The single box: write a task once, Faro sends it to the AI that fits. */
export function AskSection({ hub, agentName, onChange, onError }: { hub: HubState; agentName: string; onChange: (next: HubState) => void; onError: Report }) {
  const [prompt, setPrompt] = useState('');
  const [target, setTarget] = useState<Target | 'auto'>('auto');
  const [busy, setBusy] = useState(false);
  // Voice turns arrive one after another; each must add to the latest list, not the one it started with.
  const hubRef = useRef(hub);
  hubRef.current = hub;
  const ready = hub.providers.filter((p) => p.configured && p.model);

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (!prompt.trim() || busy) return;
    setBusy(true);
    onError('');
    ask(prompt, target)
      .then((task) => {
        onChange({ ...hub, history: [task, ...hub.history] });
        setPrompt('');
      })
      .catch(onError)
      .finally(() => setBusy(false));
  };

  return (
    <section>
      <VoiceMode agentName={agentName} onTask={(task) => onChange({ ...hubRef.current, history: [task, ...hubRef.current.history] })} onError={onError} />
      <form className="ask" onSubmit={send}>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t.askPlaceholder} rows={4} maxLength={32000} disabled={busy} aria-label={t.ask} />
        <label>
          <span>{t.askSendTo}</span>
          <select value={target} onChange={(e) => setTarget(e.target.value as Target | 'auto')} disabled={busy}>
            <option value="auto">{t.askAuto}</option>
            <option value="agent">{agentName}</option>
            {ready.map((p) => (
              <option key={p.id} value={p.id}>
                {t.targets[p.id]}
              </option>
            ))}
          </select>
        </label>
        <button className="button primary" type="submit" disabled={busy || !prompt.trim()}>
          {busy ? t.askWorking : t.askSend}
        </button>
      </form>

      {hub.history.length > 0 && (
        <>
          <h4>{t.askHistory}</h4>
          <ul className="tasks">
            {hub.history.map((task) => (
              <Task key={task.id} task={task} agentName={agentName} />
            ))}
          </ul>
          <button className="link danger" onClick={() => confirm(t.askClearConfirm) && clearHistory().then(onChange).catch(onError)}>
            {t.askClear}
          </button>
        </>
      )}
      <a className="link" href="/">
        {fill(t.askOpenAgent, { agent: agentName })}
      </a>
    </section>
  );
}
