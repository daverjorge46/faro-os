import { useCallback, useEffect, useState } from 'react';
import { fill, lang, t } from './i18n.ts';

interface Status {
  possible: boolean;
  enabled: boolean;
  hasKey: boolean;
  running: boolean;
  lastAt: number;
  lastOk: boolean;
  lastError: string;
  folderUrl: string;
  connected: boolean;
  allowed: boolean;
  code?: string | null;
}

const when = (at: number) => new Date(at).toLocaleString(lang, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });

/**
 * The copy in the owner's Google Drive (Menu → Connections, under Google): every night the whole
 * Faro, encrypted, plus a readable folder (conversations, plans, the agent's files). The recovery
 * code is shown once, when the copy is turned on or a new code is made: without it the encrypted
 * copy cannot be opened, by anyone.
 */
export function DriveBackupCard({ agent, onConnect }: { agent: string; onConnect: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [code, setCode] = useState('');
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      void fetch('/faro/api/backup/drive')
        .then((r) => (r.ok ? (r.json() as Promise<Status>) : null))
        .then((s) => s && setStatus(s))
        .catch(() => undefined),
    [],
  );
  useEffect(() => load(), [load]);
  // While a copy is being made, look again every few seconds.
  useEffect(() => {
    if (!status?.running) return;
    const timer = window.setInterval(load, 8000);
    return () => window.clearInterval(timer);
  }, [status?.running, load]);

  const call = (url: string, body: unknown, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(true);
    setError('');
    void fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(async (r) => {
        const answer = (await r.json().catch(() => ({}))) as Partial<Status> & { error?: string };
        if (!r.ok) throw new Error(answer.error || t.errFailed);
        if (answer.code) {
          setCode(answer.code);
          setSaved(false);
          setCopied(false);
        }
        load();
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : t.errFailed))
      .finally(() => setBusy(false));
  };

  if (!status || !status.possible) return null;
  return (
    <section className="drive-backup">
      <h4>{t.dbTitle}</h4>
      <p className="muted small">{fill(t.dbIntro, { agent })}</p>
      {error && (
        <p className="conv-error" role="alert">
          {error}
        </p>
      )}

      {code ? (
        <div className="drive-code" role="group" aria-labelledby="drive-code-title">
          <strong id="drive-code-title">{t.dbCodeTitle}</strong>
          <code className="drive-code-value">{code}</code>
          <p className="small">{t.dbCodeHint}</p>
          <div className="conn-actions">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(code).then(() => setCopied(true));
              }}
            >
              {copied ? t.dbCopied : t.dbCopy}
            </button>
          </div>
          <label className="drive-code-saved">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
            <span>{t.dbSaved}</span>
          </label>
          <button type="button" className="button primary" disabled={!saved} onClick={() => setCode('')}>
            {t.dbDone}
          </button>
        </div>
      ) : !status.connected ? (
        <p className="small">{fill(t.dbConnectFirst, { agent })}</p>
      ) : !status.allowed ? (
        <>
          <p className="small">{t.dbAllowHint}</p>
          <div className="conn-actions">
            <button type="button" onClick={onConnect}>
              {t.dbAllow}
            </button>
          </div>
        </>
      ) : !status.enabled ? (
        <button type="button" className="button primary" disabled={busy} onClick={() => call('/faro/api/backup/drive', { on: true, lang })}>
          {t.dbTurnOn}
        </button>
      ) : (
        <>
          <p className="small" aria-live="polite">
            {status.running ? t.dbRunning : status.lastAt ? (status.lastOk ? fill(t.dbLast, { when: when(status.lastAt) }) : fill(t.dbFailed, { when: when(status.lastAt), error: /refused \(40[13]\)|not connected/i.test(status.lastError) ? t.dbReconnect : status.lastError })) : t.dbNever}
          </p>
          <div className="conn-actions">
            {status.folderUrl && (
              <a href={status.folderUrl} target="_blank" rel="noreferrer">
                {t.dbOpen}
              </a>
            )}
            <button type="button" disabled={busy || status.running} onClick={() => call('/faro/api/backup/drive/run', { lang })}>
              {t.dbRunNow}
            </button>
            <button type="button" disabled={busy} onClick={() => call('/faro/api/backup/drive/code', {}, t.dbNewCodeSure)}>
              {t.dbNewCode}
            </button>
            <button type="button" disabled={busy} onClick={() => call('/faro/api/backup/drive', { on: false }, fill(t.dbOffSure, { agent }))}>
              {t.dbOff}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
