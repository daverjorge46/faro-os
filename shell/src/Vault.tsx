import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { chooseModel, listAgentSecrets, listModels, removeAgentSecret, removeKey, saveAgentSecret, saveKey } from './api.ts';
import type { AgentSecret, ApiTarget, HubState } from './api.ts';
import { fill, t } from './i18n.ts';

type Report = (cause: unknown) => void;

/**
 * The key vault, by what each key is for: the agent's brain (connected in its profile, not
 * here), voice and the phone, asking a model directly, tools to come, and secrets the agent
 * reads itself. The usual keys are already listed with where to get them and how.
 */

interface Preset {
  /** Name the key is stored under (the server and the agent look it up by it). */
  name: string;
  title: string;
  purpose: string;
  url: string;
  /** The site the key is made at, when it is not called like the service. */
  site?: string;
  steps: string[];
  note?: string;
}

const v = () => t.vaultNew;

function geminiPreset(): Preset {
  return { name: 'gemini', title: 'Google Gemini', purpose: v().geminiFor, url: 'https://aistudio.google.com/apikey', site: 'Google AI Studio', steps: v().geminiSteps, note: v().geminiNote };
}
function anthropicPreset(): Preset {
  return { name: 'anthropic', title: 'Anthropic (Claude)', purpose: v().anthropicFor, url: 'https://console.anthropic.com/settings/keys', site: 'Anthropic Console', steps: v().anthropicSteps, note: v().paidNote };
}
function xaiPreset(): Preset {
  return { name: 'xai', title: 'xAI (Grok)', purpose: v().xaiFor, url: 'https://console.x.ai/team/default/api-keys', site: 'xAI Console', steps: v().xaiSteps, note: v().paidNote };
}
function toolPresets(): Preset[] {
  return [
    { name: 'openai', title: 'OpenAI', purpose: v().openaiFor, url: 'https://platform.openai.com/api-keys', steps: v().openaiSteps },
    { name: 'openrouter', title: 'OpenRouter', purpose: v().openrouterFor, url: 'https://openrouter.ai/settings/keys', steps: v().openrouterSteps },
    { name: 'elevenlabs', title: 'ElevenLabs', purpose: v().elevenlabsFor, url: 'https://elevenlabs.io/app/settings/api-keys', steps: v().elevenlabsSteps },
    { name: 'brave', title: 'Brave Search', purpose: v().braveFor, url: 'https://api-dashboard.search.brave.com/app/keys', steps: v().braveSteps },
  ];
}
const TOOL_NAMES = ['openai', 'openrouter', 'elevenlabs', 'brave'];

/** One key: what it is for, whether it is stored, and (until it is) how to get it. */
function KeyCard({
  preset,
  hint,
  onSave,
  onRemove,
  children,
  optional,
}: {
  preset: Preset;
  hint: string | null;
  onSave: (secret: string) => Promise<void>;
  onRemove: () => Promise<void>;
  children?: ReactNode;
  optional?: boolean;
}) {
  const stored = hint !== null;
  const [open, setOpen] = useState(!stored && !optional);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onSave(secret.trim())
      .then(() => {
        setSecret('');
        setOpen(false);
      })
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  return (
    <li className="vault-card">
      <div className="vault-card-head">
        <div>
          <strong>{preset.title}</strong>
          <p className="muted small">{preset.purpose}</p>
        </div>
        <span className={stored ? 'vault-chip ok' : optional ? 'vault-chip' : 'vault-chip missing'}>
          {stored ? (hint ? fill(v().stored, { hint }) : v().storedPlain) : optional ? v().optional : v().missing}
        </span>
      </div>
      {children}
      {open ? (
        <>
          <ol className="vault-steps">
            <li>
              <a href={preset.url} target="_blank" rel="noopener noreferrer">
                {fill(v().openSite, { site: preset.site ?? preset.title })} ↗
              </a>
              {preset.steps[0] && <span className="muted small"> {preset.steps[0]}</span>}
            </li>
            {preset.steps.slice(1).map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {preset.note && <p className="muted small vault-note">{preset.note}</p>}
          <form className="vault-paste" onSubmit={submit}>
            <input
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={v().paste}
              aria-label={fill(v().keyFor, { site: preset.title })}
              autoComplete="off"
              spellCheck={false}
            />
            <button className="button" type="submit" disabled={busy || secret.trim().length < 8}>
              {t.save}
            </button>
          </form>
          {stored && (
            <button className="link" onClick={() => setOpen(false)}>
              {v().cancel}
            </button>
          )}
        </>
      ) : (
        <div className="provider-actions">
          <button className="link" onClick={() => setOpen(true)}>
            {stored ? v().replace : v().add}
          </button>
          {stored && (
            <button className="link danger" onClick={() => confirm(fill(t.vaultRemoveConfirm, { name: preset.title })) && void onRemove()}>
              {t.remove}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** The model a direct question goes to, for xAI and Gemini. */
export function ModelPicker({ id, current, onChange, onError }: { id: ApiTarget; current: string | null; onChange: (next: HubState) => void; onError: Report }) {
  const [models, setModels] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const load = () => {
    setLoading(true);
    listModels(id)
      .then(setModels)
      .catch(onError)
      .finally(() => setLoading(false));
  };
  return (
    <div className="vault-model small">
      <span className="muted">{v().askModel}: </span>
      {models ? (
        <select value={current ?? ''} onChange={(e) => e.target.value && chooseModel(id, e.target.value).then(onChange).catch(onError)}>
          <option value="">{t.vaultPickModel}</option>
          {current && !models.includes(current) && <option value={current}>{current}</option>}
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      ) : (
        <>
          {current ? <code>{current}</code> : <span className="notice-amber">{t.vaultNeedsModel}</span>}{' '}
          <button className="link" onClick={load} disabled={loading}>
            {loading ? t.loading : v().change}
          </button>
        </>
      )}
    </div>
  );
}

function Group({ icon, title, intro, children }: { icon: string; title: string; intro: string; children: ReactNode }) {
  return (
    <div className="vault-group">
      <h4>
        <span aria-hidden="true">{icon}</span> {title}
      </h4>
      <p className="muted small">{intro}</p>
      {children}
    </div>
  );
}

/** Secrets the agent reads itself (a mail password): files only its account can read. */
function AgentSecrets({ agentName, onError }: { agentName: string; onError: Report }) {
  const [secrets, setSecrets] = useState<AgentSecret[] | null>(null);
  const [other, setOther] = useState(false);
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  useEffect(() => {
    listAgentSecrets().then(setSecrets).catch(onError);
  }, [onError]);
  const save = (key: string, value: string) => saveAgentSecret(key, value).then(setSecrets).catch((e) => (onError(e), Promise.reject(e)));
  const remove = (key: string) => removeAgentSecret(key).then(setSecrets).catch(onError);
  const gmail = secrets?.find((s) => s.name === 'GMAIL_APP_PASSWORD');
  const rest = (secrets ?? []).filter((s) => s.name !== 'GMAIL_APP_PASSWORD');
  const validName = /^[A-Z][A-Z0-9_]{1,63}$/.test(name);
  const add = (event: FormEvent) => {
    event.preventDefault();
    void save(name, secret.trim()).then(() => {
      setName('');
      setSecret('');
      setOther(false);
    });
  };
  return (
    <Group icon="🔐" title={fill(v().secretsTitle, { agent: agentName })} intro={fill(v().secretsIntro, { agent: agentName })}>
      <ul className="vault-cards">
        <KeyCard
          preset={{ name: 'GMAIL_APP_PASSWORD', title: v().gmailTitle, purpose: fill(v().gmailFor, { agent: agentName }), url: 'https://myaccount.google.com/apppasswords', site: 'Google: App passwords', steps: v().gmailSteps, note: fill(v().gmailNote, { agent: agentName }) }}
          hint={gmail ? '' : null}
          optional
          onSave={(value) => save('GMAIL_APP_PASSWORD', value.replace(/\s+/g, '')).then(() => undefined)}
          onRemove={() => remove('GMAIL_APP_PASSWORD')}
        />
        {rest.map((entry) => (
          <li key={entry.name} className="vault-card vault-row">
            <div>
              <strong>{entry.name}</strong>
              <p className="muted small">{fill(v().secretTell, { agent: agentName, name: entry.name })}</p>
            </div>
            <button className="link danger" onClick={() => confirm(fill(t.vaultRemoveConfirm, { name: entry.name })) && void remove(entry.name)}>
              {t.remove}
            </button>
          </li>
        ))}
      </ul>
      {other ? (
        <form className="settings" onSubmit={add}>
          <input value={name} onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))} placeholder={t.agentSecretName} aria-label={t.agentSecretName} maxLength={64} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
          <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={v().paste} aria-label={t.vaultKey} autoComplete="new-password" spellCheck={false} />
          <button className="button" type="submit" disabled={!validName || !secret.trim()}>
            {t.vaultAdd}
          </button>
        </form>
      ) : (
        <button className="link" onClick={() => setOther(true)}>
          + {v().otherSecret}
        </button>
      )}
    </Group>
  );
}

export function VaultSection({ hub, agentName, onChange, onError }: { hub: HubState; agentName: string; onChange: (next: HubState) => void; onError: Report }) {
  const [other, setOther] = useState(false);
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const provider = (id: ApiTarget) => hub.providers.find((p) => p.id === id);
  const hintOf = (key: string): string | null => {
    const p = hub.providers.find((x) => x.id === key);
    if (p) return p.configured ? (p.hint ?? '') : null;
    const o = hub.others.find((x) => x.name === key);
    return o ? o.hint : null;
  };
  const save = (key: string) => (value: string) =>
    saveKey(key, value).then(onChange, (e) => {
      onError(e);
      throw e;
    });
  const remove = (key: string) => () => removeKey(key).then(onChange).catch(onError);
  const custom = hub.others.filter((o) => o.name !== 'anthropic' && !TOOL_NAMES.includes(o.name));
  const validName = /^[a-z0-9][a-z0-9-]{0,31}$/.test(name);
  const add = (event: FormEvent) => {
    event.preventDefault();
    onError('');
    saveKey(name, secret.trim())
      .then((next) => {
        setName('');
        setSecret('');
        setOther(false);
        onChange(next);
      })
      .catch(onError);
  };
  const gemini = provider('gemini');
  const xai = provider('xai');

  return (
    <section className="vault">
      <p className="muted small">{v().intro}</p>

      <Group icon="🧠" title={fill(v().brainTitle, { agent: agentName })} intro={fill(v().brainIntro, { agent: agentName })}>
        <a className="button vault-brain" href="/faro/?ai=1">
          {fill(v().brainOpen, { agent: agentName })}
        </a>
      </Group>

      <Group icon="🎙️" title={v().voiceTitle} intro={fill(v().voiceIntro, { agent: agentName })}>
        <ul className="vault-cards">
          <KeyCard preset={geminiPreset()} hint={hintOf('gemini')} onSave={save('gemini')} onRemove={remove('gemini')} />
          <KeyCard preset={anthropicPreset()} hint={hintOf('anthropic')} optional onSave={save('anthropic')} onRemove={remove('anthropic')} />
        </ul>
      </Group>

      <Group icon="⚡" title={v().askTitle} intro={fill(v().askIntro, { agent: agentName })}>
        <ul className="vault-cards">
          <KeyCard preset={xaiPreset()} hint={hintOf('xai')} optional onSave={save('xai')} onRemove={remove('xai')}>
            {xai?.configured && <ModelPicker id="xai" current={xai.model} onChange={onChange} onError={onError} />}
          </KeyCard>
          {gemini?.configured && (
            <li className="vault-card vault-row">
              <div>
                <strong>Google Gemini</strong>
                <p className="muted small">{v().askGeminiNote}</p>
                <ModelPicker id="gemini" current={gemini.model} onChange={onChange} onError={onError} />
              </div>
            </li>
          )}
        </ul>
      </Group>

      <Group icon="🧰" title={v().toolsTitle} intro={v().toolsIntro}>
        <ul className="vault-cards">
          {toolPresets().map((preset) => (
            <KeyCard key={preset.name} preset={preset} hint={hintOf(preset.name)} optional onSave={save(preset.name)} onRemove={remove(preset.name)} />
          ))}
          {custom.map((entry) => (
            <li key={entry.name} className="vault-card vault-row">
              <div>
                <strong>{entry.name === 'google-connect' ? t.vaultGoogleConnect : entry.name}</strong>
                <p className="muted small">{entry.name === 'google-connect' ? `${t.vaultGoogleConnectHint} · ` : ''}{fill(v().stored, { hint: entry.hint })}</p>
              </div>
              <button className="link danger" onClick={() => confirm(fill(t.vaultRemoveConfirm, { name: entry.name })) && void remove(entry.name)()}>
                {t.remove}
              </button>
            </li>
          ))}
        </ul>
        {other ? (
          <form className="settings" onSubmit={add}>
            <input value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder={t.vaultName} aria-label={t.vaultName} maxLength={32} autoCapitalize="none" autoComplete="off" spellCheck={false} />
            <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={v().paste} aria-label={t.vaultKey} autoComplete="off" spellCheck={false} />
            <button className="button" type="submit" disabled={!validName || secret.trim().length < 8}>
              {t.vaultAdd}
            </button>
          </form>
        ) : (
          <button className="link" onClick={() => setOther(true)}>
            + {v().otherKey}
          </button>
        )}
      </Group>

      <AgentSecrets agentName={agentName} onError={onError} />
    </section>
  );
}
