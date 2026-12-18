import { useCallback, useEffect, useRef, useState } from 'react';
import { backupModel } from './model-backup.ts';
import { copyText } from './copy.ts';
import { fill, t } from './i18n.ts';

export type ConnectRequest = <T>(method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<T>;

/** One step of an engine sign-in wizard (models.authLogin → wizard.next). */
interface WizardStep {
  id: string;
  type: 'note' | 'select' | 'text' | 'confirm' | 'multiselect' | 'progress' | 'action';
  title?: string;
  message?: string;
  options?: Array<{ value: unknown; label: string; hint?: string }>;
  initialValue?: unknown;
  placeholder?: string;
  sensitive?: boolean;
  executor?: 'gateway' | 'client';
  externalUrl?: string;
  deviceCode?: { code: string; expiresInMinutes?: number; message?: string };
}

interface WizardResult {
  done: boolean;
  step?: WizardStep;
  status?: string;
  error?: string;
}

interface ModelChoice {
  value: string;
  label: string;
  preferred: boolean;
  recommended: boolean;
}

type KeyProvider = 'openai' | 'anthropic' | 'google';
type View = { kind: 'pick' } | { kind: 'login' } | { kind: 'key'; provider: KeyProvider } | { kind: 'claude' } | { kind: 'model' };

/** The ChatGPT login that works when Faro runs on a server: a short code typed on any device. */
const CHATGPT_DEVICE_LOGIN = 'openai/openai-device-code';

/**
 * The model each account is best with, shown first and already chosen after connecting.
 * These follow the engine's own defaults (OPENAI_CODEX_DEFAULT_MODEL, ANTHROPIC_API_DEFAULT_MODEL_REF);
 * if a newer engine drops one, the engine's own "recommended" flag decides instead.
 */
const RECOMMENDED: Record<string, string> = {
  openai: 'openai/gpt-6-astra',
  anthropic: 'anthropic/claude-opus-5-5',
};

type Provider = 'openai' | 'anthropic' | 'google';

const KEY_PAGES: Record<KeyProvider, string> = {
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/settings/keys',
  google: 'https://aistudio.google.com/apikey',
};

/** The code as typed on the sign-in page: letters and digits only. */
const plainCode = (code: string) => code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
/** The code shown as the page's boxes are grouped (4 + 5 for ChatGPT), easy to type by hand too. */
const shownCode = (code: string) => {
  const plain = plainCode(code);
  return plain.length === 9 ? `${plain.slice(0, 4)} ${plain.slice(4)}` : code;
};

const newSessionId = () =>
  typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `faro-${Date.now()}-${Math.random().toString(36).slice(2)}`;

async function configuredModels(request: ConnectRequest, provider?: Provider): Promise<ModelChoice[]> {
  type Raw = Record<string, unknown>;
  const list = await request<{ models?: Raw[] }>('models.list', {});
  let raw = list.models ?? [];
  // A key (Gemini, OpenAI, Anthropic) is saved without adding any model to the agent's list, so the
  // account just connected is shown from the engine's catalog: its models, not only the "configured" ones.
  const fromProvider = (m: Raw) => !!provider && String(m.provider ?? '') === provider;
  if (provider && !raw.some((m) => fromProvider(m) && m.available !== false)) {
    const all = await request<{ models?: Raw[] }>('models.list', { view: 'all' }).catch(() => ({ models: [] as Raw[] }));
    raw = [...raw, ...(all.models ?? []).filter(fromProvider)];
  }
  const out: ModelChoice[] = [];
  const seen = new Set<string>();
  let fromCatalog = 0;
  for (const m of raw) {
    const tags = Array.isArray(m.tags) ? m.tags.map(String) : [];
    if (m.available === false) continue;
    const configured = tags.includes('configured');
    if (!configured && !fromProvider(m)) continue;
    const value = `${String(m.provider ?? '')}/${String(m.id)}`;
    if (seen.has(value)) continue;
    // A provider's whole catalog can be long: the first dozen is plenty to choose from.
    if (!configured && ++fromCatalog > 12) continue;
    seen.add(value);
    out.push({
      value,
      label: String(m.name ?? m.id),
      preferred: m.recommended === true || tags.includes('default'),
      recommended: Object.values(RECOMMENDED).includes(value),
    });
  }
  // The account just connected first, its recommended model on top; then the rest.
  const mine = (c: ModelChoice) => (provider && c.value.startsWith(`${provider}/`) ? 1 : 0);
  const rank = (c: ModelChoice) => mine(c) * 4 + Number(c.recommended) * 2 + Number(c.preferred);
  const sorted = out.sort((a, b) => rank(b) - rank(a));
  // If the engine no longer offers the model we know, its own pick for this account is the recommended one.
  const top = sorted[0];
  if (top && provider && mine(top) && !top.recommended && top.preferred) top.recommended = true;
  // Gemini with no pick of the engine's: a Flash model (fast, in the free tier) is the one to start with.
  if (provider === 'google' && !sorted.some((c) => c.recommended && mine(c))) {
    const flash = sorted.find((c) => mine(c) && /flash/i.test(c.value) && !/lite|preview|exp/i.test(c.value)) ?? sorted.find((c) => mine(c) && /flash/i.test(c.value));
    if (flash) {
      flash.recommended = true;
      sorted.splice(sorted.indexOf(flash), 1);
      sorted.unshift(flash);
    }
  }
  return sorted;
}

/**
 * A sign-in in progress, kept for this tab: when the phone reloads the page while the owner is on
 * the sign-in site, it picks the same sign-in up again instead of losing it.
 */
const LOGIN_KEY = 'faro.connect.login';
interface SavedLogin {
  sessionId: string;
  provider: string;
  at: number;
}
function rememberLogin(login: SavedLogin): void {
  try {
    sessionStorage.setItem(LOGIN_KEY, JSON.stringify(login));
  } catch {
    /* private mode */
  }
}
function forgetLogin(): void {
  try {
    sessionStorage.removeItem(LOGIN_KEY);
  } catch {
    /* private mode */
  }
}
function savedLogin(): SavedLogin | null {
  try {
    const login = JSON.parse(sessionStorage.getItem(LOGIN_KEY) ?? 'null') as SavedLogin | null;
    return login && typeof login.sessionId === 'string' && Date.now() - login.at < 20 * 60_000 ? login : null;
  } catch {
    return null;
  }
}

/**
 * Connects the agent to an AI account inside Faro, without sending the owner
 * to the engine's own settings pages: a ChatGPT account by device code, or an
 * API key for OpenAI, Anthropic (Claude) or Google (Gemini). Then the owner
 * picks which model the agent thinks with.
 */
export function ConnectAI({
  request,
  agentId,
  agent,
  onConnected,
}: {
  request: ConnectRequest;
  agentId: string;
  agent: string;
  onConnected: (models: string[]) => void;
}) {
  const [view, setView] = useState<View>({ kind: 'pick' });
  const [step, setStep] = useState<WizardStep | null>(null);
  const [answer, setAnswer] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key, setKey] = useState('');
  const [models, setModels] = useState<ModelChoice[]>([]);
  const [model, setModel] = useState('');
  const session = useRef<string | null>(null);
  const alive = useRef(true);

  // Only leaving this screen for good cancels a sign-in in progress (never a redraw, a new
  // connection or the page coming back from the sign-in site).
  const requestNow = useRef(request);
  requestNow.current = request;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (session.current) void requestNow.current('wizard.cancel', { sessionId: session.current }).catch(() => undefined);
      forgetLogin();
    };
  }, []);

  const provider = useRef<Provider | undefined>(undefined);
  const [codeCopied, setCodeCopied] = useState(false);
  // Only the letters and digits: the sign-in page has one box per character and a dash or space
  // in what is pasted stops it from filling them.
  const copyCode = async (code: string) => setCodeCopied(await copyText(plainCode(code)));
  const [claudeToken, setClaudeToken] = useState('');

  const chooseModel = useCallback(async () => {
    // A new account's models can take a few seconds to show up while the engine reloads.
    let list = await configuredModels(request, provider.current);
    for (let i = 0; i < 6 && alive.current && !list.some((m) => provider.current && m.value.startsWith(`${provider.current}/`)); i++) {
      await new Promise((done) => setTimeout(done, 1500));
      list = await configuredModels(request, provider.current).catch(() => list);
    }
    if (!alive.current) return;
    if (list.length === 0) {
      setError(t.connectNoModels);
      setView({ kind: 'pick' });
      return;
    }
    setModels(list);
    setModel(list[0]!.value);
    setView({ kind: 'model' });
  }, [request]);

  /** Walks the engine's sign-in wizard until it finishes or waits for the owner. */
  const advance = useCallback(
    async (reply?: { stepId: string; value: unknown }) => {
      const sessionId = session.current;
      if (!sessionId) return;
      setBusy(true);
      setError('');
      let pending = reply;
      let offlineSince = 0;
      try {
        for (;;) {
          let result: WizardResult;
          try {
            result = await request<WizardResult>('wizard.next', { sessionId, ...(pending ? { answer: pending } : {}) }, 120_000);
            offlineSince = 0;
          } catch (e) {
            const still = alive.current && session.current === sessionId;
            // A sign-in can wait minutes for the owner on another device: just ask again.
            if (e instanceof Error && e.message === 'timeout' && still) {
              pending = undefined;
              continue;
            }
            // Opening the sign-in page on a phone puts this page in the background, and the
            // connection drops until the owner comes back. The sign-in goes on in the engine:
            // wait for the connection and pick it up where it was, instead of starting over.
            if (e instanceof Error && e.message === 'disconnected' && still) {
              offlineSince ||= Date.now();
              if (Date.now() - offlineSince < 10 * 60_000) {
                await new Promise((done) => setTimeout(done, 1500));
                continue;
              }
            }
            throw e;
          }
          pending = undefined;
          if (!alive.current || session.current !== sessionId) return;
          if (result.error && !result.done) setError(result.error);
          if (result.done) {
            session.current = null;
            forgetLogin();
            setStep(null);
            if (result.status === 'done') {
              await chooseModel();
            } else {
              setError(result.error || t.connectFailed);
              setView({ kind: 'pick' });
            }
            return;
          }
          const next = result.step;
          if (!next) continue;
          setStep(next);
          setAnswer(next.type === 'multiselect' ? (Array.isArray(next.initialValue) ? next.initialValue : []) : next.initialValue ?? (next.type === 'text' ? '' : undefined));
          // Progress (including the device code) needs no answer: keep listening for the next step.
          if (next.type === 'progress') continue;
          return;
        }
      } catch (e) {
        if (!alive.current) return;
        session.current = null;
        forgetLogin();
        setStep(null);
        setError(e instanceof Error ? e.message : t.connectFailed);
        setView({ kind: 'pick' });
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [request, chooseModel],
  );

  // The page came back after the phone reloaded it mid sign-in: go on with the same sign-in.
  useEffect(() => {
    const saved = savedLogin();
    if (!saved || session.current) return;
    provider.current = saved.provider as Provider;
    session.current = saved.sessionId;
    setView({ kind: 'login' });
    void advance();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startLogin = async (authChoice: string, account: Provider) => {
    setCodeCopied(false);
    setError('');
    setBusy(true);
    provider.current = account;
    const sessionId = newSessionId();
    session.current = sessionId;
    rememberLogin({ sessionId, provider: account, at: Date.now() });
    setView({ kind: 'login' });
    setStep(null);
    try {
      await request('models.authLogin', { sessionId, authChoice, agentId });
    } catch (e) {
      session.current = null;
      forgetLogin();
      setBusy(false);
      setError(e instanceof Error ? e.message : t.connectFailed);
      setView({ kind: 'pick' });
      return;
    }
    await advance();
  };

  const cancelLogin = () => {
    const sessionId = session.current;
    session.current = null;
    forgetLogin();
    if (sessionId) void request('wizard.cancel', { sessionId }).catch(() => undefined);
    setStep(null);
    setBusy(false);
    setView({ kind: 'pick' });
  };

  /** A Claude Pro/Max subscription: the token from `claude setup-token`, stored by Faro's engine plugin. */
  const saveClaudeToken = async () => {
    const token = claudeToken.replace(/\s+/g, '');
    if (!token) return;
    provider.current = 'anthropic';
    setBusy(true);
    setError('');
    try {
      await request('faro.claudeToken.set', { token, agentId }, 90_000);
      setClaudeToken('');
      await chooseModel();
    } catch (e) {
      setError(e instanceof Error ? e.message : t.connectFailed);
    } finally {
      setBusy(false);
    }
  };

  const saveKey = async (keyProvider: KeyProvider) => {
    provider.current = keyProvider;
    const apiKey = key.trim();
    if (!apiKey) return;
    setBusy(true);
    setError('');
    try {
      await request('models.authSetApiKey', { provider: keyProvider, apiKey, agentId });
      setKey('');
      await chooseModel();
    } catch (e) {
      setError(e instanceof Error ? e.message : t.connectFailed);
    } finally {
      setBusy(false);
    }
  };

  const saveModel = async () => {
    if (!model) return;
    setBusy(true);
    setError('');
    try {
      await request('agents.update', { agentId, model });
      // A second model of the same account for when the chosen one is busy (best effort).
      const backup = backupModel(model, models.map((m) => m.value));
      if (backup) {
        try {
          const { hash } = await request<{ hash?: string }>('config.get', {});
          await request('config.patch', {
            raw: JSON.stringify({ agents: { entries: { [agentId]: { model: { primary: model, fallbacks: [backup] } } } } }),
            ...(hash ? { baseHash: hash } : {}),
          });
        } catch {
          /* the agent works without it */
        }
      }
      onConnected(models.map((m) => m.label));
      setView({ kind: 'pick' });
    } catch (e) {
      setError(e instanceof Error ? e.message : t.connectFailed);
    } finally {
      setBusy(false);
    }
  };

  const reply = (value: unknown) => step && void advance({ stepId: step.id, value });

  return (
    <div className="connect-ai">
      {view.kind === 'pick' && (
        <>
          {/* One plain question: what do you already pay for? The easiest answer is marked. */}
          <p className="connect-ask">{t.connectAsk}</p>
          <div className="setup-tones connect-choices">
            <button type="button" className="connect-best" onClick={() => void startLogin(CHATGPT_DEVICE_LOGIN, 'openai')} disabled={busy}>
              <span className="connect-badge">{t.connectEasiest}</span>
              <strong>{t.connectChatGPT}</strong>
              <span>{t.connectChatGPTHint}</span>
            </button>
            <button type="button" onClick={() => setView({ kind: 'claude' })} disabled={busy}>
              <strong>{t.connectClaude}</strong>
              <span>{t.connectClaudeHint}</span>
            </button>
            <button type="button" onClick={() => setView({ kind: 'key', provider: 'google' })} disabled={busy}>
              <span className="connect-badge free">{t.connectFree}</span>
              <strong>{t.connectNone}</strong>
              <span>{t.connectNoneHint}</span>
            </button>
          </div>
          <details className="connect-more small">
            <summary>{t.connectKeys}</summary>
            <div className="setup-tones">
              <button type="button" onClick={() => setView({ kind: 'key', provider: 'anthropic' })} disabled={busy}>
                <strong>{t.connectClaudeKey}</strong>
                <span>{t.connectClaudeKeyHint}</span>
              </button>
              <button type="button" onClick={() => setView({ kind: 'key', provider: 'openai' })} disabled={busy}>
                <strong>{t.connectOpenAIKey}</strong>
                <span>{t.connectOpenAIKeyHint}</span>
              </button>
            </div>
          </details>
          <p className="muted small">{t.connectPrivacy}</p>
        </>
      )}

      {view.kind === 'login' && (
        <div className="connect-step">
          {!step && <p className="muted">{t.connectStarting}</p>}
          {step && (
            <>
              {step.title && <strong>{step.title}</strong>}
              {step.deviceCode ? (
                <>
                  <p>{t.connectCodeLead}</p>
                  <button type="button" className="connect-code" onClick={() => void copyCode(step.deviceCode!.code)} title={t.connectCopyCode}>
                    {shownCode(step.deviceCode.code)}
                  </button>
                  <p className={`small ${codeCopied ? 'connect-copied' : 'muted'}`} role="status">
                    {codeCopied ? t.connectCodeCopied : t.connectTapToCopy}
                  </p>
                  {step.externalUrl && (
                    <a
                      className="desk-write setup-link"
                      href={step.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => void copyCode(step.deviceCode!.code)}
                    >
                      {t.connectCopyAndOpen}
                    </a>
                  )}
                  {step.deviceCode.expiresInMinutes && (
                    <p className="muted small">{fill(t.connectCodeExpires, { minutes: String(step.deviceCode.expiresInMinutes) })}</p>
                  )}
                  <p className="muted small">{t.connectWaiting}</p>
                </>
              ) : (
                <>
                  {step.message && <p className="connect-message">{step.message}</p>}
                  {step.externalUrl && (
                    <a className="desk-toggle setup-link" href={step.externalUrl} target="_blank" rel="noopener noreferrer">
                      {t.connectOpenPage}
                    </a>
                  )}
                </>
              )}

              {step.type === 'select' && (
                <div className="setup-choice">
                  {(step.options ?? []).map((option) => (
                    <button key={option.label} type="button" onClick={() => reply(option.value)} disabled={busy} title={option.hint}>
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
              {step.type === 'multiselect' && (
                <>
                  <div className="setup-choice">
                    {(step.options ?? []).map((option) => {
                      const chosen = Array.isArray(answer) && answer.includes(option.value);
                      return (
                        <button
                          key={option.label}
                          type="button"
                          className={chosen ? 'on' : ''}
                          onClick={() =>
                            setAnswer(
                              chosen
                                ? (answer as unknown[]).filter((v) => v !== option.value)
                                : [...(Array.isArray(answer) ? answer : []), option.value],
                            )
                          }
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                  <button type="button" className="desk-write" onClick={() => reply(answer)} disabled={busy}>
                    {t.setupNext}
                  </button>
                </>
              )}
              {step.type === 'text' && (
                <form
                  className="setup-field"
                  onSubmit={(event) => {
                    event.preventDefault();
                    reply(answer);
                  }}
                >
                  <input
                    type={step.sensitive ? 'password' : 'text'}
                    value={typeof answer === 'string' ? answer : ''}
                    placeholder={step.placeholder}
                    autoComplete="off"
                    onChange={(event) => setAnswer(event.target.value)}
                  />
                  <button type="submit" className="desk-write" disabled={busy}>
                    {t.setupNext}
                  </button>
                </form>
              )}
              {step.type === 'confirm' && (
                <div className="setup-choice">
                  <button type="button" onClick={() => reply(true)} disabled={busy}>
                    {t.connectYes}
                  </button>
                  <button type="button" onClick={() => reply(false)} disabled={busy}>
                    {t.connectNo}
                  </button>
                </div>
              )}
              {(step.type === 'note' || step.type === 'action') && (
                <button type="button" className="desk-write" onClick={() => reply(true)} disabled={busy}>
                  {t.connectContinue}
                </button>
              )}
            </>
          )}
          <button type="button" className="desk-toggle" onClick={cancelLogin}>
            {t.connectCancel}
          </button>
        </div>
      )}

      {view.kind === 'claude' && (
        <form
          className="connect-step"
          onSubmit={(event) => {
            event.preventDefault();
            void saveClaudeToken();
          }}
        >
          <strong>{t.connectClaude}</strong>
          <ol className="connect-steps">
            <li>{t.connectClaudeStep1}</li>
            <li>
              {t.connectClaudeStep2} <code>claude setup-token</code>
            </li>
            <li>{t.connectClaudeStep3}</li>
          </ol>
          <label className="setup-field">
            <span>{t.connectClaudeTokenLabel}</span>
            <input
              type="password"
              value={claudeToken}
              placeholder="sk-ant-oat01-…"
              autoComplete="off"
              onChange={(event) => setClaudeToken(event.target.value)}
              disabled={busy}
            />
          </label>
          <a className="muted small" href="https://docs.anthropic.com/en/docs/claude-code/setup" target="_blank" rel="noopener noreferrer">
            {t.connectClaudeGetCode}
          </a>
          <div className="setup-choice">
            <button type="button" onClick={() => setView({ kind: 'pick' })} disabled={busy}>
              {t.setupBack}
            </button>
            <button type="submit" className="on" disabled={busy || !claudeToken.trim()}>
              {busy ? t.profileSaving : t.connectSaveKey}
            </button>
          </div>
        </form>
      )}

      {view.kind === 'key' && (
        <form
          className="connect-step"
          onSubmit={(event) => {
            event.preventDefault();
            void saveKey(view.provider);
          }}
        >
          {view.provider === 'google' && (
            // The free way, spelled out: three taps at Google, then paste here.
            <ol className="connect-howto">
              <li>
                <a className="desk-write" href={KEY_PAGES.google} target="_blank" rel="noopener noreferrer">
                  ↗ {t.connectGeminiOpen}
                </a>
                <span className="muted small">{t.connectGeminiStep1}</span>
              </li>
              <li>{t.connectGeminiStep2}</li>
              <li>{t.connectGeminiStep3}</li>
            </ol>
          )}
          {view.provider === 'google' && <p className="muted small connect-note">{t.connectGeminiFreeTier}</p>}
          <label className="setup-field">
            <span>{fill(t.connectKeyLabel, { provider: { openai: 'OpenAI', anthropic: 'Anthropic (Claude)', google: 'Google (Gemini)' }[view.provider] })}</span>
            <span className="profile-inline">
              <input type="password" value={key} autoComplete="off" onChange={(event) => setKey(event.target.value)} disabled={busy} />
              <button
                type="button"
                className="desk-toggle"
                disabled={busy}
                onClick={() => void navigator.clipboard?.readText().then((text) => text.trim() && setKey(text.trim()), () => undefined)}
              >
                {t.connectPaste}
              </button>
            </span>
          </label>
          {view.provider !== 'google' && (
            <a className="muted small" href={KEY_PAGES[view.provider]} target="_blank" rel="noopener noreferrer">
              {t.connectKeyWhere}
            </a>
          )}
          <div className="setup-choice">
            <button type="button" onClick={() => setView({ kind: 'pick' })} disabled={busy}>
              {t.setupBack}
            </button>
            <button type="submit" className="on" disabled={busy || !key.trim()}>
              {busy ? t.profileSaving : t.connectSaveKey}
            </button>
          </div>
        </form>
      )}

      {view.kind === 'model' && (
        <div className="connect-step">
          <strong>✓ {t.connectConnected}</strong>
          <label className="setup-field">
            <span>{fill(t.connectPickModel, { agent })}</span>
            <select value={model} onChange={(event) => setModel(event.target.value)} disabled={busy}>
              {models.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.recommended ? fill(t.connectRecommended, { model: m.label }) : m.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="desk-write" onClick={() => void saveModel()} disabled={busy || !model}>
            {busy ? t.profileSaving : t.connectUseModel}
          </button>
        </div>
      )}

      {error && <p className="conv-error">{error}</p>}
    </div>
  );
}
