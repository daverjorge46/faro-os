import { useEffect, useState } from 'react';
import { fill, lang, t } from './i18n.ts';
import { DriveBackupCard } from './drive-backup.tsx';

interface Connection {
  id: string;
  name: string;
  icon: string;
  group: 'google' | 'watch' | 'music' | 'social' | 'messages' | 'shop' | 'go';
  onPhone: boolean | null;
  direct: 'google' | null;
  directOn: boolean;
  way: 'direct' | 'phone' | 'none';
  can: string;
  example: string;
  install: string;
}

const GROUPS: Array<Connection['group']> = ['google', 'watch', 'music', 'messages', 'social', 'shop', 'go'];

/**
 * Menu → Connections: the services the owner uses, as cards. Each says how the agent reaches it
 * (directly, or through the app on the phone), what it can do there, and offers to try it. No
 * password is asked for: Google will connect with one sign-in, the rest are the phone's own apps.
 */
export function ConnectionsSection({ agent, onTry }: { agent: string; onTry: (text: string) => void }) {
  const [list, setList] = useState<Connection[] | null>(null);
  const [phone, setPhone] = useState(true);
  const [open, setOpen] = useState('');
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState<{ ready: boolean; connected: boolean; email: string; services: string[]; error: string; access?: 'basic' | 'full' } | null>(null);
  const [going, setGoing] = useState(false);
  // A failure is said, never hidden (it showed "Loading…" for ever, or a button did nothing).
  const [failed, setFailed] = useState('');
  const loadGoogle = () =>
    void fetch('/faro/api/connect/google')
      .then((r) => r.json())
      .then(setGoogle)
      .catch(() => undefined);
  const connectGoogle = () => {
    setGoing(true);
    void fetch('/faro/api/connect/google/start', { method: 'POST' })
      .then((r) => r.json())
      .then((body: { url?: string; error?: string }) => {
        // On the phone this opens in the phone's browser (Google signs in only there).
        if (body.url) window.location.href = body.url;
        else setFailed(body.error || t.googleFailed);
      })
      .catch(() => setFailed(t.googleFailed))
      .finally(() => window.setTimeout(() => setGoing(false), 4000));
  };
  const chooseAccess = (access: 'basic' | 'full') => {
    if (!google || google.access === access) return;
    setGoogle({ ...google, access });
    void fetch('/faro/api/connect/google/access', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ access }) })
      .then((r) => {
        if (!r.ok) setFailed(t.errFailed);
        loadGoogle();
      })
      .catch(() => setFailed(t.errFailed));
  };
  // What the current permission holds against what is chosen: different means connect again.
  const held: 'basic' | 'full' | null = google?.connected ? (google.services.includes('gmail') || google.services.includes('drive') ? 'full' : 'basic') : null;
  const disconnectGoogle = () => {
    if (!confirm(fill(t.connGoogleOffSure, { agent }))) return;
    void fetch('/faro/api/connect/google/disconnect', { method: 'POST' })
      .then((r) => {
        if (!r.ok) setFailed(t.errFailed);
        loadGoogle();
        load(true);
      })
      .catch(() => setFailed(t.errFailed));
  };
  // Back from Google (the phone's browser, or this tab): look again.
  useEffect(() => {
    loadGoogle();
    const again = () => {
      if (document.hidden) return;
      loadGoogle();
      load();
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const load = (fresh = false) => {
    setBusy(true);
    void fetch(`/faro/api/connections?lang=${lang === 'en' ? 'en' : 'es'}${fresh ? '&fresh=1' : ''}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { services: Connection[]; phone: boolean }) => {
        setList(body.services);
        setPhone(body.phone);
        setFailed('');
      })
      .catch(() => setFailed(t.errFailed))
      .finally(() => setBusy(false));
  };
  useEffect(() => load(), []);
  if (!list)
    return failed ? (
      <p className="conv-error">
        {failed}{' '}
        <button type="button" className="link" onClick={() => load(true)}>
          {t.retry}
        </button>
      </p>
    ) : (
      <p className="muted">{t.loading}</p>
    );
  const status = (c: Connection) =>
    c.way === 'direct' ? { cls: 'direct', text: t.connDirect } : c.way === 'phone' ? { cls: 'phone', text: t.connPhone } : c.onPhone === null ? { cls: 'unknown', text: t.connUnknown } : { cls: 'none', text: t.connNotInstalled };
  const ready = list.filter((c) => c.way !== 'none').length;
  return (
    <div className="conn">
      <p className="muted">{fill(t.connIntro, { agent })}</p>
      {failed && <p className="conv-error">{failed}</p>}
      <div className="conn-summary">
        <span>{fill(t.connCount, { n: String(ready), total: String(list.length) })}</span>
        <button type="button" className="link" disabled={busy} onClick={() => load(true)}>
          {busy ? t.loading : t.connRefresh}
        </button>
      </div>
      {!phone && <p className="conn-warn">{fill(t.connNoPhone, { agent })}</p>}

      <section className="conn-google">
        <div className="conn-google-head">
          <span className="conn-g" aria-hidden="true">
            G
          </span>
          <div>
            <strong>{t.connGoogleTitle}</strong>
            <p className="muted small">{fill(t.connGoogleHint, { agent })}</p>
          </div>
        </div>
        {google?.ready !== false && google?.access && (
          <fieldset className="conn-google-access">
            <legend className="small">{t.connGoogleAccess}</legend>
            {(['basic', 'full'] as const).map((a) => (
              <label key={a}>
                <input type="radio" name="google-access" checked={google.access === a} onChange={() => chooseAccess(a)} />
                <span>{a === 'basic' ? t.connGoogleBasic : t.connGoogleFull}</span>
              </label>
            ))}
            {google.access === 'full' && <p className="muted small">{t.connGoogleFullNote}</p>}
            {held && held !== google.access && <p className="conn-warn">{t.connGoogleApply}</p>}
          </fieldset>
        )}
        {google?.connected ? (
          <>
            <p className="conn-google-on">
              ✅ {fill(t.connGoogleOn, { email: google.email || 'Google' })}
              <br />
              <span className="muted small">{google.services.map((x) => t.connGoogleServices[x as 'gmail'] ?? x).join(' · ')}</span>
            </p>
            {google.error && <p className="conn-warn">{t.connGoogleBroken}</p>}
            <div className="conn-actions">
              {(google.error || (held && held !== google.access)) && (
                <button type="button" onClick={connectGoogle} disabled={going}>
                  {t.connGoogleAgain}
                </button>
              )}
              <button type="button" onClick={disconnectGoogle}>
                {t.connGoogleOff}
              </button>
            </div>
          </>
        ) : (
          <button type="button" className="conn-google-button on" onClick={connectGoogle} disabled={going || google?.ready === false}>
            {going ? t.connGoogleGoing : google?.ready === false ? t.connGoogleNotReady : t.connGoogleButton}
          </button>
        )}
        {google?.ready !== false && <DriveBackupCard agent={agent} onConnect={connectGoogle} />}
      </section>

      {GROUPS.map((group) => {
        const items = list.filter((c) => c.group === group);
        if (!items.length) return null;
        return (
          <section key={group} className="conn-group">
            <h3>{t.connGroups[group]}</h3>
            <div className="conn-grid">
              {items.map((c) => {
                const s = status(c);
                const isOpen = open === c.id;
                return (
                  <div key={c.id} className={`conn-card ${s.cls}${isOpen ? ' open' : ''}`}>
                    <button type="button" className="conn-card-head" onClick={() => setOpen(isOpen ? '' : c.id)} aria-expanded={isOpen}>
                      <span className="conn-icon" aria-hidden="true">
                        {c.icon}
                      </span>
                      <span className="conn-name">{c.name}</span>
                      <span className={`conn-chip ${s.cls}`}>{s.text}</span>
                    </button>
                    {isOpen && (
                      <div className="conn-more">
                        <p>{c.can}</p>
                        <p className="muted small">
                          {c.way === 'direct' ? fill(t.connHowDirect, { agent }) : c.way === 'phone' ? fill(t.connHowPhone, { agent, name: c.name }) : fill(t.connHowNone, { agent, name: c.name })}
                        </p>
                        <div className="conn-actions">
                          {c.way !== 'none' && (
                            <button type="button" onClick={() => onTry(c.example)}>
                              {fill(t.connTry, { example: c.example })}
                            </button>
                          )}
                          {c.onPhone === false && (
                            <a href={`https://play.google.com/store/apps/details?id=${encodeURIComponent(c.install)}`} target="_blank" rel="noreferrer">
                              {t.connInstall}
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
      <p className="muted small">{fill(t.connSafe, { agent })}</p>
    </div>
  );
}
