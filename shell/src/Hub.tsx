import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ask, chooseModel, clearHistory, listAgentSecrets, listModels, removeAgentSecret, removeKey, saveAgentSecret, saveKey } from './api.ts';
import type { AgentSecret } from './api.ts';
import type { ApiTarget, HubState, ProviderState, Target, TaskRecord } from './api.ts';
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

function KeyForm({ name, onSaved, onError }: { name: string; onSaved: (next: HubState) => void; onError: Report }) {
  const [secret, setSecret] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onError('');
    saveKey(name, secret.trim())
      .then((next) => {
        setSecret('');
        onSaved(next);
      })
      .catch(onError);
  };
  return (
    <form className="key-form" onSubmit={submit}>
      {/* A password field: the key is not shown while typed and is not offered back by autofill. */}
      <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={t.vaultPaste} aria-label={t.vaultKey} autoComplete="off" spellCheck={false} required />
      <button className="button" type="submit" disabled={secret.trim().length < 8}>
        {t.save}
      </button>
    </form>
  );
}

/** Where each key is made, so nobody has to go looking for it. */
const KEY_PAGES: Record<ApiTarget, string> = {
  xai: 'https://console.x.ai/team/default/api-keys',
  gemini: 'https://aistudio.google.com/apikey',
};
const OTHER_KEY_PAGES: Array<{ name: string; url: string }> = [
  { name: 'OpenAI', url: 'https://platform.openai.com/api-keys' },
  { name: 'Anthropic (Claude)', url: 'https://console.anthropic.com/settings/keys' },
  { name: 'OpenRouter', url: 'https://openrouter.ai/settings/keys' },
  { name: 'ElevenLabs', url: 'https://elevenlabs.io/app/settings/api-keys' },
  { name: 'Brave Search', url: 'https://api-dashboard.search.brave.com/app/keys' },
];

function Provider({ provider, onChange, onError }: { provider: ProviderState; onChange: (next: HubState) => void; onError: Report }) {
  const [replacing, setReplacing] = useState(false);
  const [models, setModels] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const id: ApiTarget = provider.id;

  const load = () => {
    setLoading(true);
    onError('');
    listModels(id)
      .then(setModels)
      .catch(onError)
      .finally(() => setLoading(false));
  };
  const remove = () => {
    if (!confirm(fill(t.vaultRemoveConfirm, { name: t.providerNames[id] }))) return;
    removeKey(id).then(onChange).catch(onError);
  };

  return (
    <li className="provider">
      <div className="provider-head">
        <strong>{t.providerNames[id]}</strong>
        <span className="muted small">{provider.configured ? fill(t.vaultSaved, { hint: provider.hint ?? '' }) : t.vaultNone}</span>
        <a className="small" href={KEY_PAGES[id]} target="_blank" rel="noopener noreferrer">
          {t.vaultGetKey} ↗
        </a>
      </div>
      {id === 'gemini' && <p className="muted small">{t.vaultGeminiNote}</p>}
      {!provider.configured || replacing ? (
        <KeyForm
          name={id}
          onError={onError}
          onSaved={(next) => {
            setReplacing(false);
            setModels(null);
            onChange(next);
          }}
        />
      ) : (
        <>
          {models ? (
            <label>
              <span>{t.vaultModel}</span>
              <select value={provider.model ?? ''} onChange={(e) => e.target.value && chooseModel(id, e.target.value).then(onChange).catch(onError)}>
                <option value="">{t.vaultPickModel}</option>
                {/* Keep the stored choice visible even if the provider no longer lists it. */}
                {provider.model && !models.includes(provider.model) && <option value={provider.model}>{provider.model}</option>}
                {models.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="small">
              {provider.model ? (
                <>
                  <span className="muted">{t.vaultModel}: </span>
                  <code>{provider.model}</code>
                </>
              ) : (
                <span className="notice-amber">{t.vaultNeedsModel}</span>
              )}
            </p>
          )}
          <div className="provider-actions">
            {!models && (
              <button className="link" onClick={load} disabled={loading}>
                {loading ? t.loading : t.vaultLoadModels}
              </button>
            )}
            <button className="link" onClick={() => setReplacing(true)}>
              {t.vaultReplace}
            </button>
            <button className="link danger" onClick={remove}>
              {t.remove}
            </button>
          </div>
        </>
      )}
    </li>
  );
}

/** Every API key in one place. Keys go in; only their last four characters come back. */
/** Secrets the agent has to read for itself: kept as files only its account can read. */
function AgentSecrets({ agentName, onError }: { agentName: string; onError: Report }) {
  const [secrets, setSecrets] = useState<AgentSecret[] | null>(null);
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  useEffect(() => {
    listAgentSecrets().then(setSecrets).catch(onError);
  }, [onError]);
  const validName = /^[A-Z][A-Z0-9_]{1,63}$/.test(name);
  const add = (event: FormEvent) => {
    event.preventDefault();
    saveAgentSecret(name, secret.trim())
      .then((next) => {
        setSecrets(next);
        setName('');
        setSecret('');
      })
      .catch(onError);
  };
  return (
    <>
      <h4>{fill(t.agentSecrets, { agent: agentName })}</h4>
      <p className="muted small">{fill(t.agentSecretsIntro, { agent: agentName })}</p>
      {secrets && secrets.length > 0 && (
        <ul className="devices">
          {secrets.map((entry) => (
            <li key={entry.name}>
              <div>
                <strong>{entry.name}</strong>
                <p className="muted small">{entry.path}</p>
              </div>
              <button className="link danger" onClick={() => confirm(fill(t.vaultRemoveConfirm, { name: entry.name })) && removeAgentSecret(entry.name).then(setSecrets).catch(onError)}>
                {t.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="settings" onSubmit={add}>
        <input value={name} onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))} placeholder={t.agentSecretName} aria-label={t.agentSecretName} maxLength={64} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
        <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={t.vaultPaste} aria-label={t.vaultKey} autoComplete="new-password" spellCheck={false} />
        <button className="button" type="submit" disabled={!validName || !secret.trim()}>
          {t.vaultAdd}
        </button>
      </form>
    </>
  );
}

export function VaultSection({ hub, agentName, onChange, onError }: { hub: HubState; agentName: string; onChange: (next: HubState) => void; onError: Report }) {
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const validName = /^[a-z0-9][a-z0-9-]{0,31}$/.test(name);

  const add = (event: FormEvent) => {
    event.preventDefault();
    onError('');
    saveKey(name, secret.trim())
      .then((next) => {
        setName('');
        setSecret('');
        onChange(next);
      })
      .catch(onError);
  };

  return (
    <section>
      <p className="muted small">{fill(t.vaultIntro, { agent: agentName })}</p>
      <ul className="devices">
        {hub.providers.map((provider) => (
          <Provider key={provider.id} provider={provider} onChange={onChange} onError={onError} />
        ))}
      </ul>

      <h4>{t.vaultOther}</h4>
      <p className="muted small">{t.vaultOtherIntro}</p>
      <p className="muted small vault-links">
        {t.vaultGetKeyAt}{' '}
        {OTHER_KEY_PAGES.map((page, i) => (
          <span key={page.url}>
            {i > 0 && ' · '}
            <a href={page.url} target="_blank" rel="noopener noreferrer">
              {page.name} ↗
            </a>
          </span>
        ))}
      </p>
      {hub.others.length > 0 && (
        <ul className="devices">
          {hub.others.map((entry) => (
            <li key={entry.name}>
              <div>
                <strong>{entry.name}</strong>
                <p className="muted small">{fill(t.vaultSaved, { hint: entry.hint })}</p>
              </div>
              <button className="link danger" onClick={() => confirm(fill(t.vaultRemoveConfirm, { name: entry.name })) && removeKey(entry.name).then(onChange).catch(onError)}>
                {t.remove}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="settings" onSubmit={add}>
        <input value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder={t.vaultName} aria-label={t.vaultName} maxLength={32} autoCapitalize="none" autoComplete="off" spellCheck={false} />
        <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={t.vaultPaste} aria-label={t.vaultKey} autoComplete="off" spellCheck={false} />
        <button className="button" type="submit" disabled={!validName || secret.trim().length < 8}>
          {t.vaultAdd}
        </button>
      </form>
      <AgentSecrets agentName={agentName} onError={onError} />
    </section>
  );
}
