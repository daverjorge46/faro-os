import { useEffect, useRef } from 'react';
import { readable } from './care.ts';
import type { TurnResult } from './companion-result.ts';
import { FileCards } from './ChatFiles.tsx';
import { fill, t } from './i18n.ts';
import { Icon } from './Icons.tsx';

/**
 * What the agent made (a picture, several, a song, a film, a document) on the Companion, between
 * its face (made small) and its buttons, which stay where they are. A picture opens big with the
 * chat's own viewer; sound and film wait for a tap (nothing plays by itself). Closing it leaves
 * the face as it was; the result stays in the chat and behind the small "See result" button.
 */
export function CompanionResultPanel({ result, agent, onClose, onChat }: { result: TurnResult; agent: string; onClose: () => void; onChat: () => void }) {
  const text = readable(result.text);
  const count = result.media.length + result.files.length;
  const panel = useRef<HTMLDivElement>(null);
  // A new result starts at its top (the words, then the first picture).
  useEffect(() => {
    panel.current?.scrollTo?.({ top: 0 });
  }, [result.key]);
  return (
    <section className="companion-result" aria-label={fill(t.compResultTitle, { agent })}>
      {/* The words and the files scroll; the two buttons below them always stay in sight. */}
      <div className="companion-result-scroll" ref={panel}>
        {/* What was asked for first, so it is in sight on a small phone too; the words follow. */}
        <div className={`companion-result-files${count > 1 ? ' many' : ''}`} tabIndex={count > 1 ? 0 : undefined} role="group" aria-label={fill(t.compResultCount, { n: String(count) })}>
          <FileCards paths={result.files} media={result.media} />
        </div>
        {count > 1 && <p className="companion-result-count">{fill(t.compResultCount, { n: String(count) })}</p>}
        {text && <p className="companion-result-text">{text}</p>}
      </div>
      <div className="companion-result-actions">
        <button type="button" onClick={onChat}>
          <Icon name="messages" size={20} soft /> {t.compResultChat}
        </button>
        <button type="button" onClick={onClose}>
          <Icon name="close" size={20} /> {t.close}
        </button>
      </div>
    </section>
  );
}

/** The result closed: a small button to see it again (until something new comes). */
export function CompanionResultReopen({ result, onOpen }: { result: TurnResult; onOpen: () => void }) {
  return (
    <button type="button" className="companion-result-reopen" onClick={onOpen}>
      <Icon name={result.pictures > 0 ? 'photos' : 'library'} size={20} soft /> {t.compResultOpen}
    </button>
  );
}
