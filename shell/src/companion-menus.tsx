import { useEffect, useId, useRef, useState } from 'react';
import { useFocusTrap, useLayer } from './layers.ts';
import type React from 'react';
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

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className="comp-close" onClick={onClose} aria-label={t.close}>
      <Icon name="close" size={18} soft />
    </button>
  );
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
export function PlayMenu({ onPick, onClose }: { onPick: (say: string) => void; onClose: () => void }) {
  return (
    <Sheet title={t.compPlayMenu} hint={t.compSheetHint} onClose={onClose}>
      <div className="comp-tiles">
        {playItems().map((item) => (
          <Tile key={item.say} item={item} onPick={onPick} />
        ))}
      </div>
    </Sheet>
  );
}

/**
 * One sheet over the animated screen: a stable head (title, one line of help, one ✕), content that
 * scrolls, and an optional foot. It is a layer: Escape and Back close it, the keyboard stays inside.
 */
function Sheet({ title, hint, onClose, foot, children }: { title: string; hint: string; onClose: () => void; foot?: React.ReactNode; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayer(true, onClose);
  useFocusTrap(box, true);
  return (
    <div ref={box} className="companion-sheet comp-menu comp-sheet" role="dialog" aria-labelledby={id} {...slideDownToClose(onClose)}>
      <span className="comp-grabber" aria-hidden="true" />
      <header className="comp-sheet-head">
        <div>
          <h2 id={id}>{title}</h2>
          <p>{hint}</p>
        </div>
        <CloseButton onClose={onClose} />
      </header>
      <div className="comp-sheet-body">{children}</div>
      {foot && <footer className="comp-sheet-foot">{foot}</footer>}
    </div>
  );
}

interface Job {
  id: string;
  name?: string;
  enabled?: boolean;
  description?: string;
  declarationKey?: string;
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
  onClose,
}: {
  agent: string;
  work: WorkItem[];
  request?: Request;
  /** 'on' / 'off' in Faro Phone; null elsewhere (no switch). */
  power: 'on' | 'off' | null;
  onPower: (on: boolean) => void;
  onPick: (say: string) => void;
  onClose: () => void;
}) {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  // A failed read is said as such, never shown as "no automations".
  const [jobsFailed, setJobsFailed] = useState(false);
  useEffect(() => {
    if (!request) return;
    request<{ jobs?: Job[] }>('cron.list', {}, 8000)
      // The owner's own automations: the engine's housekeeping (memory, dreams…) is not news to them.
      .then((r) => setJobs((r.jobs ?? []).filter((j) => j.enabled !== false && !/^\[managed-by=/.test(j.description ?? '') && !/^[a-z0-9-]+:/.test(j.declarationKey ?? ''))))
      .catch(() => setJobsFailed(true));
  }, [request]);
  const when = (ms?: number) => {
    if (!ms) return '';
    const date = new Date(ms);
    const today = new Date().toDateString() === date.toDateString();
    return `${today ? t.hubToday : date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })} ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  };
  const upcoming = (jobs ?? []).filter((j) => j.state?.nextRunAtMs).sort((a, b) => (a.state!.nextRunAtMs ?? 0) - (b.state!.nextRunAtMs ?? 0)).slice(0, 3);
  // Nothing at all to report (and the automations were really read): one line, not two empty boxes.
  const quiet = work.length === 0 && (!request || (!jobsFailed && jobs !== null && upcoming.length === 0));
  return (
    <Sheet
      title={t.compLabels.shortcuts}
      hint={t.compShortcutsHint}
      onClose={onClose}
      foot={
        power && (
          <button
            type="button"
            className={`comp-power-row${power === 'off' ? ' off' : ''}`}
            onClick={() => {
              if (power === 'on' && !confirm(fill(t.powerConfirm, { agent }))) return;
              onPower(power === 'off');
            }}
          >
            <Icon name="power" size={20} soft />
            {fill(power === 'off' ? t.powerTurnOn : t.powerTurnOff, { agent })}
          </button>
        )
      }
    >
      <div className="comp-list">
        {agentItems().map((item) => (
          <button key={item.say} type="button" className="comp-row" style={{ '--tile': item.color } as React.CSSProperties} onClick={() => onPick(item.say)}>
            <span className="comp-row-icon" aria-hidden="true">
              <Icon name={item.icon} size={22} soft />
            </span>
            <span className="comp-row-label">{item.label}</span>
          </button>
        ))}
      </div>
      <section className="comp-activity" aria-label={t.hubActivity}>
        {quiet ? (
          <p className="comp-hub-line quiet">{request ? t.hubAllQuiet : t.hubIdle}</p>
        ) : (
          <>
            {work.slice(0, 3).map((w, i) => (
              <p key={i} className="comp-hub-line working">
                <span className="comp-hub-tag">{t.hubNowTag}</span> {w.what || fill(t.compWorking, { agent })} <small>{Math.max(1, Math.round((Date.now() - w.since) / 60_000))} min</small>
              </p>
            ))}
            {request &&
              (jobsFailed ? (
                <p className="comp-hub-line failed">{t.hubJobsFailed}</p>
              ) : jobs === null ? (
                <p className="comp-hub-line quiet">{t.loading}</p>
              ) : upcoming.length ? (
                upcoming.map((j) => (
                  <p key={j.id} className="comp-hub-line">
                    <span className="comp-hub-tag">{t.hubNextTag}</span> {j.name ?? j.id} <small>{when(j.state?.nextRunAtMs)}</small>
                  </p>
                ))
              ) : (
                <p className="comp-hub-line quiet">{t.hubNoAutomations}</p>
              ))}
          </>
        )}
      </section>
    </Sheet>
  );
}

/** Each way of talking as a soft icon and a colour (the modes' own emoji stay for the written chat). */
export const MODE_LOOKS: Record<string, { icon: string; color: string }> = {
  assistant: { icon: 'robot', color: '#7fd3ff' },
  serious: { icon: 'briefcase', color: '#9fb4ff' },
  spicy: { icon: 'flame', color: '#ff7b5c' },
  unhinged: { icon: 'smile', color: '#ffd36e' },
  therapist: { icon: 'heart', color: '#ff8fc8' },
  conspiracy: { icon: 'ufo', color: '#7fe0a8' },
  motivation: { icon: 'rocket', color: '#ffb347' },
  storyteller: { icon: 'book', color: '#ffb86b' },
  tutor: { icon: 'globe', color: '#6fd6ff' },
  debate: { icon: 'scale', color: '#c99bff' },
  meditation: { icon: 'lotus', color: '#8fe3d0' },
  'kids-story': { icon: 'teddy', color: '#ffc68a' },
  'kids-trivia': { icon: 'trophy', color: '#ffe066' },
};

/**
 * Closing a sheet by sliding it down (as well as its ✕): touch handlers for the sheet. A slide of a
 * little more than a finger's width downwards, starting while the sheet is scrolled to its top.
 */
export function slideDownToClose(onClose: () => void) {
  let from: number | null = null;
  return {
    onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
      from = e.currentTarget.scrollTop <= 0 ? (e.touches[0]?.clientY ?? null) : null;
    },
    onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
      if (from === null) return;
      const dy = (e.touches[0]?.clientY ?? from) - from;
      e.currentTarget.style.transform = dy > 0 ? `translateY(${dy * 0.6}px)` : '';
      e.currentTarget.style.opacity = dy > 0 ? String(Math.max(0.4, 1 - dy / 400)) : '';
    },
    onTouchEnd: (e: React.TouchEvent<HTMLElement>) => {
      const dy = from === null ? 0 : (e.changedTouches[0]?.clientY ?? from) - from;
      from = null;
      e.currentTarget.style.transform = '';
      e.currentTarget.style.opacity = '';
      if (dy > 70) onClose();
    },
  };
}
