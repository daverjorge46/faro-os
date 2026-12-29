import { useContext, useEffect, useState } from 'react';
import { FileSourceContext } from './ChatFiles.tsx';
import { fill, t, lang } from './i18n.ts';

/** What the agent keeps in `faro/mail.json` after it checks the owner's mailboxes. */
interface MailMessage {
  id: string;
  account?: string;
  from?: string;
  subject?: string;
  date?: number;
  summary?: string;
  unread?: boolean;
  important?: boolean;
}

interface MailFile {
  updatedAt?: number;
  messages?: MailMessage[];
}

const MAIL_FILE = 'faro/mail.json';

const when = (at: number) => {
  const date = new Date(at);
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
};

/**
 * The owner's mail as the agent last read it: Faro does not hold the mailboxes,
 * the agent does, and leaves here what it found. Anything to do with a message
 * goes back to the agent in the conversation.
 */
export function Mail({ agent, onAsk }: { agent: string; onAsk: (prompt: string) => void }) {
  const source = useContext(FileSourceContext);
  const [mail, setMail] = useState<MailFile | null>(null);
  const [open, setOpen] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!source) return;
    source
      .request<{ file?: { content?: string; missing?: boolean } }>('sessions.files.get', { sessionKey: source.sessionKey(), path: MAIL_FILE })
      .then((r) => {
        if (!r.file?.content || r.file.missing) return setMail({});
        try {
          setMail(JSON.parse(r.file.content) as MailFile);
        } catch {
          setError(`${MAIL_FILE}: JSON`);
          setMail({});
        }
      })
      .catch(() => setMail({}));
  }, [source]);

  const messages = [...(mail?.messages ?? [])].sort((a, b) => Number(!!b.important) - Number(!!a.important) || (b.date ?? 0) - (a.date ?? 0));
  const label = (m: MailMessage) => `"${m.subject ?? ''}"${m.from ? ` (${m.from})` : ''}`;

  return (
    <>
      {error && <p className="conv-error">{error}</p>}
      <p className="muted small">{mail?.updatedAt ? fill(t.mailUpdated, { when: when(mail.updatedAt) }) : mail ? fill(t.mailNever, { agent }) : t.loading}</p>
      <button type="button" className="plan-ask" onClick={() => onAsk(t.mailCheckPrompt)}>
        {fill(t.mailCheck, { agent })}
      </button>
      <ul className="agent-list">
        {messages.map((m) => (
          <li key={m.id} className={m.unread ? 'mail-unread' : ''}>
            <div>
              <button type="button" className="mail-toggle" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? '' : m.id)}>
                <strong>
                  {m.important ? '★ ' : ''}
                  {m.subject || t.mailNoSubject}
                </strong>
                <span className="muted small">{[m.from, m.date ? when(m.date) : '', m.account].filter(Boolean).join(' · ')}</span>
                {m.summary && <span className="small">{m.summary}</span>}
              </button>
              {open === m.id && (
                <div className="mail-actions">
                  <button type="button" className="agent-run" onClick={() => onAsk(fill(t.mailReplyPrompt, { mail: label(m) }))}>
                    {t.mailReply}
                  </button>
                  <button type="button" className="agent-run" onClick={() => onAsk(fill(t.mailMorePrompt, { mail: label(m) }))}>
                    {t.mailMore}
                  </button>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
