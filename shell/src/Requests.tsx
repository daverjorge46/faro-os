import { useState } from 'react';
import { fill, t } from './i18n.ts';

type Request = <T>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;

/** Something the agent is waiting on a person for. Until it is answered, the agent's work stands still. */
export interface Ask {
  id: string;
  sessionKey?: string;
  questions: Array<{
    questionId: string;
    header?: string;
    question?: string;
    isSecret?: boolean;
    options?: Array<{ label?: string; description?: string } | string>;
    secretStore?: { name?: string; kind?: string; reason?: string; allowedHosts?: string[] };
  }>;
}

export interface Approval {
  id: string;
  request?: { command?: string; cwd?: string; host?: string; ask?: string };
}

/**
 * The agent's question, answered here. A secret is typed straight into a
 * password box and sent to the engine's own store: it is not shown, not kept
 * in the conversation, and never passes through the agent's words.
 */
function AskCard({ ask, request, onDone }: { ask: Ask; request: Request; onDone: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const resolve = (params: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    request('question.resolve', { id: ask.id, ...params })
      .then(() => {
        setValues({});
        onDone();
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'error'))
      .finally(() => setBusy(false));
  };
  // A secret is stored by the engine for the hosts the agent named; the engine wants that list confirmed with the answer.
  const store = ask.questions[0]?.secretStore;
  const answer = (given: Record<string, string>) =>
    resolve({
      answers: { answers: Object.fromEntries(Object.entries(given).map(([id, value]) => [id, [value]])) },
      ...(store?.kind === 'secret' ? { secretStoreAllowedHosts: store.allowedHosts ?? [] } : {}),
    });
  const complete = ask.questions.every((q) => (values[q.questionId] ?? '').trim());
  // Not a form of its own: it sits inside the composer's, and a form within a form makes the browser
  // reload the page when its button is pressed.
  const submit = () => {
    if (complete && !busy) answer(values);
  };

  return (
    <div className="chat-ask">
      {ask.questions.map((q) => {
        const options = (q.options ?? []).map((o) => (typeof o === 'string' ? o : (o.label ?? ''))).filter(Boolean);
        return (
          <div key={q.questionId} className="chat-ask-item">
            <strong>{q.isSecret ? fill(t.askSecretTitle, { name: q.secretStore?.name ?? q.header ?? '' }) : (q.header ?? t.askTitle)}</strong>
            <span>{q.secretStore?.reason ?? q.question}</span>
            {q.isSecret && <span className="muted small">{q.secretStore?.allowedHosts?.length ? fill(t.askSecretHosts, { hosts: q.secretStore.allowedHosts.join(', ') }) : t.askSecretNote}</span>}
            {options.length > 0 && !q.isSecret ? (
              <div className="chat-ask-options">
                {options.map((option) => (
                  <button key={option} type="button" disabled={busy} className={values[q.questionId] === option ? 'chosen' : ''} onClick={() => (ask.questions.length === 1 ? answer({ [q.questionId]: option }) : setValues({ ...values, [q.questionId]: option }))}>
                    {option}
                  </button>
                ))}
              </div>
            ) : (
              <input
                type={q.isSecret ? 'password' : 'text'}
                autoComplete={q.isSecret ? 'new-password' : 'off'}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={values[q.questionId] ?? ''}
                onChange={(e) => setValues({ ...values, [q.questionId]: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  submit();
                }}
                aria-label={q.question ?? q.header ?? t.askTitle}
              />
            )}
          </div>
        );
      })}
      <span className="muted small">{t.askHold}</span>
      {error && <span className="chat-ask-error">{fill(t.askFailed, { reason: error })}</span>}
      <div className="chat-ask-buttons">
        <button type="button" disabled={busy} onClick={() => resolve({ cancel: true })}>
          {t.askCancel}
        </button>
        <button type="button" className="primary" disabled={busy || !complete} onClick={submit}>
          {t.askSend}
        </button>
      </div>
    </div>
  );
}

function ApprovalCard({ approval, request, onDone }: { approval: Approval; request: Request; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const decide = (decision: string) => {
    setBusy(true);
    request('exec.approval.resolve', { id: approval.id, decision })
      .then(onDone)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'error'))
      .finally(() => setBusy(false));
  };
  return (
    <div className="chat-ask">
      <div className="chat-ask-item">
        <strong>{t.approvalTitle}</strong>
        <code>{approval.request?.command ?? approval.request?.ask ?? approval.id}</code>
      </div>
      {error && <span className="chat-ask-error">{error}</span>}
      <div className="chat-ask-buttons">
        <button type="button" disabled={busy} onClick={() => decide('deny')}>
          {t.approvalDeny}
        </button>
        <button type="button" disabled={busy} onClick={() => decide('allow-always')}>
          {t.approvalAlways}
        </button>
        <button type="button" className="primary" disabled={busy} onClick={() => decide('allow-once')}>
          {t.approvalOnce}
        </button>
      </div>
    </div>
  );
}

export function Requests({ asks, approvals, request, onDone }: { asks: Ask[]; approvals: Approval[]; request: Request; onDone: () => void }) {
  if (asks.length === 0 && approvals.length === 0) return null;
  return (
    <div className="chat-asks">
      {asks.map((ask) => (
        <AskCard key={ask.id} ask={ask} request={request} onDone={onDone} />
      ))}
      {approvals.map((approval) => (
        <ApprovalCard key={approval.id} approval={approval} request={request} onDone={onDone} />
      ))}
    </div>
  );
}
