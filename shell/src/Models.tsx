import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { fill, localizeEngine, t } from './i18n.ts';

type Request = <T>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;

// ---- what the engine tells us --------------------------------------------

interface ProviderStatus {
  provider: string;
  displayName?: string;
  status?: string;
  profiles?: unknown[];
}

interface Model {
  id: string;
  provider: string;
  name?: string;
  available?: boolean;
}

interface WizardStep {
  id: string;
  type: 'note' | 'select' | 'text' | 'confirm' | 'multiselect' | 'progress' | 'action';
  title?: string;
  message?: string;
  options?: { value: unknown; label: string; hint?: string }[];
  initialValue?: unknown;
  placeholder?: string;
  sensitive?: boolean;
  externalUrl?: string;
  deviceCode?: { code: string; message?: string };
}

interface WizardResult {
  done: boolean;
  step?: WizardStep;
  status?: string;
  error?: string;
}

// ---- the accounts Faro OS puts forward, in the owner's order of preference --

interface ConnectOption {
  key: string;
  label: string;
  hint?: string;
  warning?: string;
  /** Engine RPC that starts the sign-in wizard, and the choice it takes. */
  method: 'models.authLogin' | 'openclaw.setup.auth.start';
  authChoice: string;
  provider: string;
}

const GROUPS: { title: string; options: ConnectOption[] }[] = [
  {
    title: t.groupSubscriptions,
    options: [
      { key: 'chatgpt', label: t.optChatgpt, hint: t.optChatgptHint, method: 'models.authLogin', authChoice: 'openai/openai-device-code', provider: 'openai' },
      { key: 'claude', label: t.optClaude, hint: t.optClaudeHint, warning: t.optClaudeWarning, method: 'openclaw.setup.auth.start', authChoice: 'setup-token', provider: 'anthropic' },
      { key: 'grok', label: t.optGrok, hint: t.optGrokHint, method: 'models.authLogin', authChoice: 'xai/xai-oauth', provider: 'xai' },
    ],
  },
  {
    title: t.groupFree,
    options: [
      { key: 'gemini', label: t.optGemini, hint: t.optGeminiHint, method: 'openclaw.setup.auth.start', authChoice: 'gemini-api-key', provider: 'google' },
      { key: 'groq', label: t.optGroq, hint: t.optGroqHint, method: 'openclaw.setup.auth.start', authChoice: 'groq-api-key', provider: 'groq' },
      { key: 'openrouter', label: t.optOpenrouter, hint: t.optOpenrouterHint, method: 'openclaw.setup.auth.start', authChoice: 'openrouter-api-key', provider: 'openrouter' },
    ],
  },
  {
    title: t.groupKeys,
    options: [
      { key: 'openai-key', label: t.optOpenaiKey, method: 'openclaw.setup.auth.start', authChoice: 'openai-api-key', provider: 'openai' },
      { key: 'anthropic-key', label: t.optAnthropicKey, method: 'openclaw.setup.auth.start', authChoice: 'apiKey', provider: 'anthropic' },
      { key: 'meta-key', label: t.optMetaKey, hint: t.optMetaHint, method: 'openclaw.setup.auth.start', authChoice: 'meta-api-key', provider: 'meta' },
      { key: 'xai-key', label: t.optXaiKey, method: 'openclaw.setup.auth.start', authChoice: 'xai-api-key', provider: 'xai' },
    ],
  },
];

/** Subscriptions already paid for come first, then free tiers, then everything else. */
const PROVIDER_RANK = ['openai', 'anthropic', 'claude-cli', 'xai', 'google', 'groq', 'openrouter', 'meta'];
const rank = (provider: string) => {
  const index = PROVIDER_RANK.indexOf(provider);
  return index === -1 ? PROVIDER_RANK.length : index;
};
const refOf = (model: Model) => `${model.provider}/${model.id}`;

/** A provider counts as connected when the engine holds a credential for it. */
function isConnected(status: ProviderStatus): boolean {
  return (status.profiles?.length ?? 0) > 0 || status.status === 'static' || status.status === 'ok';
}

// ---- sign-in wizard --------------------------------------------------------

function Wizard({ option, request, onClose }: { option: ConnectOption; request: Request; onClose: (connected: boolean) => void }) {
  const [step, setStep] = useState<WizardStep | null>(null);
  /** Sign-in details stay on screen while later "waiting" steps replace the current one. */
  const [pinned, setPinned] = useState<WizardStep | null>(null);
  /** The last thing the engine reported doing, kept visible so a failure is not replaced by the next prompt. */
  const [lastProgress, setLastProgress] = useState('');
  const [outcome, setOutcome] = useState<{ ok: boolean; message: string } | null>(null);
  const [value, setValue] = useState('');
  const [picked, setPicked] = useState<unknown[]>([]);
  const session = useRef(crypto.randomUUID());
  const closed = useRef(false);

  const advance = useCallback(
    async (answer?: { stepId: string; value?: unknown }) => {
      setStep(null);
      try {
        for (;;) {
          const result = await request<WizardResult>('wizard.next', { sessionId: session.current, ...(answer ? { answer } : {}) }, 0);
          answer = undefined;
          if (closed.current) return;
          if (result.done) {
            const ok = !result.error && result.status !== 'error' && result.status !== 'cancelled';
            return setOutcome({ ok, message: ok ? t.wizardDone : (result.error ?? result.status ?? 'Error') });
          }
          const next = result.step;
          if (!next) continue;
          if (next.externalUrl || next.deviceCode) setPinned(next);
          if (next.type !== 'progress') {
            setValue(typeof next.initialValue === 'string' ? next.initialValue : '');
            setPicked(Array.isArray(next.initialValue) ? next.initialValue : []);
            return setStep(next);
          }
          if (next.message) setLastProgress(next.message);
          setStep(next); // show the progress line, then keep pulling
        }
      } catch (error) {
        if (!closed.current) setOutcome({ ok: false, message: error instanceof Error ? error.message : String(error) });
      }
    },
    [request],
  );

  useEffect(() => {
    closed.current = false;
    // A fresh id per run: the engine refuses to reuse the id of a cancelled wizard.
    const sessionId = (session.current = crypto.randomUUID());
    request(option.method, { sessionId, authChoice: option.authChoice })
      .then(() => advance())
      .catch((error: Error) => setOutcome({ ok: false, message: error.message }));
    return () => {
      closed.current = true;
      void request('wizard.cancel', { sessionId }).catch(() => undefined);
    };
  }, [advance, option, request]);

  const answer = (answerValue?: unknown) => step && void advance({ stepId: step.id, value: answerValue });
  const submitText = (event: FormEvent) => {
    event.preventDefault();
    if (value.trim()) answer(value.trim());
  };
  const waiting = !outcome && (!step || step.type === 'progress');

  return (
    <div className="scrim approval-scrim">
      <section className="card approval wizard" role="dialog" aria-modal="true" aria-label={option.label}>
        <h2>{option.label}</h2>
        {option.warning && !outcome && <p className="warning small">{option.warning}</p>}

        {pinned && !outcome && (
          <div className="signin">
            {pinned.deviceCode && (
              <>
                <p className="muted small">{localizeEngine(pinned.deviceCode.message) ?? t.wizardCode}</p>
                <code className="device-code">{pinned.deviceCode.code}</code>
              </>
            )}
            {pinned.externalUrl && (
              <a className="button primary" href={pinned.externalUrl} target="_blank" rel="noreferrer noopener">
                {t.wizardOpen}
              </a>
            )}
          </div>
        )}

        {outcome ? (
          <p className={outcome.ok ? 'wizard-ok' : 'form-error'} role="status">
            {localizeEngine(outcome.message)}
          </p>
        ) : waiting ? (
          <p className="muted" role="status">
            {localizeEngine(step?.message) ?? t.wizardWorking}
          </p>
        ) : step ? (
          <>
            {lastProgress && <p className="muted small">{localizeEngine(lastProgress)}</p>}
            {step.title && <h4>{localizeEngine(step.title)}</h4>}
            {step.message && <p className="wizard-message">{localizeEngine(step.message)}</p>}
            {step.type === 'text' && (
              <form className="wizard-form" onSubmit={submitText}>
                <input
                  type={step.sensitive ? 'password' : 'text'}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder={localizeEngine(step.placeholder)}
                  autoComplete="off"
                  autoFocus
                />
                <button className="button primary" type="submit" disabled={!value.trim()}>
                  {t.wizardSubmit}
                </button>
              </form>
            )}
            {step.type === 'confirm' && (
              <div className="approval-actions">
                <button className="button primary" onClick={() => answer(true)}>
                  {t.yes}
                </button>
                <button className="button" onClick={() => answer(false)}>
                  {t.no}
                </button>
              </div>
            )}
            {step.type === 'select' && (
              <div className="segmented">
                {step.options?.map((choice) => (
                  <button key={JSON.stringify(choice.value)} onClick={() => answer(choice.value)}>
                    {choice.label}
                    {choice.hint && <span className="muted small"> · {choice.hint}</span>}
                  </button>
                ))}
              </div>
            )}
            {step.type === 'multiselect' && (
              <>
                <div className="segmented">
                  {step.options?.map((choice) => {
                    const on = picked.some((v) => JSON.stringify(v) === JSON.stringify(choice.value));
                    return (
                      <button
                        key={JSON.stringify(choice.value)}
                        role="checkbox"
                        aria-checked={on}
                        onClick={() => setPicked(on ? picked.filter((v) => JSON.stringify(v) !== JSON.stringify(choice.value)) : [...picked, choice.value])}
                      >
                        {choice.label}
                      </button>
                    );
                  })}
                </div>
                <button className="button primary" onClick={() => answer(picked)}>
                  {t.wizardContinue}
                </button>
              </>
            )}
            {(step.type === 'note' || step.type === 'action') && (
              <button className="button primary" onClick={() => answer(true)}>
                {t.wizardContinue}
              </button>
            )}
          </>
        ) : null}

        <button className="link" onClick={() => onClose(outcome?.ok === true)}>
          {outcome ? t.close : t.cancel}
        </button>
      </section>
    </div>
  );
}

// ---- the screen -------------------------------------------------------------

export function Models({ agentName, request, onClose }: { agentName: string; request: Request; onClose: () => void }) {
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [savedOrder, setSavedOrder] = useState<string[]>([]);
  const [wizard, setWizard] = useState<ConnectOption | null>(null);
  const [error, setError] = useState('');

  const report = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause));

  const load = useCallback(async () => {
    try {
      const [auth, list, config] = await Promise.all([
        request<{ providers?: ProviderStatus[] }>('models.authStatus'),
        request<{ models?: Model[] }>('models.list'),
        request<{ parsed?: { agents?: { defaults?: { model?: { primary?: string; fallbacks?: string[] } | string } } } }>('config.get'),
      ]);
      const available = (list.models ?? []).filter((m) => m.available !== false);
      const configured = config.parsed?.agents?.defaults?.model;
      const chain = typeof configured === 'string' ? [configured] : [configured?.primary, ...(configured?.fallbacks ?? [])];
      const known = new Set(available.map(refOf));
      const current = [...new Set(chain.filter((ref): ref is string => !!ref && known.has(ref)))];
      setProviders((auth.providers ?? []).filter(isConnected));
      setModels(available);
      setOrder(current);
      setSavedOrder(current);
      setError('');
    } catch (cause) {
      report(cause);
    }
  }, [request]);

  useEffect(() => void load(), [load]);

  const disconnect = (provider: string) => {
    request('models.authLogout', { provider }).then(load).catch(report);
  };

  const move = (index: number, delta: number) => {
    const next = order.slice();
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    setOrder(next);
  };
  const recommend = () =>
    setOrder(
      models
        .slice()
        .sort((a, b) => rank(a.provider) - rank(b.provider))
        .map(refOf),
    );

  const save = async () => {
    try {
      const { hash } = await request<{ hash?: string }>('config.get');
      const [primary, ...fallbacks] = order;
      await request('config.patch', {
        raw: JSON.stringify({ agents: { defaults: { model: { primary, fallbacks } } } }),
        baseHash: hash,
        // The engine refuses to shrink an array by merge; name the exact path to replace it.
        replacePaths: ['agents.defaults.model.fallbacks'],
        response: 'summary',
      });
      await load();
    } catch (cause) {
      report(cause);
    }
  };

  const unused = models.filter((m) => !order.includes(refOf(m)));
  const label = (ref: string) => models.find((m) => refOf(m) === ref)?.name ?? ref;
  const dirty = JSON.stringify(order) !== JSON.stringify(savedOrder);
  const connectedProviders = new Set(providers.map((p) => p.provider));

  return (
    <div className="scrim" onClick={onClose}>
      <aside className="panel wide" role="dialog" aria-modal="true" aria-label={t.models} onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2>{t.models}</h2>
          <button className="icon-button" onClick={onClose} aria-label={t.close} title={t.close}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <p className="muted small">{fill(t.modelsIntro, { agent: agentName })}</p>

        <section>
          <h3>{t.connected}</h3>
          {providers.length === 0 ? (
            <p className="warning small">{fill(t.notConnected, { agent: agentName })}</p>
          ) : (
            <ul className="commands">
              {providers.map((provider) => (
                <li key={provider.provider}>
                  <strong>{provider.displayName ?? provider.provider}</strong>
                  <button className="link danger" onClick={() => disconnect(provider.provider)}>
                    {t.disconnect}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {GROUPS.map((group) => (
          <section key={group.title}>
            <h3>{group.title}</h3>
            <ul className="commands">
              {group.options.map((option) => (
                <li key={option.key}>
                  <div>
                    <strong>{option.label}</strong>
                    {connectedProviders.has(option.provider) && <span className="badge">{t.connected}</span>}
                    {option.hint && <p className="muted small">{option.hint}</p>}
                  </div>
                  <button className="link" onClick={() => setWizard(option)}>
                    {t.connect}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}

        <section>
          <h3>{t.priority}</h3>
          {models.length === 0 ? (
            <p className="muted small">{t.noModels}</p>
          ) : (
            <>
              <p className="muted small">{t.priorityIntro}</p>
              <ol className="commands priority">
                {order.map((ref, index) => (
                  <li key={ref}>
                    <div>
                      <strong>{label(ref)}</strong>
                      {index === 0 && <span className="badge">{t.primary}</span>}
                      <p className="muted small">{ref}</p>
                    </div>
                    <div className="row-actions">
                      <button className="icon-button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={t.moveUp} title={t.moveUp}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
                      </button>
                      <button className="icon-button" disabled={index === order.length - 1} onClick={() => move(index, 1)} aria-label={t.moveDown} title={t.moveDown}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                      </button>
                      <button className="icon-button" disabled={order.length === 1} onClick={() => setOrder(order.filter((r) => r !== ref))} aria-label={t.remove} title={t.remove}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
              {unused.length > 0 && (
                <>
                  <h4>{t.unused}</h4>
                  <ul className="commands">
                    {unused.map((model) => (
                      <li key={refOf(model)}>
                        <div>
                          <strong>{model.name ?? model.id}</strong>
                          <p className="muted small">{refOf(model)}</p>
                        </div>
                        <button className="link" onClick={() => setOrder([...order, refOf(model)])}>
                          {t.use}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <div className="approval-actions">
                <button className="button" onClick={recommend}>
                  {t.recommended}
                </button>
                <button className="button primary" disabled={!dirty || order.length === 0} onClick={() => void save()}>
                  {t.save}
                </button>
              </div>
            </>
          )}
        </section>

        <p className="form-error" role="alert">
          {error}
        </p>
      </aside>
      {wizard && (
        <div onClick={(e) => e.stopPropagation()}>
          <Wizard
            option={wizard}
            request={request}
            onClose={() => {
              setWizard(null);
              void load();
            }}
          />
        </div>
      )}
    </div>
  );
}
