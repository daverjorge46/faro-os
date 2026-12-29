import { useBack } from './back.ts';
import { useFocusTrap, useLayer } from './layers.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { addDocument, documentUrl, enableDocumentsFingerprint, listDocuments, lockDocuments, removeDocument, unlockDocuments, updateDocument } from './api.ts';
import type { DocCategory, DocEntry, DocFingerprint } from './api.ts';
import { fill, t, errorText } from './i18n.ts';
import { Icon } from './Icons.tsx';
import { Viewer } from './Viewer.tsx';
import type { Viewable } from './Viewer.tsx';

const CATEGORIES: Array<{ id: DocCategory; icon: string; color: string }> = [
  { id: 'id', icon: 'id', color: '#7aa7ff' },
  { id: 'driving', icon: 'driving', color: '#5fd3a0' },
  { id: 'insurance', icon: 'shield', color: '#ffb547' },
  { id: 'health', icon: 'health', color: '#ff8a9a' },
  { id: 'car', icon: 'car', color: '#8fd3ff' },
  { id: 'home', icon: 'home', color: '#c9a8ff' },
  { id: 'bills', icon: 'receipt', color: '#ffd38a' },
  { id: 'other', icon: 'file', color: '#c3cadb' },
];
const categoryOf = (id: DocCategory) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1]!;

/** Days until it expires (negative once it has). */
const daysLeft = (expires: string | null) => (expires ? Math.floor((Date.parse(`${expires}T23:59:59`) - Date.now()) / 86_400_000) : null);

interface Draft {
  file: File;
  title: string;
  category: DocCategory;
  expires: string;
  replaces?: string;
}

/**
 * The owner's important papers, like a wallet: ID, driving licence, insurance, health card…
 * Kept sealed on their own server; opened to be shown (at an office, a pharmacy, after an
 * accident) once the owner confirms with the fingerprint or PIN of this device. The agent can
 * hand in new copies (from email, for instance) but never reads them.
 */
export function Documents({ agent, onClose, onAsk }: { agent: string; onClose: () => void; onAsk?: (text: string) => void }) {
  const [docs, setDocs] = useState<DocEntry[] | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [fingerprint, setFingerprint] = useState<DocFingerprint>('device');
  /** Shown when this phone still has to turn on its fingerprint for the documents. */
  const [needsKey, setNeedsKey] = useState(false);
  const [filter, setFilter] = useState<DocCategory | 'all'>('all');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showing, setShowing] = useState<Viewable | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<DocEntry | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const close = () => {
    if (busy) return;
    if (editing) setEditing(null);
    else if (draft) setDraft(null);
    else onClose();
  };
  useBack(true, close);
  useLayer(true, close);
  useFocusTrap(box, true);
  useFocusTrap(sheet, !!draft || !!editing);
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | undefined>(undefined);

  const load = useCallback(() => {
    listDocuments()
      .then(({ documents, unlocked: open, fingerprint: how }) => {
        setDocs(documents);
        setUnlocked(open);
        setFingerprint(how ?? 'device');
        setNeedsKey(how === 'none');
      })
      .catch((e: unknown) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    load();
    // The vault closes again when this screen does.
    return () => void lockDocuments().catch(() => undefined);
  }, [load]);

  const inPhoneApp = typeof window !== 'undefined' && 'FaroPhone' in window;

  /** Turns on this phone's fingerprint for the documents, which also opens them. */
  const enableKey = async (): Promise<boolean> => {
    setError('');
    if (!inPhoneApp) {
      setError(t.docsKeyPhoneOnly);
      return false;
    }
    setBusy(true);
    try {
      await enableDocumentsFingerprint();
      setNeedsKey(false);
      setFingerprint('ready');
      setUnlocked(true);
      return true;
    } catch (e) {
      setError(e instanceof Error && e.name !== 'NotAllowedError' ? errorText(e) : t.docsUnlockFailed);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const unlock = async (): Promise<boolean> => {
    if (unlocked) return true;
    setError('');
    if (fingerprint === 'none') return enableKey();
    try {
      await unlockDocuments();
      setUnlocked(true);
      return true;
    } catch (e) {
      // The key lives on another phone (or was never made here): offer to make it on this one.
      if (fingerprint === 'ready' && e instanceof Error && /not registered here/i.test(e.message)) setNeedsKey(true);
      setError(e instanceof Error && e.name !== 'NotAllowedError' ? errorText(e) : t.docsUnlockFailed);
      return false;
    }
  };

  const show = async (doc: DocEntry) => {
    if (!(await unlock())) return;
    setShowing({ name: doc.title, mime: doc.mime, url: () => documentUrl(doc.id) });
  };

  const picked = (list: FileList | null) => {
    const file = list?.[0];
    if (camera.current) camera.current.value = '';
    if (picker.current) picker.current.value = '';
    if (!file) return;
    const replaces = replacing.current;
    replacing.current = undefined;
    const old = replaces ? docs?.find((d) => d.id === replaces) : undefined;
    setDraft({
      file,
      title: old?.title ?? '',
      category: old?.category ?? (filter === 'all' ? 'id' : filter),
      expires: old?.expires ?? '',
      replaces,
    });
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError('');
    try {
      await addDocument(draft.file, { title: draft.title.trim() || t.docsCategories[draft.category], category: draft.category, expires: draft.expires || undefined, replaces: draft.replaces });
      if (draft.replaces && draft.expires) await updateDocument(draft.replaces, { expires: draft.expires });
      setDraft(null);
      load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      await updateDocument(editing.id, { title: editing.title, category: editing.category, expires: editing.expires || null });
      setEditing(null);
      load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (doc: DocEntry) => {
    if (!confirm(fill(t.docsRemoveConfirm, { name: doc.title }))) return;
    if (!(await unlock())) return;
    try {
      await removeDocument(doc.id);
      setEditing(null);
      load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const shown = (docs ?? []).filter((d) => filter === 'all' || d.category === filter);
  const used = new Set((docs ?? []).map((d) => d.category));

  return (
    <div ref={box} className="docs" role="dialog" aria-modal="true" aria-label={t.docsTitle}>
      <header className="docs-head">
        <div>
          <h2>{t.docsTitle}</h2>
          <p className="docs-state">
            <Icon name={unlocked ? 'unlock' : 'lock'} size={16} /> {unlocked ? t.docsUnlocked : t.docsLocked}
          </p>
        </div>
        <button type="button" className="docs-close" onClick={close} disabled={busy} aria-label={t.viewerClose}>
          <Icon name="close" size={26} />
        </button>
      </header>

      <div className="docs-filters" role="group" aria-label={t.docsTitle}>
        <button type="button" aria-pressed={filter === 'all'} className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>
          {t.docsAll}
        </button>
        {CATEGORIES.filter((c) => used.has(c.id) || filter === c.id).map((c) => (
          <button key={c.id} type="button" aria-pressed={filter === c.id} className={filter === c.id ? 'on' : ''} onClick={() => setFilter(c.id)}>
            {t.docsCategories[c.id]}
          </button>
        ))}
      </div>

      {docs && !unlocked && (
        <div className="docs-unlock">
          {needsKey ? (
            <>
              <p>{inPhoneApp ? t.docsKeyLead : t.docsKeyPhoneOnly}</p>
              {inPhoneApp && (
                <button type="button" className="docs-add" onClick={() => void enableKey()} disabled={busy}>
                  <Icon name="lock" size={24} /> {t.docsKeyTurnOn}
                </button>
              )}
            </>
          ) : (
            <button type="button" className="docs-add" onClick={() => void unlock()} disabled={busy}>
              <Icon name="unlock" size={24} /> {t.docsOpenButton}
            </button>
          )}
        </div>
      )}

      {docs === null && !error && <p className="docs-empty">{t.loading}</p>}
      {docs && shown.length === 0 && <p className="docs-empty">{fill(t.docsEmpty, { agent })}</p>}

      <ul className="docs-grid">
        {shown.map((doc) => {
          const cat = categoryOf(doc.category);
          const left = daysLeft(doc.expires);
          return (
            <li key={doc.id}>
              <button type="button" className="docs-card" onClick={() => void show(doc)}>
                <span className="docs-icon" style={{ background: cat.color }}>
                  <Icon name={cat.icon} size={30} />
                </span>
                <strong>{doc.title}</strong>
                <span className="docs-sub">{t.docsCategories[doc.category]}</span>
                {left !== null && (
                  <span className={`docs-expiry${left < 0 ? ' gone' : left <= 30 ? ' soon' : ''}`}>
                    {left < 0 ? t.docsExpired : fill(t.docsExpires, { date: new Date(`${doc.expires}T12:00:00`).toLocaleDateString() })}
                  </span>
                )}
                {doc.source === 'agent' && <span className="docs-sub">{fill(t.docsByAgent, { agent })}</span>}
              </button>
              <button type="button" className="docs-more" onClick={() => setEditing({ ...doc })} aria-label={fill(t.docsEdit, { name: doc.title })}>
                ⋯
              </button>
            </li>
          );
        })}
      </ul>

      <div className="docs-actions">
        <button type="button" className="docs-add" onClick={() => camera.current?.click()}>
          <Icon name="camera" size={24} /> {t.docsScan}
        </button>
        <button type="button" className="docs-add alt" onClick={() => picker.current?.click()}>
          <Icon name="plus" size={24} /> {t.docsUpload}
        </button>
        {onAsk && (
          <button type="button" className="docs-add alt" onClick={() => onAsk(t.docsAskAgentSay)}>
            <Icon name="sparkle" size={24} /> {fill(t.docsAskAgent, { agent })}
          </button>
        )}
      </div>
      <p className="docs-privacy">{fill(t.docsPrivacy, { agent })}</p>
      {error && <p className="conv-error">{error}</p>}

      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => picked(e.target.files)} />
      <input ref={picker} type="file" accept="image/*,application/pdf" hidden onChange={(e) => picked(e.target.files)} />

      {draft && (
        <div ref={sheet} className="docs-sheet" role="dialog" aria-modal="true" aria-label={draft.replaces ? t.docsReplaceTitle : t.docsNewTitle}>
          <h3>{draft.replaces ? t.docsReplaceTitle : t.docsNewTitle}</h3>
          <label className="setup-field">
            <span>{t.docsName}</span>
            <input value={draft.title} placeholder={t.docsNamePlaceholder} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={80} />
          </label>
          <div className="docs-cats">
            {CATEGORIES.map((c) => (
              <button key={c.id} type="button" className={draft.category === c.id ? 'on' : ''} onClick={() => setDraft({ ...draft, category: c.id })}>
                <Icon name={c.icon} size={20} /> {t.docsCategories[c.id]}
              </button>
            ))}
          </div>
          <label className="setup-field">
            <span>{t.docsExpiresLabel}</span>
            <input type="date" value={draft.expires} onChange={(e) => setDraft({ ...draft, expires: e.target.value })} />
          </label>
          <div className="docs-sheet-buttons">
            <button type="button" className="desk-toggle" onClick={() => setDraft(null)} disabled={busy}>
              {t.viewerCancel}
            </button>
            <button type="button" className="desk-write" onClick={() => void save()} disabled={busy}>
              {busy ? t.profileSaving : t.save}
            </button>
          </div>
        </div>
      )}

      {editing && (
        <div ref={sheet} className="docs-sheet" role="dialog" aria-modal="true" aria-label={fill(t.docsEdit, { name: editing.title })}>
          <h3>{fill(t.docsEdit, { name: editing.title })}</h3>
          <label className="setup-field">
            <span>{t.docsName}</span>
            <input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} maxLength={80} />
          </label>
          <div className="docs-cats">
            {CATEGORIES.map((c) => (
              <button key={c.id} type="button" className={editing.category === c.id ? 'on' : ''} onClick={() => setEditing({ ...editing, category: c.id })}>
                <Icon name={c.icon} size={20} /> {t.docsCategories[c.id]}
              </button>
            ))}
          </div>
          <label className="setup-field">
            <span>{t.docsExpiresLabel}</span>
            <input type="date" value={editing.expires ?? ''} onChange={(e) => setEditing({ ...editing, expires: e.target.value || null })} />
          </label>
          <div className="docs-sheet-buttons">
            <button
              type="button"
              className="desk-toggle"
              onClick={() => {
                replacing.current = editing.id;
                setEditing(null);
                camera.current?.click();
              }}
            >
              {t.docsReplace}
            </button>
            <button type="button" className="desk-toggle danger" onClick={() => void remove(editing)}>
              {t.remove}
            </button>
          </div>
          <div className="docs-sheet-buttons">
            <button type="button" className="desk-toggle" onClick={() => setEditing(null)} disabled={busy}>
              {t.viewerCancel}
            </button>
            <button type="button" className="desk-write" onClick={() => void saveEdit()} disabled={busy}>
              {busy ? t.profileSaving : t.save}
            </button>
          </div>
        </div>
      )}

      {showing && <Viewer file={showing} onClose={() => setShowing(null)} />}
    </div>
  );
}
