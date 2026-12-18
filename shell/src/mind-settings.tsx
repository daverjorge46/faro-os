import { useEffect, useRef, useState } from 'react';
import { Gateway } from './gateway.ts';
import { fill, t } from './i18n.ts';
import { setAgentModel } from './model-backup.ts';

interface Choice {
  value: string;
  label: string;
}

/**
 * "Brain and voice": what the agent thinks with (one model, for everything it does), what speaks in
 * calls (Gemini Live), and the direct questions that skip the agent. In plain words, in one place.
 */
export function MindSection({ agent, onVoice, onKeys }: { agent: string; onVoice?: () => void; onKeys?: () => void }) {
  const gateway = useRef<Gateway | null>(null);
  const [agentId, setAgentId] = useState('');
  const [model, setModel] = useState('');
  const [fallbacks, setFallbacks] = useState<string[]>([]);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = (gw: Gateway) => {
    void gw
      .request<{ defaultId?: string; agents?: Array<{ id: string; model?: { primary?: string; fallbacks?: string[] } }> }>('agents.list', {})
      .then((list) => {
        const mine = list.agents?.find((a) => a.id === list.defaultId) ?? list.agents?.[0];
        setAgentId(mine?.id ?? '');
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
          out.push({ value: `${String(m.provider ?? '')}/${String(m.id)}`, label: String(m.name ?? m.id) });
        }
        setChoices(out);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    const gw = new Gateway({ onStatus: () => undefined, onEvent: () => undefined, onReady: () => load(gw) });
    gateway.current = gw;
    gw.start();
    return () => gw.stop();
  }, []);

  const name = (value: string) => choices.find((c) => c.value === value)?.label ?? value.split('/')[1] ?? value;
  const change = async (value: string) => {
    const gw = gateway.current;
    if (!gw || !agentId || !value || value === model) return;
    setBusy(true);
    setError('');
    try {
      await setAgentModel((m, p, ms) => gw.request(m, p as Record<string, unknown>, ms), agentId, value, choices.map((c) => c.value));
      load(gw);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mind">
      <section className="mind-card">
        <h3>
          <span aria-hidden="true">🧠</span> {fill(t.mindThinkTitle, { agent })}
        </h3>
        <p className="mind-now">{model ? name(model) : t.loading}</p>
        <p className="muted">{fill(t.mindThinkHint, { agent })}</p>
        {choices.length > 0 && (
          <label className="mind-pick">
            <span>{t.mindChange}</span>
            <select value={model} disabled={busy} onChange={(e) => void change(e.target.value)}>
              {!choices.some((c) => c.value === model) && model && <option value={model}>{name(model)}</option>}
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {fallbacks.length > 0 && <p className="muted small">{fill(t.mindBackups, { list: fallbacks.map(name).join(' → ') })}</p>}
        {error && <p className="error small">{error}</p>}
        {onKeys && (
          <button type="button" className="link" onClick={onKeys}>
            {t.mindAccounts}
          </button>
        )}
      </section>

      <section className="mind-card">
        <h3>
          <span aria-hidden="true">🗣️</span> {t.mindVoiceTitle}
        </h3>
        <p className="mind-now">Gemini Live</p>
        <p className="muted">{fill(t.mindVoiceHint, { agent })}</p>
        {onVoice && (
          <button type="button" className="link" onClick={onVoice}>
            {t.mindVoiceChange}
          </button>
        )}
      </section>

      <section className="mind-card quiet">
        <h3>
          <span aria-hidden="true">⚡</span> {t.mindDirectTitle}
        </h3>
        <p className="muted">{fill(t.mindDirectHint, { agent })}</p>
      </section>
    </div>
  );
}
