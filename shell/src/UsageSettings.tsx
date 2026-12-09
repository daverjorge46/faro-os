import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { fill, lang, t } from './i18n.ts';

interface Day {
  day: string;
  liveSeconds: number;
  handsTasks: number;
  handsSteps: number;
  agentAsks: number;
}
interface Limits {
  liveMinutesPerDay: number;
  handsTasksPerDay: number;
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`);
  return data;
}

/**
 * What Faro used each day, to see what it costs: minutes of realtime voice (Gemini, paid by the
 * minute), the phone's hands (tasks and their steps, each a call to a model), and requests to the
 * agent from the phone. With limits a day: past them, calls go on with the server's own voice and
 * the hands rest until tomorrow.
 */
export function UsageSection({ onError }: { onError: (error: unknown) => void }) {
  const [days, setDays] = useState<Day[] | null>(null);
  const [limits, setLimits] = useState<Limits>({ liveMinutesPerDay: 0, handsTasksPerDay: 0 });
  const [saved, setSaved] = useState('');
  const [done, setDone] = useState(false);
  useEffect(() => {
    call<{ days: Day[]; limits: Limits }>('GET', '/faro/api/usage')
      .then((r) => {
        setDays(r.days);
        setLimits(r.limits);
        setSaved(JSON.stringify(r.limits));
      })
      .catch(onError);
  }, [onError]);
  if (!days) return <p className="muted">{t.loading}</p>;
  const minutes = (s: number) => Math.round(s / 6) / 10;
  const total = days.slice(0, 30).reduce((sum, d) => sum + d.liveSeconds, 0);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    call<{ limits: Limits }>('PATCH', '/faro/api/usage/limits', limits)
      .then((r) => {
        setLimits(r.limits);
        setSaved(JSON.stringify(r.limits));
        setDone(true);
        window.setTimeout(() => setDone(false), 1500);
      })
      .catch(onError);
  };
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <section>
      <p className="muted small">{t.usageIntro}</p>
      {days.length === 0 ? (
        <p className="muted">{t.usageNone}</p>
      ) : (
        <>
          <p>{fill(t.usageMonth, { minutes: String(minutes(total)) })}</p>
          <table className="usage-table">
            <thead>
              <tr>
                <th>{t.usageDay}</th>
                <th>{t.usageVoice}</th>
                <th>{t.usageHands}</th>
                <th>{t.usageAsks}</th>
              </tr>
            </thead>
            <tbody>
              {days.slice(0, 14).map((d) => (
                <tr key={d.day}>
                  <td>{day(d.day)}</td>
                  <td>{minutes(d.liveSeconds)} min</td>
                  <td>{fill(t.usageHandsCell, { tasks: String(d.handsTasks), steps: String(d.handsSteps) })}</td>
                  <td>{d.agentAsks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <form className="settings" onSubmit={submit}>
        <h3>{t.usageLimits}</h3>
        <label>
          <span>{t.usageLimitVoice}</span>
          <input type="number" min={0} max={1440} value={limits.liveMinutesPerDay} onChange={(e) => setLimits({ ...limits, liveMinutesPerDay: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
        </label>
        <label>
          <span>{t.usageLimitHands}</span>
          <input type="number" min={0} max={1000} value={limits.handsTasksPerDay} onChange={(e) => setLimits({ ...limits, handsTasksPerDay: Math.max(0, Math.round(Number(e.target.value) || 0)) })} />
        </label>
        <p className="muted small">{t.usageLimitsNote}</p>
        <button className="button" type="submit" disabled={JSON.stringify(limits) === saved}>
          {done ? t.saved : t.save}
        </button>
      </form>
    </section>
  );
}
