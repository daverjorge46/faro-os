import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusTrap, useLayer } from './layers.ts';
import { fill, t, lang, errorText } from './i18n.ts';

type Request = <T>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;

export interface Conversation {
  key: string;
  /** The engine wants this back when a conversation is archived or restored. */
  sessionId: string;
  title: string;
  updatedAt: number;
  isMain: boolean;
  pinned: boolean;
  archived: boolean;
}

/** The name a conversation is shown by: the one it was given, else what the engine calls it. */
export function conversationTitle(entry: Record<string, unknown>): string {
  if (entry.isMain === true) return t.convMain;
  for (const value of [entry.label, entry.displayName, entry.derivedTitle]) if (typeof value === 'string' && value.trim()) return value.trim();
  const key = String(entry.key ?? '');
  if (key.includes(':openai-user:')) return t.convBox;
  // No name yet: when it started (it can be renamed).
  const at = typeof entry.createdAt === 'number' ? entry.createdAt : typeof entry.updatedAt === 'number' ? entry.updatedAt : 0;
  if (at) return fill(t.convStarted, { when: new Date(at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) });
  return t.convUntitled;
}

/** The owner's own conversations: not the agent's automations, helpers or background work. */
function fromEntries(entries: Array<Record<string, unknown>>): Conversation[] {
  return entries
    .filter((s) => typeof s.key === 'string' && s.isBackground !== true && s.classification !== 'cron' && s.classification !== 'subagent')
    .map((s) => ({
      key: s.key as string,
      sessionId: typeof s.sessionId === 'string' ? s.sessionId : '',
      title: conversationTitle(s),
      updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : 0,
      isMain: s.isMain === true,
      pinned: s.pinned === true,
      archived: s.archived === true,
    }))
    .sort((a, b) => Number(b.isMain) - Number(a.isMain) || Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
}

function when(at: number): string {
  if (!at) return '';
  const date = new Date(at);
  const today = new Date().toDateString() === date.toDateString();
  return today ? date.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : date.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
}

interface Props {
  request: Request;
  activeKey: string;
  onPick(key: string): void;
  /** The conversation being read was archived or deleted: go back to the main one. */
  onGone(): void;
  onRenamed(): void;
  onClose(): void;
}

export function Conversations({ request, activeKey, onPick, onGone, onRenamed, onClose }: Props) {
  // A layer: Escape closes it, and the keyboard stays inside until it closes.
  const box = useRef<HTMLDivElement>(null);
  useLayer(true, onClose);
  useFocusTrap(box, true);
  const [list, setList] = useState<Conversation[] | null>(null);
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState('');
  const [renaming, setRenaming] = useState('');
  const [name, setName] = useState('');
  const [confirming, setConfirming] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    request<{ sessions?: Array<Record<string, unknown>> }>('sessions.list', { limit: 200, ...(archived ? { archived: true } : {}) })
      .then((result) => setList(fromEntries(result.sessions ?? []).filter((c) => c.archived === archived)))
      .catch((e: unknown) => setError(errorText(e)));
  }, [request, archived]);
  useEffect(load, [load]);

  const act = (work: Promise<unknown>, after?: () => void) => {
    setError('');
    work
      .then(() => {
        setOpen('');
        setRenaming('');
        setConfirming('');
        after?.();
        load();
      })
      .catch((e: unknown) => setError(errorText(e)));
  };

  const create = () => {
    setError('');
    request<{ key?: string }>('sessions.create', {})
      .then((made) => (made.key ? onPick(made.key) : load()))
      .catch((e: unknown) => setError(errorText(e)));
  };
  const patch = (c: Conversation, change: Record<string, unknown>, lifecycle = false) => request('sessions.patch', { key: c.key, ...change, ...(lifecycle && c.sessionId ? { expectedSessionId: c.sessionId } : {}) });

  return (
    <div ref={box} className="conv" role="dialog" aria-modal="true" aria-label={t.convTitle}>
      <button type="button" className="conv-shade" onClick={onClose} aria-label={t.viewerClose} />
      <aside className="conv-panel">
        <header className="conv-head">
          <strong>{archived ? t.convArchived : t.convTitle}</strong>
          <button type="button" className="conv-close" onClick={onClose} aria-label={t.viewerClose}>
            ×
          </button>
        </header>
        {!archived && (
          <button type="button" className="conv-new" onClick={create}>
            + {t.convNew}
          </button>
        )}
        {error && <p className="conv-error">{error}</p>}
        <ul className="conv-list">
          {list === null && <li className="muted conv-note">{t.loading}</li>}
          {list?.length === 0 && <li className="muted conv-note">{archived ? t.convNoArchived : t.convNone}</li>}
          {list?.map((c) => (
            <li key={c.key} className={c.key === activeKey ? 'active' : ''}>
              {renaming === c.key ? (
                <form
                  className="conv-rename"
                  onSubmit={(event) => {
                    event.preventDefault();
                    act(patch(c, { label: name.trim() || null }), onRenamed);
                  }}
                >
                  <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} aria-label={t.convRename} />
                  <button type="submit">{t.convSave}</button>
                </form>
              ) : (
                <div className="conv-row">
                  <button type="button" className="conv-pick" onClick={() => onPick(c.key)}>
                    <span className="conv-name">
                      {c.pinned && <span aria-hidden="true">★ </span>}
                      {c.title}
                    </span>
                    <span className="conv-when">{when(c.updatedAt)}</span>
                  </button>
                  <button type="button" className="conv-more" onClick={() => (setOpen(open === c.key ? '' : c.key), setConfirming(''))} aria-label={fill(t.convActions, { name: c.title })} aria-expanded={open === c.key}>
                    ⋯
                  </button>
                </div>
              )}
              {open === c.key && renaming !== c.key && (
                <div className="conv-actions">
                  {!c.isMain && (
                    <button type="button" onClick={() => (setRenaming(c.key), setName(c.title))}>
                      {t.convRename}
                    </button>
                  )}
                  {!c.archived && (
                    <button type="button" onClick={() => act(patch(c, { pinned: !c.pinned }))}>
                      {c.pinned ? t.convUnpin : t.convPin}
                    </button>
                  )}
                  {!c.isMain && (
                    <button type="button" onClick={() => act(patch(c, { archived: !c.archived }, true), c.key === activeKey && !c.archived ? onGone : undefined)}>
                      {c.archived ? t.convRestore : t.convArchive}
                    </button>
                  )}
                  {!c.isMain &&
                    (confirming === c.key ? (
                      <button type="button" className="danger" onClick={() => act(request('sessions.delete', { key: c.key }), c.key === activeKey ? onGone : undefined)}>
                        {t.convDeleteSure}
                      </button>
                    ) : (
                      <button type="button" className="danger" onClick={() => setConfirming(c.key)}>
                        {t.convDelete}
                      </button>
                    ))}
                  {c.isMain && <span className="muted small">{t.convMainNote}</span>}
                </div>
              )}
            </li>
          ))}
        </ul>
        <button type="button" className="conv-toggle" onClick={() => (setArchived(!archived), setList(null), setOpen(''))}>
          {archived ? t.convBack : t.convShowArchived}
        </button>
      </aside>
    </div>
  );
}
