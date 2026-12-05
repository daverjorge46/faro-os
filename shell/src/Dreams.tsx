import { useContext, useEffect, useState } from 'react';
import { FileSourceContext } from './ChatFiles.tsx';
import type { FileSource } from './ChatFiles.tsx';
import { fill, lang, t } from './i18n.ts';
import { localDate, useTranslated } from './translate.ts';
import { Markdown } from './markdown.tsx';
import { dreamsOf } from './dreams.ts';
import type { Dream } from './dreams.ts';

interface DreamStatus {
  dreaming?: { enabled?: boolean; phases?: Record<string, { enabled?: boolean; nextRunAtMs?: number }> };
  promotedTotal?: number;
  shortTermCount?: number;
}

/** Which agent this conversation belongs to: named in the conversation's key, or the engine's default. */
export async function agentIdOf(source: FileSource): Promise<string> {
  const named = /^agent:([^:]+):/.exec(source.sessionKey())?.[1];
  if (named) return named;
  const list = await source.request<{ defaultId?: string }>('agents.list', {});
  return list.defaultId ?? 'main';
}

/**
 * The agent's dreams: at night its memory looks back over the days, keeps what
 * matters, and writes a short diary entry about it. Read-only here.
 */
export function Dreams({ agent }: { agent: string }) {
  const source = useContext(FileSourceContext);
  const [dreams, setDreams] = useState<Dream[] | null>(null);
  const [status, setStatus] = useState<DreamStatus | null>(null);
  const [shown, setShown] = useState(5);

  useEffect(() => {
    if (!source) return;
    let live = true;
    agentIdOf(source)
      .then((agentId) =>
        Promise.all([
          source.request<{ found?: boolean; content?: string }>('doctor.memory.dreamDiary', { agentId }).catch(() => ({ found: false, content: '' })),
          source.request<DreamStatus>('doctor.memory.status', { agentId }).catch(() => null),
        ]),
      )
      .then(([diary, state]) => {
        if (!live) return;
        setDreams(diary.found && diary.content ? dreamsOf(diary.content) : []);
        setStatus(state);
      })
      .catch(() => live && setDreams([]));
    return () => {
      live = false;
    };
  }, [source]);

  const next = Object.values(status?.dreaming?.phases ?? {})
    .map((phase) => (phase.enabled ? phase.nextRunAtMs : undefined))
    .filter((at): at is number => typeof at === 'number')
    .sort((a, b) => a - b)[0];
  const asleep = status?.dreaming?.enabled === false;
  const shownDreams = dreams?.slice(0, shown) ?? [];
  const bodies = useTranslated(shownDreams.map((dream) => dream.body));

  return (
    <>
      <p className="muted small">
        {asleep
          ? fill(t.dreamsOff, { agent })
          : next
            ? fill(t.dreamsNext, { agent, when: new Date(next).toLocaleString(lang, { weekday: 'long', hour: '2-digit', minute: '2-digit' }) })
            : fill(t.dreamsIntro, { agent })}
      </p>
      {dreams === null && <p className="muted">{t.loading}</p>}
      {dreams?.length === 0 && <p className="muted">{fill(t.dreamsNone, { agent })}</p>}
      <div className="dreams">
        {shownDreams.map((dream, index) => (
          <article key={`${dream.when}${index}`} className="dream">
            {dream.when && <p className="dream-when">{localDate(dream.when)}</p>}
            <div className="dream-body">
              <Markdown text={bodies[index] ?? dream.body} />
            </div>
          </article>
        ))}
      </div>
      {dreams && dreams.length > shown && (
        <button type="button" className="plan-ask" onClick={() => setShown(shown + 10)}>
          {t.dreamsMore}
        </button>
      )}
    </>
  );
}
