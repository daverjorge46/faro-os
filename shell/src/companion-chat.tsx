import { useEffect, useRef, useState } from 'react';
import { splitMedia } from './chat-files.ts';
import { fill, t } from './i18n.ts';
import { Icon } from './Icons.tsx';
import { Markdown } from './markdown.tsx';

/**
 * The chat inside the animated screen: the face moves up and the conversation slides in below it,
 * to read what was said and write to the agent without leaving the Companion. The latest messages
 * only; the full chat (files, tools, history) stays in the normal view.
 */
export interface CompanionLine {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

export function CompanionChat({ agent, lines, working, live, onSend, onClose, onFull }: { agent: string; lines: CompanionLine[]; working: boolean; live: string; onSend: (text: string) => void; onClose: () => void; onFull: () => void }) {
  const [draft, setDraft] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const shown = lines
    .map((l) => ({ ...l, text: splitMedia(l.text).text.trim() }))
    .filter((l) => l.text)
    .slice(-30);
  // Always the newest at the bottom, in view.
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [shown.length, live, working]);
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft('');
  };
  return (
    <section className="companion-chat" aria-label={t.compChat}>
      <header>
        <strong>{agent}</strong>
        <button type="button" className="companion-chat-link" onClick={onFull}>
          {t.compChatFull}
        </button>
        <button type="button" className="companion-chat-close" onClick={onClose} aria-label={t.close}>
          <Icon name="close" size={20} />
        </button>
      </header>
      <div className="companion-chat-list" ref={list}>
        {shown.length === 0 && !live && <p className="companion-chat-empty">{fill(t.compChatEmpty, { agent })}</p>}
        {shown.map((l) => (
          <div key={l.id} className={`companion-chat-line ${l.role}`}>
            {l.role === 'assistant' ? <Markdown text={l.text} /> : l.text}
          </div>
        ))}
        {live && (
          <div className="companion-chat-line assistant live">
            <Markdown text={splitMedia(live).text} />
          </div>
        )}
        {working && !live && (
          <div className="companion-chat-line assistant typing" aria-label={fill(t.carThinking, { agent })}>
            <span />
            <span />
            <span />
          </div>
        )}
      </div>
      <form
        className="companion-chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !('ontouchstart' in window)) {
              e.preventDefault();
              send();
            }
          }}
          rows={1}
          placeholder={fill(t.compChatPlaceholder, { agent })}
          aria-label={fill(t.compChatPlaceholder, { agent })}
        />
        <button type="submit" disabled={!draft.trim()} aria-label={t.compChatSend}>
          <Icon name="up" size={20} />
        </button>
      </form>
    </section>
  );
}
