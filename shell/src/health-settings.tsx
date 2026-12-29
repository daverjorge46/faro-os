import { useEffect, useRef, useState } from 'react';
import { Gateway } from './gateway.ts';
import { fill, t } from './i18n.ts';
import { setAgentModel } from './model-backup.ts';

interface Check {
  id: string;
  ok: boolean;
  /** What it found, in plain words. */
  detail: string;
  /** What fixes it: a button here, or the menu where it is fixed. */
  fix?: { label: string; run?: () => Promise<void>; go?: string };
}

type Job = { id: string; name?: string; agentId?: string; enabled?: boolean; description?: string; declarationKey?: string; payload?: { kind?: string; model?: string }; state?: { lastRunStatus?: string; lastRunError?: string | null } };

/**
 * Menu → Health: what Faro checks by itself, each with what it found and what fixes it. The
 * settings are the one truth: the chat, the calls and the automations must think with the model
 * chosen in AI models; Google must answer; the call's voice must open; the phone must be there.
 */
export function HealthSection({ onGo }: { onGo: (section: string) => void }) {
  const gateway = useRef<Gateway | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const engineChecks = async (gw: Gateway): Promise<Check[]> => {
    const request = <T,>(m: string, p?: unknown, ms?: number) => gw.request<T>(m, p as Record<string, unknown>, ms);
    const out: Check[] = [];
    const agents = await request<{ defaultId?: string; agents?: Array<{ id: string; model?: { primary?: string; fallbacks?: string[] } }> }>('agents.list', {});
    const mine = agents.agents?.find((a) => a.id === agents.defaultId) ?? agents.agents?.[0];
    const model = mine?.model?.primary ?? '';
    const agentId = mine?.id ?? '';
    const fix = { label: t.hlApply, run: async () => void (await setAgentModel(request as never, agentId, model, [model, ...(mine?.model?.fallbacks ?? [])])) };
    // The chat and the calls.
    const sessions = await request<{ sessions?: Array<{ key?: string; model?: string; modelProvider?: string }> }>('sessions.list', { limit: 200 });
    const main = sessions.sessions?.find((x) => /^agent:[^:]+:main$/.test(String(x.key ?? '')));
    const mainModel = main?.modelProvider && main.model ? `${main.modelProvider}/${main.model}` : '';
    out.push({ id: 'model', ok: !mainModel || mainModel === model, detail: mainModel === model ? model : fill(t.hlModelOff, { now: mainModel, want: model }), ...(mainModel && mainModel !== model ? { fix } : {}) });
    // The automations: the same model, and their last run.
    const jobs = (await request<{ jobs?: Job[] }>('cron.list', {})).jobs ?? [];
    const own = jobs.filter((j) => j.payload?.kind === 'agentTurn' && !/^\[managed-by=/.test(j.description ?? '') && !/^[a-z0-9-]+:/.test(j.declarationKey ?? ''));
    const behind = own.filter((j) => (j.payload?.model ?? '').split('@')[0] !== model);
    const failed = jobs.filter((j) => j.enabled !== false && j.state?.lastRunStatus === 'error');
    out.push({ id: 'automations', ok: behind.length === 0, detail: behind.length ? fill(t.hlAutoBehind, { names: behind.map((j) => j.name ?? j.id).join(', ') }) : fill(t.hlAutoOk, { count: String(own.length) }), ...(behind.length ? { fix } : {}) });
    out.push({
      id: 'runs',
      ok: failed.length === 0,
      detail: failed.length ? failed.map((j) => `${j.name ?? j.id}: ${(j.state?.lastRunError ?? '').split('. ')[0]}`).join(' · ') : t.hlRunsOk,
    });
    return out;
  };

  const load = async (gw: Gateway | null) => {
    setError('');
    const server = await fetch('/faro/api/health')
      .then((r) => (r.ok ? (r.json() as Promise<{ checks?: Check[] }>) : Promise.reject(new Error(String(r.status)))))
      .then((b) => (Array.isArray(b.checks) ? b.checks : Promise.reject(new Error(t.hlNoAnswer))))
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        return [] as Check[];
      });
    const engine = gw ? await engineChecks(gw).catch((e: unknown) => [{ id: 'engine', ok: false, detail: e instanceof Error ? e.message : String(e) }] as Check[]) : [];
    const go: Record<string, string> = { google: 'connections', voice: 'mind', voiceToday: 'mind', familyAi: 'mind', phone: 'phones', update: 'update' };
    setChecks([...engine, ...server.map((c) => (c.ok || !go[c.id] ? c : { ...c, fix: { label: t.hlOpen, go: go[c.id] } }))]);
  };

  useEffect(() => {
    const gw = new Gateway({ onStatus: () => undefined, onEvent: () => undefined, onReady: () => void load(gw) });
    gateway.current = gw;
    gw.start();
    // Checked again every few minutes while it is open.
    const timer = window.setInterval(() => void load(gateway.current), 3 * 60_000);
    return () => {
      window.clearInterval(timer);
      gw.stop();
    };
  }, []);

  const names: Record<string, string> = {
    model: t.hlModel,
    automations: t.hlAutomations,
    runs: t.hlRuns,
    google: t.hlGoogle,
    voice: t.hlVoice,
    voiceToday: t.hlVoiceToday,
    familyAi: t.hlFamilyAi,
    phone: t.hlPhone,
    update: t.hlUpdate,
    disk: t.hlDisk,
    engine: t.hlEngine,
  };
  const details: Record<string, (d: string) => string> = {
    voiceToday: (d) => fill(t.hlVoiceTodayDetail, { count: d }),
    phone: (d) => d || t.hlPhoneNone,
  };
  const bad = checks?.filter((c) => !c.ok).length ?? 0;
  return (
    <div className="health">
      <p className="muted">{t.hlIntro}</p>
      {/* "Everything works" only when every check could run: a part that could not be read is not good news. */}
      {checks && <p className={bad || error ? 'conv-error' : 'muted'}>{bad ? fill(t.hlSomeBad, { count: String(bad) }) : error ? t.hlIncomplete : t.hlAllGood}</p>}
      {error && <p className="conv-error">{fill(t.hlServerFailed, { reason: error })}</p>}
      {!checks && <p className="muted">{t.loading}</p>}
      <ul className="health-list">
        {checks?.map((c) => (
          <li key={c.id} className={c.ok ? 'ok' : 'bad'}>
            <span className="health-mark" aria-hidden="true">
              {c.ok ? '✓' : '✕'}
            </span>
            <span>
              <strong>{names[c.id] ?? c.id}</strong>
              <span className="muted small">{(details[c.id] ?? ((d: string) => d))(c.detail)}</span>
            </span>
            {!c.ok && c.fix && (
              <button
                type="button"
                className="button"
                disabled={!!busy}
                onClick={() => {
                  if (c.fix?.go) return onGo(c.fix.go);
                  setBusy(c.id);
                  void c.fix
                    ?.run?.()
                    .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
                    .finally(() => {
                      setBusy('');
                      void load(gateway.current);
                    });
                }}
              >
                {busy === c.id ? t.loading : c.fix.label}
              </button>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="button" disabled={!!busy} onClick={() => void load(gateway.current)}>
        {t.hlCheckNow}
      </button>
    </div>
  );
}
