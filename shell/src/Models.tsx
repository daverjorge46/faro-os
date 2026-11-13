import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, PointerEvent as ReactPointerEvent } from 'react';
import { fill, localizeEngine, splitEngineOutcome, t } from './i18n.ts';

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
  contextWindow?: number;
  reasoning?: boolean;
  input?: string | string[];
  recommended?: boolean;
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

// ---- providers -------------------------------------------------------------

/** How each provider is shown. Marks are plain initials, not logos. */
const PROVIDERS: Record<string, { name: string; mark: string; hue: number }> = {
  openai: { name: 'OpenAI', mark: 'AI', hue: 160 },
  anthropic: { name: 'Anthropic', mark: 'A', hue: 22 },
  'claude-cli': { name: 'Claude', mark: 'C', hue: 22 },
  google: { name: 'Google', mark: 'G', hue: 215 },
  groq: { name: 'Groq', mark: 'Gq', hue: 12 },
  openrouter: { name: 'OpenRouter', mark: 'OR', hue: 250 },
  meta: { name: 'Meta', mark: 'M', hue: 205 },
};
const providerLook = (id: string) => PROVIDERS[id] ?? { name: id, mark: id.slice(0, 2).toUpperCase(), hue: 280 };

function Mark({ provider }: { provider: string }) {
  const look = providerLook(provider);
  return (
    <span className="mark" style={{ ['--hue' as string]: look.hue }} aria-hidden="true">
      {look.mark}
    </span>
  );
}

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
    ],
  },
];

/** Subscriptions already paid for come first, then free tiers, then everything else. */
const PROVIDER_RANK = ['openai', 'anthropic', 'claude-cli', 'google', 'groq', 'openrouter', 'meta'];
const rank = (provider: string) => {
  const index = PROVIDER_RANK.indexOf(provider);
  return index === -1 ? PROVIDER_RANK.length : index;
};
const refOf = (model: Model) => `${model.provider}/${model.id}`;

/** A provider counts as connected when the engine holds a credential for it. */
function isConnected(status: ProviderStatus): boolean {
  return (status.profiles?.length ?? 0) > 0 || status.status === 'static' || status.status === 'ok';
}

// ---- describing a model ----------------------------------------------------

/**
 * A one-line "what is this good for", inferred from the family name. Model
 * line-ups change faster than any table we could ship, so this is a guide by
 * naming convention (small / mid / flagship / coding), and labelled as such.
 */
function describe(model: Model): string {
  // Whole words only: "gemini" contains "mini" and must not read as a small model.
  const words = new Set(`${model.id} ${model.name ?? ''}`.toLowerCase().split(/[^a-z0-9]+/));
  const has = (...names: string[]) => names.some((name) => words.has(name));
  if (has('code', 'coder', 'codex', 'devstral')) return t.tierCode;
  if (has('haiku', 'mini', 'nano', 'flash', 'lite', 'luna', 'instant', 'small', 'fast', '8b', '20b')) return t.tierFast;
  if (has('opus', 'pro', 'astra', 'max', 'ultra', 'large', 'wonder', '120b', 'fable')) return t.tierMax;
  if (has('sonnet', 'sol', 'spark', 'medium', '70b', 'plus')) return t.tierBalanced;
  return t.tierGeneric;
}

function chips(model: Model): string[] {
  const out: string[] = [];
  if (model.recommended) out.push(t.chipRecommended);
  if (/:free$/.test(model.id)) out.push(t.chipFree);
  else if (model.provider === 'google' || model.provider === 'groq') out.push(t.chipFreeTier);
  else if (model.provider === 'meta') out.push(t.chipPaid);
  if (model.reasoning) out.push(t.chipReasoning);
  const input = Array.isArray(model.input) ? model.input.join(' ') : (model.input ?? '');
  if (/image/.test(input)) out.push(t.chipVision);
  if (model.contextWindow) {
    const k = model.contextWindow / 1000;
    out.push(fill(t.chipContext, { size: k >= 1000 ? `${+(k / 1000).toFixed(1)}M` : `${Math.round(k)}K` }));
  }
  return out;
}

function ModelInfo({ model, reference }: { model: Model | undefined; reference: string }) {
  return (
    <div className="model-info">
      <strong>{model?.name ?? reference}</strong>
      <p className="muted small">{model ? describe(model) : reference}</p>
      {model && (
        <div className="chips">
          {chips(model).map((chip) => (
            <span key={chip} className="tag">
              {chip}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- sign-in wizard --------------------------------------------------------

interface Outcome {
  ok: boolean;
  message: string;
  /** Saved, but the engine's test call reported something the owner should read. */
  warning?: string;
}

function Wizard({ option, request, onClose }: { option: ConnectOption; request: Request; onClose: () => void }) {
  const [step, setStep] = useState<WizardStep | null>(null);
  /** Sign-in details stay on screen while later "waiting" steps replace the current one. */
  const [pinned, setPinned] = useState<WizardStep | null>(null);
  /** The last thing the engine reported doing, kept visible so a failure is not replaced by the next prompt. */
  const [lastProgress, setLastProgress] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [value, setValue] = useState('');
  const [picked, setPicked] = useState<unknown[]>([]);
  const session = useRef('');
  const closed = useRef(false);

  const finish = (result: WizardResult) => {
    const failed = !!result.error || result.status === 'error' || result.status === 'cancelled';
    if (!failed) return setOutcome({ ok: true, message: t.wizardDone });
    const { saved, detail } = splitEngineOutcome(result.error ?? result.status ?? 'Error');
    setOutcome(saved ? { ok: true, message: t.savedWithWarning, warning: detail || undefined } : { ok: false, message: detail });
  };

  const advance = useCallback(
    async (answer?: { stepId: string; value?: unknown }) => {
      setStep(null);
      try {
        for (;;) {
          const result = await request<WizardResult>('wizard.next', { sessionId: session.current, ...(answer ? { answer } : {}) }, 0);
          answer = undefined;
          if (closed.current) return;
          if (result.done) return finish(result);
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
        <div className="wizard-head">
          <Mark provider={option.provider} />
          <h2>{option.label}</h2>
        </div>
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
          <div role="status" className="wizard-outcome">
            <p className={outcome.ok ? 'wizard-ok' : 'form-error'}>{localizeEngine(outcome.message)}</p>
            {outcome.warning && <p className="notice-amber small">{localizeEngine(outcome.warning)}</p>}
          </div>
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

        <button className="link" onClick={onClose}>
          {outcome ? t.close : t.cancel}
        </button>
      </section>
    </div>
  );
}

// ---- priority list with drag to reorder -----------------------------------

function PriorityList({
  order,
  models,
  onChange,
}: {
  order: string[];
  models: Model[];
  onChange: (next: string[]) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const latest = useRef(order);
  latest.current = order;

  const move = (from: number, to: number) => {
    if (to < 0 || to >= latest.current.length || from === to) return;
    const next = latest.current.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    onChange(next);
  };

  // Pointer events cover mouse, touch and pen with one code path. The row under the
  // pointer's vertical position is where the dragged row goes, updated live.
  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, reference: string) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(reference);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragging || !list.current) return;
    const rows = [...list.current.children] as HTMLElement[];
    const from = latest.current.indexOf(dragging);
    let to = rows.findIndex((row) => {
      const box = row.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2;
    });
    if (to === -1) to = rows.length;
    if (to > from) to -= 1;
    move(from, to);
  };
  const endDrag = () => setDragging(null);

  return (
    <ol className="priority" ref={list}>
      {order.map((reference, index) => {
        const model = models.find((m) => refOf(m) === reference);
        const provider = model?.provider ?? reference.split('/')[0]!;
        return (
          <li key={reference} className={`model-card${dragging === reference ? ' dragging' : ''}`}>
            <button
              className="drag-handle"
              aria-label={t.dragHint}
              title={t.dragHint}
              onPointerDown={(e) => onPointerDown(e, reference)}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyDown={(e) => {
                // The same control reorders from the keyboard.
                if (e.key === 'ArrowUp') (e.preventDefault(), move(index, index - 1));
                if (e.key === 'ArrowDown') (e.preventDefault(), move(index, index + 1));
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" /></svg>
            </button>
            <span className={`rank${index === 0 ? ' first' : ''}`}>{index + 1}</span>
            <Mark provider={provider} />
            <ModelInfo model={model} reference={reference} />
            <div className="row-actions">
              <button className="icon-button" disabled={index === 0} onClick={() => move(index, index - 1)} aria-label={t.moveUp} title={t.moveUp}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
              </button>
              <button className="icon-button" disabled={index === order.length - 1} onClick={() => move(index, index + 1)} aria-label={t.moveDown} title={t.moveDown}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              <button className="icon-button" disabled={order.length === 1} onClick={() => onChange(order.filter((r) => r !== reference))} aria-label={t.remove} title={t.remove}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
          </li>
        );
      })}
    </ol>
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
        // The default view lists only the model in use; "all" is the whole catalog, where
        // `available` marks the models of providers that hold a credential.
        request<{ models?: Model[] }>('models.list', { view: 'all' }),
        request<{ parsed?: { agents?: { defaults?: { model?: { primary?: string; fallbacks?: string[] } | string } } } }>('config.get'),
      ]);
      const available = (list.models ?? []).filter((m) => m.available === true);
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

  const recommend = () =>
    setOrder(
      models
        .slice()
        .sort((a, b) => rank(a.provider) - rank(b.provider) || Number(!!b.recommended) - Number(!!a.recommended))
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

  const unused = models.filter((m) => !order.includes(refOf(m))).sort((a, b) => rank(a.provider) - rank(b.provider));
  const dirty = JSON.stringify(order) !== JSON.stringify(savedOrder);
  const connected = new Set(providers.map((p) => p.provider));

  return (
    <div className="scrim" onClick={onClose}>
      <aside className="panel page" role="dialog" aria-modal="true" aria-label={t.models} onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2>{t.models}</h2>
          <button className="icon-button" onClick={onClose} aria-label={t.close} title={t.close}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <p className="muted small">{fill(t.modelsIntro, { agent: agentName })}</p>

        <section>
          <h3>{t.priority}</h3>
          {models.length === 0 ? (
            <p className="warning small">{fill(t.notConnected, { agent: agentName })}</p>
          ) : (
            <>
              <p className="muted small">{t.priorityIntro}</p>
              <PriorityList order={order} models={models} onChange={setOrder} />
              {unused.length > 0 && (
                <>
                  <h4>{t.unused}</h4>
                  {/* A provider can list dozens of models; each provider folds away on its own. */}
                  {[...new Set(unused.map((m) => m.provider))].map((provider) => {
                    const group = unused.filter((m) => m.provider === provider);
                    return (
                      <details key={provider} className="fold">
                        <summary>
                          <Mark provider={provider} />
                          <strong>{providerLook(provider).name}</strong>
                          <span className="muted small">{fill(t.modelCount, { count: group.length })}</span>
                        </summary>
                        <ul className="priority">
                          {group.map((model) => (
                            <li key={refOf(model)} className="model-card unused">
                              <ModelInfo model={model} reference={refOf(model)} />
                              <button className="link" onClick={() => setOrder([...order, refOf(model)])}>
                                {t.use}
                              </button>
                            </li>
                          ))}
                        </ul>
                      </details>
                    );
                  })}
                </>
              )}
              <p className="muted small">{t.guidanceNote}</p>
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

        <section>
          <h3>{t.accounts}</h3>
          {GROUPS.map((group) => (
            <div key={group.title} className="account-group">
              <h4>{group.title}</h4>
              <div className="account-grid">
                {group.options.map((option) => {
                  const on = connected.has(option.provider);
                  return (
                    <article key={option.key} className={`account-card${on ? ' on' : ''}`}>
                      <div className="account-top">
                        <Mark provider={option.provider} />
                        <strong>{option.label}</strong>
                      </div>
                      {option.hint && <p className="muted small">{option.hint}</p>}
                      <div className="account-actions">
                        {on && (
                          <span className="status-chip">
                            <i aria-hidden="true" /> {t.connected}
                          </span>
                        )}
                        <button className="link" onClick={() => setWizard(option)}>
                          {t.connect}
                        </button>
                        {on && (
                          <button className="link danger" onClick={() => disconnect(option.provider)}>
                            {t.disconnect}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ))}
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
