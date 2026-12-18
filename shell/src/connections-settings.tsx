import { useEffect, useState } from 'react';
import { fill, lang, t } from './i18n.ts';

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
  const load = (fresh = false) => {
    setBusy(true);
    void fetch(`/faro/api/connections?lang=${lang === 'en' ? 'en' : 'es'}${fresh ? '&fresh=1' : ''}`)
      .then((r) => r.json())
      .then((body: { services: Connection[]; phone: boolean }) => {
        setList(body.services);
        setPhone(body.phone);
      })
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };
  useEffect(() => load(), []);
  if (!list) return <p className="muted">{t.loading}</p>;
  const status = (c: Connection) =>
    c.way === 'direct' ? { cls: 'direct', text: t.connDirect } : c.way === 'phone' ? { cls: 'phone', text: t.connPhone } : c.onPhone === null ? { cls: 'unknown', text: t.connUnknown } : { cls: 'none', text: t.connNotInstalled };
  const ready = list.filter((c) => c.way !== 'none').length;
  return (
    <div className="conn">
      <p className="muted">{fill(t.connIntro, { agent })}</p>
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
        <button type="button" className="conn-google-button" disabled>
          {t.connGoogleSoon}
        </button>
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
