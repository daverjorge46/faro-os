import { useEffect, useState } from 'react';
import { Icon } from './Icons.tsx';
import { fill, t } from './i18n.ts';

/**
 * The animated screen's two menus, so the owner rarely has to leave it:
 * - Play: stories, songs, games, learning (for children and anyone who wants to play).
 * - The agent's own things: what it is working on, its automations, the shortcuts of every day
 *   (mail, the calendar, a reminder, the weather…) and its on/off switch.
 * Each option is a soft icon on a tile of its own colour; a touch sends its request to the agent.
 */

export interface MenuItem {
  icon: string;
  label: string;
  say: string;
  color: string;
}

export function playItems(): MenuItem[] {
  return [
    { icon: 'book', label: t.compStory, say: t.compStorySay, color: '#ffb86b' },
    { icon: 'music', label: t.compSing, say: t.compSingSay, color: '#c99bff' },
    { icon: 'dice', label: t.compPlay, say: t.compPlaySay, color: '#ff8a8a' },
    { icon: 'pencil', label: t.compLearn, say: t.compLearnSay, color: '#7fd3ff' },
    { icon: 'palette', label: t.compShapes, say: t.compShapesSay, color: '#ffd36e' },
    { icon: 'paw', label: t.compAnimals, say: t.compAnimalsSay, color: '#7fe0a8' },
    { icon: 'headphones', label: t.compMusic, say: t.compMusicSay, color: '#ff8fc8' },
    { icon: 'question', label: t.compHelp, say: t.compHelpSay, color: '#9fb4ff' },
  ];
}

export function agentItems(): MenuItem[] {
  return [
    { icon: 'calendar', label: t.compToday, say: t.compTodaySay, color: '#7fd3ff' },
    { icon: 'mail', label: t.hubMail, say: t.hubMailSay, color: '#ffb86b' },
    { icon: 'bell', label: t.hubRemind, say: t.hubRemindSay, color: '#ffd36e' },
    { icon: 'checklist', label: t.hubTasks, say: t.hubTasksSay, color: '#7fe0a8' },
    { icon: 'weather', label: t.hubWeather, say: t.hubWeatherSay, color: '#9fd8ff' },
    { icon: 'news', label: t.hubNews, say: t.hubNewsSay, color: '#c9d3e6' },
    { icon: 'whatsapp', label: t.hubMessages, say: t.hubMessagesSay, color: '#5fe08a' },
    { icon: 'headphones', label: t.compMusic, say: t.compMusicSay, color: '#ff8fc8' },
  ];
}

function Tile({ item, onPick }: { item: MenuItem; onPick: (say: string) => void }) {
  return (
    <button type="button" className="comp-tile" style={{ '--tile': item.color } as React.CSSProperties} onClick={() => onPick(item.say)}>
      <span className="comp-tile-icon">
        <Icon name={item.icon} size={26} soft />
      </span>
      <span className="comp-tile-label">{item.label}</span>
    </button>
  );
}

/** Stories, songs, games and learning. */
export function PlayMenu({ onPick }: { onPick: (say: string) => void }) {
  return (
    <div className="companion-sheet comp-menu" role="menu" aria-label={t.compPlayMenu}>
      <p className="comp-menu-title">{t.compPlayMenu}</p>
      <div className="comp-tiles">
        {playItems().map((item) => (
          <Tile key={item.say} item={item} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

interface Job {
  id: string;
  name?: string;
  enabled?: boolean;
  state?: { nextRunAtMs?: number };
}

export interface WorkItem {
  what: string;
  since: number;
  kind: string;
}

type Request = <T>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;

/** The agent's own things: its work now, its automations, everyday shortcuts and its switch. */
export function AgentMenu({
  agent,
  work,
  request,
  power,
  onPower,
  onPick,
}: {
  agent: string;
  work: WorkItem[];
  request?: Request;
  /** 'on' / 'off' in Faro Phone; null elsewhere (no switch). */
  power: 'on' | 'off' | null;
  onPower: (on: boolean) => void;
  onPick: (say: string) => void;
}) {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  useEffect(() => {
    if (!request) return;
    request<{ jobs?: Job[] }>('cron.list', {}, 8000)
      .then((r) => setJobs((r.jobs ?? []).filter((j) => j.enabled !== false)))
      .catch(() => setJobs([]));
  }, [request]);
  const when = (ms?: number) => {
    if (!ms) return '';
    const date = new Date(ms);
    const today = new Date().toDateString() === date.toDateString();
    return `${today ? t.hubToday : date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })} ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  };
  const upcoming = (jobs ?? []).filter((j) => j.state?.nextRunAtMs).sort((a, b) => (a.state!.nextRunAtMs ?? 0) - (b.state!.nextRunAtMs ?? 0)).slice(0, 3);
  return (
    <div className="companion-sheet comp-menu comp-hub" role="menu" aria-label={agent}>
      <div className="comp-hub-head">
        <p className="comp-menu-title">{agent}</p>
        {power && (
          <button
            type="button"
            className={`comp-power${power === 'off' ? ' off' : ''}`}
            onClick={() => {
              if (power === 'on' && !confirm(fill(t.powerConfirm, { agent }))) return;
              onPower(power === 'off');
            }}
          >
            <Icon name="power" size={20} soft />
            {fill(power === 'off' ? t.powerTurnOn : t.powerTurnOff, { agent })}
          </button>
        )}
      </div>
      <section className="comp-hub-now">
        <h3>
          <Icon name="bolt" size={16} soft /> {t.hubNow}
        </h3>
        {work.length ? (
          work.slice(0, 3).map((w, i) => (
            <p key={i} className="comp-hub-line working">
              {w.what || fill(t.compWorking, { agent })} <small>{Math.max(1, Math.round((Date.now() - w.since) / 60_000))} min</small>
            </p>
          ))
        ) : (
          <p className="comp-hub-line quiet">{t.hubIdle}</p>
        )}
        {request && (
          <>
            <h3>
              <Icon name="clock" size={16} soft /> {t.hubAutomations}
            </h3>
            {jobs === null ? (
              <p className="comp-hub-line quiet">…</p>
            ) : upcoming.length ? (
              upcoming.map((j) => (
                <p key={j.id} className="comp-hub-line">
                  {j.name ?? j.id} <small>{when(j.state?.nextRunAtMs)}</small>
                </p>
              ))
            ) : (
              <p className="comp-hub-line quiet">{t.hubNoAutomations}</p>
            )}
          </>
        )}
      </section>
      <div className="comp-tiles">
        {agentItems().map((item) => (
          <Tile key={item.say} item={item} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}
