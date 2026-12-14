import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { readBrainFile, removeBrainFile, setBrainRepo, syncBrain, writeBrainFile } from './api.ts';
import type { BrainStatus } from './api.ts';
import { fill, formatDate, t } from './i18n.ts';
import { copyText } from './copy.ts';

type Report = (cause: unknown) => void;
const FOLDERS = ['context', 'memory', 'skills'] as const;

function Editor({ file, initial, onSaved, onClose, onError }: { file: string; initial: string; onSaved: (next: BrainStatus) => void; onClose: () => void; onError: Report }) {
  const [content, setContent] = useState(initial);
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<BrainStatus>, close: boolean) => {
    setBusy(true);
    onError('');
    action()
      .then((next) => {
        onSaved(next);
        if (close) onClose();
      })
      .catch(onError)
      .finally(() => setBusy(false));
  };
  return (
    <section>
      <code className="wrap">{file}</code>
      <textarea className="brain-editor" value={content} onChange={(e) => setContent(e.target.value)} maxLength={40000} spellCheck={false} aria-label={file} />
      <div className="approval-actions">
        <button className="button primary" disabled={busy} onClick={() => run(() => writeBrainFile(file, content), true)}>
          {busy ? t.brainSyncing : t.brainSave}
        </button>
        <button className="button" disabled={busy} onClick={onClose}>
          {t.back}
        </button>
      </div>
      <button className="link danger" disabled={busy} onClick={() => confirm(fill(t.brainDeleteConfirm, { path: file })) && run(() => removeBrainFile(file), true)}>
        {t.remove}
      </button>
    </section>
  );
}

/** The owner's context, memory and skills: connect the repository, see what is in it, edit it. */
export function BrainSection({ brain, agentName, onChange, onError }: { brain: BrainStatus; agentName: string; onChange: (next: BrainStatus) => void; onError: Report }) {
  const [repo, setRepo] = useState(brain.repo ?? '');
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ file: string; content: string } | null>(null);
  const [folder, setFolder] = useState<(typeof FOLDERS)[number]>('context');
  const [name, setName] = useState('');
  const [copied, setCopied] = useState(false);

  const run = (action: () => Promise<BrainStatus>, after?: () => void) => {
    setBusy(true);
    onError('');
    action()
      .then((next) => {
        onChange(next);
        after?.();
      })
      .catch(onError)
      .finally(() => setBusy(false));
  };
  const connect = (event: FormEvent) => {
    event.preventDefault();
    run(() => setBrainRepo(repo.trim()), () => setChanging(false));
  };
  const edit = (file: string) => {
    onError('');
    readBrainFile(file)
      .then((result) => setOpen({ file, content: result.content }))
      .catch(onError);
  };
  const create = (event: FormEvent) => {
    event.preventDefault();
    setOpen({ file: `${folder}/${name}.md`, content: '' });
    setName('');
  };

  // The brain lives on the server from the start: the first visit makes its folder.
  useEffect(() => {
    if (!brain.ready && !brain.repo) run(syncBrain);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (open) return <Editor file={open.file} initial={open.content} onSaved={onChange} onClose={() => setOpen(null)} onError={onError} />;

  if (changing) {
    return (
      <section>
        <p className="muted small">{t.brainIntro}</p>
        <form className="settings" onSubmit={connect}>
          <label>
            <span>{t.brainRepo}</span>
            <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="your-name/faro-brain" autoCapitalize="none" autoComplete="off" spellCheck={false} required />
          </label>
          <button className="button primary" type="submit" disabled={busy}>
            {t.brainConnect}
          </button>
          <button className="link" type="button" onClick={() => setChanging(false)}>
            {t.viewerCancel}
          </button>
        </form>
      </section>
    );
  }

  return (
    <section>
      <p className="muted small">{t.brainIntro}</p>
      {brain.repo ? (
        <p className="small">
          <code className="wrap">{brain.repo}</code>
          <br />
          <span className="muted">{brain.syncedAt ? fill(t.brainSynced, { date: formatDate(brain.syncedAt), commit: brain.commit ?? '' }) : t.brainNever}</span>
        </p>
      ) : (
        <p className="small">🔒 {t.brainLocal}</p>
      )}
      {brain.error && <p className="warning small">{brain.error}</p>}
      {(!brain.ready || brain.error) && brain.publicKey && (
        <>
          <h4>{t.brainKeyTitle}</h4>
          <p className="muted small">{t.brainKeySteps}</p>
          <pre className="command">{brain.publicKey}</pre>
          <button
            className="link"
            onClick={() =>
              void copyText(brain.publicKey ?? '').then((ok) => {
                if (!ok) return;
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              })
            }
          >
            {copied ? t.copied : t.copy}
          </button>
        </>
      )}
      {brain.repo && (
        <button className="button primary" disabled={busy} onClick={() => run(syncBrain)}>
          {busy ? t.brainSyncing : t.brainSync}
        </button>
      )}

      {brain.ready &&
        FOLDERS.map((group) => (
          <div key={group}>
            <h4>{t.brainFolders[group]}</h4>
            <ul className="devices">
              {brain.files
                .filter((file) => file.path.startsWith(`${group}/`))
                .map((file) => (
                  <li key={file.path}>
                    <button className="link wrap" onClick={() => edit(file.path)}>
                      {file.path.slice(group.length + 1)}
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        ))}

      {brain.ready && brain.agentSkills.length > 0 && (
        <div>
          <h4>{fill(t.brainAgentSkills, { agent: agentName })}</h4>
          <p className="muted small">{t.brainAgentSkillsHint}</p>
          <p className="small">
            <code className="wrap">{brain.agentSkills.join(' · ')}</code>
          </p>
        </div>
      )}

      {brain.ready && (
        <form className="settings" onSubmit={create}>
          <h4>{t.brainNew}</h4>
          <select value={folder} onChange={(e) => setFolder(e.target.value as (typeof FOLDERS)[number])} aria-label={t.brainNew}>
            {FOLDERS.map((group) => (
              <option key={group} value={group}>
                {group}/
              </option>
            ))}
          </select>
          <input
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '-'))}
            placeholder={t.brainName}
            aria-label={t.brainName}
            maxLength={60}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            required
            pattern="[a-z0-9][a-z0-9._\-]*"
          />
          <button className="button" type="submit">
            {t.brainCreate}
          </button>
        </form>
      )}
      <button className="link" onClick={() => setChanging(true)}>
        {brain.repo ? t.brainChange : t.brainAddRepo}
      </button>
    </section>
  );
}
