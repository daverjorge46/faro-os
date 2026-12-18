import { splitMedia } from './chat-files.ts';
import type { ChatMessage } from './chat-state.ts';
import { FileCards } from './ChatFiles.tsx';
import { fill, t } from './i18n.ts';
import { Icon } from './Icons.tsx';
import { Markdown } from './markdown.tsx';

/** Whether an answer holds something to look at: a picture, a file, a link or a table. */
export function hasSomethingToSee(message: ChatMessage | undefined): boolean {
  if (!message || message.role !== 'assistant') return false;
  const produced = splitMedia(message.text);
  if (produced.files.length > 0 || (message.media?.length ?? 0) > 0) return true;
  return /!\[[^\]]*\]\(|\]\((https?:|#)|https?:\/\/\S|^\s*\|.*\|\s*$/m.test(produced.text);
}

/**
 * Over the Companion (the animated screen): the answer as the chat shows it (pictures, documents,
 * links, tables), with one big button back. Those views only speak and show a few words, so
 * without this the person would not know where to look for what they asked for.
 */
export function ModeResult({ message, agent, onClose }: { message: ChatMessage; agent: string; onClose: () => void }) {
  const produced = splitMedia(message.text);
  return (
    <div className="mode-result" role="dialog" aria-modal="true" aria-label={fill(t.modeResultTitle, { agent })}>
      <header className="mode-result-head">
        <h2>{fill(t.modeResultTitle, { agent })}</h2>
      </header>
      <div className="mode-result-body chat-row agent">
        {produced.text && <Markdown text={produced.text} />}
        <FileCards paths={produced.files} media={message.media} />
      </div>
      <button type="button" className="mode-result-back" onClick={onClose}>
        <Icon name="back" size={28} /> {t.modeResultBack}
      </button>
    </div>
  );
}
