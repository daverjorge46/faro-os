import { useEffect, useState } from 'react';
import { fill, t } from './i18n.ts';

/**
 * The family AI: YoYoClaw's own AI for people it lets use Faro free (DeepSeek or Gemini to think, Gemini for
 * the voice of calls). Shown in the setup and in Menu → AI models whenever this Faro has it, with
 * whether it is in use, ready, still being prepared or failing, and the way back to it after the
 * owner chose an account of their own. Nothing is shown on a Faro without it.
 */
interface HouseState {
  provider: string;
  model: string;
  voice: boolean;
  status: 'none' | 'pending' | 'ready' | 'error';
  error: string;
}

export function useFamilyAi(): [HouseState | null, () => void] {
  const [state, setState] = useState<HouseState | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let stop = false;
    let timer = 0;
    const load = () =>
      fetch('/faro/api/house-ai')
        .then((r) => (r.ok ? (r.json() as Promise<HouseState>) : null))
        .then((s) => {
          if (stop) return;
          setState(s);
          // Still being handed to the engine (it may be starting): asked again shortly.
          if (s?.status === 'pending') timer = window.setTimeout(load, 5000);
        })
        .catch(() => undefined);
    void load();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [tick]);
  return [state, () => setTick((n) => n + 1)];
}

/** "deepseek/deepseek-v4-flash" → "DeepSeek V4 Flash". */
export function familyModelLabel(model: string): string {
  const id = model.split('/').pop() ?? model;
  return id
    .split('-')
    .map((w) => (w === 'deepseek' ? 'DeepSeek' : /^v\d/.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

export function FamilyAiCard({ agent, currentModel, onUsed }: { agent: string; currentModel?: string; onUsed?: () => void }) {
  const [state, reload] = useFamilyAi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!state?.provider && !state?.voice) return null;
  const label = state.model ? familyModelLabel(state.model) : '';
  const inUse = !!state.model && currentModel === state.model;
  const use = () => {
    setBusy(true);
    setError('');
    fetch('/faro/api/house-ai/use', { method: 'POST' })
      .then(async (r) => {
        if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || String(r.status));
        reload();
        onUsed?.();
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return (
    <section className="family-ai">
      <strong>{t.familyAiTitle}</strong>
      <p className="muted small">
        {state.model && fill(t.familyAiThinks, { agent, model: label })} {state.voice && t.familyAiVoice} {t.familyAiNothing}
      </p>
      {state.status === 'pending' && !busy && <p className="muted small">{t.familyAiPreparing}</p>}
      {busy && <p className="muted small">{t.familyAiApplying}</p>}
      {state.status === 'error' && <p className="conv-error">{fill(t.familyAiFailed, { error: state.error })}</p>}
      {error && <p className="conv-error">{error}</p>}
      {inUse && state.status === 'ready' ? (
        <p className="family-ai-on">✓ {t.familyAiInUse}</p>
      ) : (
        state.model && (
          // Never a dead end while it is being prepared: a tap applies it now (or says why it cannot).
          <button type="button" className="button primary" onClick={use} disabled={busy}>
            {state.status === 'error' ? t.familyAiRetry : t.familyAiUse}
          </button>
        )
      )}
      <p className="muted small">{t.familyAiSwitch}</p>
    </section>
  );
}
