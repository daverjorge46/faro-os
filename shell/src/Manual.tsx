import { useMemo, useState } from 'react';
import { fill, lang, t } from './i18n.ts';
import { manualFor } from './manual.ts';
import { Markdown } from './markdown.tsx';

/**
 * The user manual, inside Faro: what the agent can do, how things show (the animated screen,
 * cards, videos), and what it cannot do. Sections open one by one; a search finds any word.
 */
export function ManualSection({ agentName }: { agentName: string }) {
  const sections = useMemo(() => manualFor(lang).map((s) => ({ ...s, title: fill(s.title, { agent: agentName }), body: fill(s.body, { agent: agentName }) })), [agentName]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string>('start');
  const words = query.trim().toLowerCase();
  const shown = words ? sections.filter((s) => `${s.title}\n${s.body}`.toLowerCase().includes(words)) : sections;
  return (
    <section className="manual">
      <p className="muted">{fill(t.manualIntro, { agent: agentName })}</p>
      <input type="search" className="manual-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.manualSearch} aria-label={t.manualSearch} />
      {shown.length === 0 && <p className="muted">{t.manualNothing}</p>}
      {shown.map((s) => (
        <details key={s.id} className="manual-part" open={!!words || open === s.id} onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && setOpen(s.id)}>
          <summary>
            <span className="manual-icon" aria-hidden="true">
              {s.icon}
            </span>
            {s.title}
          </summary>
          <div className="manual-body">
            <Markdown text={s.body} />
          </div>
        </details>
      ))}
    </section>
  );
}
