import { useEffect, useRef, useState } from 'react';
import { Gateway } from './gateway.ts';
import { rolesFrom, type Roles } from './ai-roles.ts';
import { fill, t } from './i18n.ts';
import { FamilyAiCard } from './family-ai.tsx';
import { QUALITIES, type Quality, setAgentQuality, setAgentModel } from './model-backup.ts';
import { HandsSection } from './VoiceSettings.tsx';

interface Choice {
  value: string;
  label: string;
  provider: string;
}



interface AuthStatus {
  providers?: Array<{ provider?: string; profiles?: Array<{ type?: string }>; nativeAuth?: { kind?: string; plan?: string } }>;
}

/**
 * Which account each provider's models come from, in the owner's words: a subscription
 * (ChatGPT, Claude) or an API key, or both.
 */
export function accountLabels(status: AuthStatus): Record<string, string> {
  const types = (provider: string) => new Set((status.providers ?? []).filter((p) => p.provider === provider).flatMap((p) => (p.profiles ?? []).map((x) => x.type ?? '')));
  const claudeSub = (status.providers ?? []).find((p) => p.provider === 'claude-cli' && p.nativeAuth?.kind === 'subscription');
  const both = (a: boolean, b: boolean, sub: string, key: string) => (a && b ? `${sub} + ${key}` : a ? sub : key);
  const openai = types('openai');
  const anthropic = types('anthropic');
  return {
    openai: openai.has('oauth') ? `ChatGPT · ${both(true, openai.has('api_key'), t.aiSubscription, t.aiApiKey)}` : `OpenAI · ${t.aiApiKey}`,
    'openai-codex': `ChatGPT · ${t.aiSubscription}`,
    anthropic: claudeSub ? `Claude · ${both(true, anthropic.has('api_key'), `${t.aiSubscription}${claudeSub.nativeAuth?.plan ? ` ${claudeSub.nativeAuth.plan}` : ''}`, t.aiApiKey)}` : `Anthropic · ${t.aiApiKey}`,
    google: `Google Gemini · ${t.aiApiKey}`,
    xai: `xAI Grok · ${t.aiApiKey}`,
  };
}

/**
 * Menu → AI models: one card per job, each saying which provider and model does it, chosen among
 * the accounts this Faro has (a subscription, an API key, or both).
 */
export function MindSection({ agent, onVoice, onKeys, onError }: { agent: string; onVoice?: () => void; onKeys?: () => void; onError: (error: unknown) => void }) {
  const gateway = useRef<Gateway | null>(null);
  const [agentId, setAgentId] = useState('');
  const [model, setModel] = useState('');
  const [fallbacks, setFallbacks] = useState<string[]>([]);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [roles, setRoles] = useState<Roles | null>(null);
  const [rolesFailed, setRolesFailed] = useState(false);
  const readRoles = () => {
    setRolesFailed(false);
    void fetch('/faro/api/ai-roles')
      .then(async (r) => {
        const found = r.ok ? rolesFrom(await r.json().catch(() => null)) : null;
        if (!found) throw new Error(String(r.status));
        setRoles(found);
      })
      .catch(() => setRolesFailed(true));
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // What the main conversation (the chat, the calls) really thinks with: it can differ from the
  // agent's model when a change did not reach it, and then this says so instead of hiding it.
  const [mainModel, setMainModel] = useState('');
  // The owner's automations that think with another model than the agent's (they follow it on every
  // change; one left behind is said).
  const [autoJobs, setAutoJobs] = useState<Array<{ name: string; model: string }>>([]);
  // How much the agent thinks before it answers (the engine's default for it).
  const [quality, setQuality] = useState<Quality | ''>('');

  const load = (gw: Gateway) => {
    void gw
      .request<{ defaultId?: string; agents?: Array<{ id: string; model?: { primary?: string; fallbacks?: string[] } }> }>('agents.list', {})
      .then((list) => {
        const mine = list.agents?.find((a) => a.id === list.defaultId) ?? list.agents?.[0];
        setAgentId(mine?.id ?? '');
        void gw
          .request<{ config?: { agents?: { defaults?: { thinkingDefault?: string }; entries?: Record<string, { thinkingDefault?: string }> } } }>('config.get', {})
          .then((r) => {
            const level = r.config?.agents?.entries?.[mine?.id ?? '']?.thinkingDefault ?? r.config?.agents?.defaults?.thinkingDefault ?? '';
            setQuality(QUALITIES.includes(level as Quality) ? (level as Quality) : level === 'xhigh' || level === 'ultra' ? 'high' : level ? 'low' : 'medium');
          })
          .catch(() => undefined);
        setModel(mine?.model?.primary ?? '');
        setFallbacks(mine?.model?.fallbacks ?? []);
      })
      .catch(() => undefined);
    void gw
      .request<{ models?: Array<Record<string, unknown>> }>('models.list', {})
      .then((list) => {
        const out: Choice[] = [];
        for (const m of list.models ?? []) {
          const tags = Array.isArray(m.tags) ? m.tags.map(String) : [];
          if (m.available === false || !(m.recommended === true || tags.some((tag) => tag === 'default' || tag === 'configured'))) continue;
          const provider = String(m.provider ?? '');
          out.push({ value: `${provider}/${String(m.id)}`, label: String(m.name ?? m.id), provider });
        }
        setChoices(out);
      })
      .catch(() => undefined);
    void gw
      .request<AuthStatus>('models.authStatus', {})
      .then((status) => setLabels(accountLabels(status)))
      .catch(() => undefined);
    readRoles();
    void gw
      .request<{ sessions?: Array<{ key?: string; model?: string; modelProvider?: string }> }>('sessions.list', { limit: 200 })
      .then((list) => {
        const main = list.sessions?.find((x) => /^agent:[^:]+:main$/.test(String(x.key ?? '')));
        setMainModel(main?.modelProvider && main.model ? `${main.modelProvider}/${main.model}` : '');
      })
      .catch(() => undefined);
    void gw
      .request<{ jobs?: Array<{ name?: string; description?: string; declarationKey?: string; payload?: { kind?: string; model?: string } }> }>('cron.list', {})
      .then((r) =>
        setAutoJobs(
          (r.jobs ?? [])
            .filter((j) => j.payload?.kind === 'agentTurn' && !/^\[managed-by=/.test(j.description ?? '') && !/^[a-z0-9-]+:/.test(j.declarationKey ?? ''))
            .map((j) => ({ name: j.name ?? '', model: (j.payload?.model ?? '').split('@')[0] ?? '' })),
        ),
      )
      .catch(() => undefined);
  };

  useEffect(() => {
    const gw = new Gateway({ onStatus: () => undefined, onEvent: () => undefined, onReady: () => load(gw) });
    gateway.current = gw;
    gw.start();
    return () => gw.stop();
  }, []);

  const account = (provider: string) => labels[provider] ?? provider;
  const name = (value: string) => {
    const found = choices.find((c) => c.value === value);
    return found ? found.label : (value.split('/')[1] ?? value);
  };
  const full = (value: string) => (value ? `${name(value)} · ${account(value.split('/')[0] ?? '')}` : '—');
  const providers = [...new Set(choices.map((c) => c.provider))];
  const picker = (value: string, onPick: (v: string) => void, extra?: { value: string; label: string }) => (
    <select value={value} disabled={busy} onChange={(e) => onPick(e.target.value)}>
      {extra && <option value={extra.value}>{extra.label}</option>}
      {value && value !== extra?.value && !choices.some((c) => c.value === value) && <option value={value}>{full(value)}</option>}
      {providers.map((p) => (
        <optgroup key={p} label={account(p)}>
          {choices
            .filter((c) => c.provider === p)
            .map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
  const run = async (job: (gw: Gateway) => Promise<void>) => {
    const gw = gateway.current;
    if (!gw || !agentId) return;
    setBusy(true);
    setError('');
    try {
      await job(gw);
      load(gw);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const request = (gw: Gateway) => <T,>(m: string, p?: unknown, ms?: number) => gw.request<T>(m, p as Record<string, unknown>, ms);
  const changeAgent = (value: string) => value && value !== model && void run((gw) => setAgentModel(request(gw), agentId, value, choices.map((c) => c.value)));

  return (
    <div className="mind">
      <p className="muted">{fill(t.aiIntro, { agent })}</p>

      <section className="mind-card">
        <h3>
          <span aria-hidden="true">🧠</span> {fill(t.aiAgentTitle, { agent })}
        </h3>
        <p className="mind-now">{model ? full(model) : t.loading}</p>
        {model && autoJobs.some((j) => j.model !== model) && (
          <p className="conv-error">
            {fill(t.mindAutomationsBehind, { names: autoJobs.filter((j) => j.model !== model).map((j) => j.name).join(', ') })}{' '}
            <button type="button" className="link" disabled={busy} onClick={() => void run((gw) => setAgentModel(request(gw), agentId, model, choices.map((c) => c.value)))}>
              {t.mindApplyAgain}
            </button>
          </p>
        )}
        {model && mainModel && mainModel !== model && (
          <p className="conv-error">
            {fill(t.mindMainDiffers, { model: full(mainModel) })}{' '}
            <button type="button" className="link" disabled={busy} onClick={() => void run((gw) => setAgentModel(request(gw), agentId, model, choices.map((c) => c.value)))}>
              {t.mindApplyAgain}
            </button>
          </p>
        )}
        <p className="muted">{fill(t.aiAgentHint, { agent })}</p>
        {choices.length > 0 && (
          <label className="mind-pick">
            <span>{t.mindChange}</span>
            {picker(model, changeAgent)}
          </label>
        )}
        <FamilyAiCard agent={agent} currentModel={model} onUsed={() => gateway.current && load(gateway.current)} />
        {quality && (
          <fieldset className="mind-quality" disabled={busy}>
            <legend>{t.mindQuality}</legend>
            {QUALITIES.map((q) => (
              <label key={q}>
                <input type="radio" name="mind-quality" checked={quality === q} onChange={() => void run((gw) => setAgentQuality(request(gw), agentId, q))} />
                <span>
                  <strong>{t.mindQualities[q].label}</strong>
                  <span className="muted small">{t.mindQualities[q].hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {fallbacks.length > 0 && <p className="muted small">{fill(t.mindBackups, { list: fallbacks.map(full).join(' → ') })}</p>}
        {onKeys && (
          <button type="button" className="link" onClick={onKeys}>
            {t.mindAccounts}
          </button>
        )}
      </section>

      <section className="mind-card">
        <h3>
          <span aria-hidden="true">🤖</span> {t.aiScreenTitle}
        </h3>
        <p className="mind-now">{fill(t.aiSameAsAgent, { agent, model: name(model) })}</p>
        <p className="muted">{fill(t.aiScreenHint, { agent })}</p>
      </section>

      <section className="mind-card">
        <h3>
          <span aria-hidden="true">🗣️</span> {t.mindVoiceTitle}
        </h3>
        <p className="mind-now">
          {roles ? (roles.voice.hasKey ? `${roles.voice.model || 'Gemini Live'} · ${account('google')}` : t.aiVoiceNoKey) : rolesFailed ? t.aiRolesFailed : t.loading}
          {!roles && rolesFailed && (
            <>
              {' '}
              <button type="button" className="link-button" onClick={readRoles}>
                {t.retry}
              </button>
            </>
          )}
        </p>
        <p className="muted">{fill(t.mindVoiceHint, { agent })}</p>
        {roles?.voice.voice && <p className="muted small">{fill(t.aiVoiceName, { voice: roles.voice.voice })}</p>}
        {/* Which Google realtime model answers calls: automatic (the newest native-audio one) or one chosen
            here, to try a newer, faster one. From the next call. */}
        {roles?.voice.hasKey && (roles.voice.models?.length ?? 0) > 0 && (
          <label className="mind-pick">
            <span>{t.mindVoiceModel}</span>
            <select
              value={roles.voice.chosen ?? ''}
              disabled={busy}
              onChange={(e) => {
                const voiceModel = e.target.value;
                setBusy(true);
                void fetch('/faro/api/ai-roles', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voiceModel }) })
                  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
                  .then(() => setRoles({ ...roles, voice: { ...roles.voice, chosen: voiceModel, model: voiceModel || roles.voice.model } }))
                  .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
                  .finally(() => setBusy(false));
              }}
            >
              <option value="">{t.mindVoiceAuto}</option>
              {roles.voice.models!.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        )}
        {onVoice && (
          <button type="button" className="link" onClick={onVoice}>
            {t.mindVoiceChange}
          </button>
        )}
      </section>

      <section className="mind-card">
        <h3>
          <span aria-hidden="true">✋</span> {t.aiHandsTitle}
        </h3>
        <HandsSection agentName={agent} onError={onError} />
      </section>

      <section className="mind-card">
        <h3>
          <span aria-hidden="true">🎨</span> {t.aiMediaTitle}
        </h3>
        <p className="muted">{t.aiMediaHint}</p>
        <p className="small">
          {t.aiImages}: {roles?.media.image.length ? roles.media.image.map(full).join(' → ') : fill(t.aiSameAsAgentShort, { agent })}
        </p>
        <p className="small">
          {t.aiVideos}: {roles?.media.video.length ? roles.media.video.map(full).join(' → ') : '—'}
        </p>
      </section>

      <section className="mind-card quiet">
        <h3>
          <span aria-hidden="true">⚡</span> {t.mindDirectTitle}
        </h3>
        <p className="muted">{fill(t.mindDirectHint, { agent })}</p>
      </section>
      {error && <p className="error small">{error}</p>}
    </div>
  );
}
