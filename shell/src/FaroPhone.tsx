import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { saveNames } from './api.ts';
import type { SystemState } from './api.ts';
import { fill, t } from './i18n.ts';
import { copyText } from './copy.ts';

interface Build {
  state: 'none' | 'needs-licence' | 'building' | 'ready' | 'failed' | 'stuck' | 'unavailable';
  diagnostics?: { requested: boolean; service: Record<string, string>; trigger: Record<string, string> };
  apk: boolean;
  version?: string;
  size?: number;
  at?: number;
  fingerprint?: string;
}

interface AppPhone {
  id: string;
  model: string;
  android: string;
  version: string;
  connectedAt: number;
  lastCommandAt: number | null;
  /** False while the phone is connected only for a call (its phone control is off). */
  control?: boolean;
}

const LICENCE_URL = 'https://developer.android.com/studio/terms';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/faro/api/phones/${path}`, init);
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(body.error ?? String(r.status));
  return body;
}
const post = <T,>(path: string, body: unknown = {}) => call<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/**
 * Faro Phone: the Android app this server builds for itself, which lets the agent see the
 * phone's screen and use its apps. Build it, install it, link it, switch it on.
 */
export function FaroPhoneCard({ state, onState, onError }: { state: SystemState; onState: (next: SystemState) => void; onError: (cause: unknown) => void }) {
  const [build, setBuild] = useState<Build | null>(null);
  const [phones, setPhones] = useState<AppPhone[]>([]);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState('');
  const [log, setLog] = useState<string | null>(null);
  const [link, setLink] = useState<{ link: string; page: string; qr: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [shot, setShot] = useState<{ id: string; src: string } | null>(null);
  const [problem, setProblem] = useState('');
  const android = /android/i.test(navigator.userAgent);

  const load = useCallback(() => {
    call<{ build: Build; phones: AppPhone[] }>('app')
      .then((r) => {
        setBuild(r.build);
        setPhones(r.phones);
      })
      .catch(() => setBuild({ state: 'none', apk: false }));
  }, []);

  useEffect(() => {
    load();
    // Faster while a link is out, so the phone shows up as soon as it connects.
    const timer = window.setInterval(load, build?.state === 'building' || link ? 4000 : 15000);
    return () => window.clearInterval(timer);
  }, [load, build?.state, link]);

  useEffect(() => {
    if (log === null) return;
    const refresh = () => call<{ log: string }>('app/log').then((r) => setLog(r.log), () => undefined);
    refresh();
    if (build?.state !== 'building') return;
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, [log === null, build?.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key: string, task: () => Promise<void>) => {
    setBusy(key);
    try {
      await task();
    } catch (cause) {
      onError(cause);
    } finally {
      setBusy('');
    }
  };

  const startBuild = async () => {
    if (!accept) {
      setProblem(t.fpAcceptFirst);
      return;
    }
    setBusy('build');
    setProblem('');
    try {
      await post('app/build', { acceptLicence: true });
      setBuild((b) => ({ ...(b ?? { apk: false }), state: 'building' }));
      window.setTimeout(load, 3000);
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy('');
    }
  };

  const makeLink = () =>
    run('link', async () => {
      if (!state.engineDevices) {
        const saved = await saveNames({ engineDevices: true });
        onState({ ...state, engineDevices: saved.engineDevices });
      }
      const r = await post<{ link: string; page?: string }>('app-link');
      // The QR holds a web page (the ordinary camera opens it): it installs the app and links it.
      const page = r.page ?? r.link;
      setLink({ link: r.link, page, qr: await QRCode.toDataURL(page, { errorCorrectionLevel: 'M', margin: 1, width: 480 }) });
      setCopied(false);
    });

  const look = (phone: AppPhone) =>
    run(`look-${phone.id}`, async () => {
      const r = await post<{ data: string; mime: string }>('app/cmd', { phone: phone.id, cmd: 'screenshot' });
      setShot({ id: phone.id, src: `data:${r.mime};base64,${r.data}` });
    });

  // Running inside Faro Phone itself: its own settings are one tap away.
  const app = (window as unknown as { FaroPhone?: { openSettings(): void; version(): string } }).FaroPhone;
  const state_ = build?.state ?? 'none';
  const ready = build?.apk === true;
  // Inside the app: whether a newer one is built here, so updating is one tap.
  const installed = app?.version();
  const update = !!(app && ready && build?.version && installed && newerVersion(build.version, installed));
  const [setupOpen, setSetupOpen] = useState(false);
  const showSetup = !app || setupOpen;

  return (
    <div className="faro-phone">
      <h3>📲 {fill(t.fpTitle, { agent: state.agentName })}</h3>
      <p className="muted small">{fill(t.fpIntro, { agent: state.agentName })}</p>
      {app && (
        <div className="fp-app">
          <p>
            <strong>{fill(t.fpInsideApp, { version: installed ?? '' })}</strong>
            <br />
            <span className={update ? 'small fp-update' : 'muted small'}>{update ? fill(t.fpUpdateReady, { version: build?.version ?? '' }) : t.fpUpToDate}</span>
          </p>
          <div className="fp-app-actions">
            {update && (
              <a className="fp-small primary" href="/faro/api/phones/app/apk" download="faro-phone.apk">
                {t.fpUpdate}
              </a>
            )}
            <button type="button" className="fp-small" onClick={() => app.openSettings()}>
              {t.fpAppSettings}
            </button>
          </div>
          <p className="muted small">{t.fpUpdateHint}</p>
          <button type="button" className="desk-toggle small" onClick={() => setSetupOpen(!setupOpen)}>
            {setupOpen ? t.fpHideSetup : t.fpOtherPhone}
          </button>
        </div>
      )}

      {/* 1. The app: built here, signed with this server's own key */}
      {state_ === 'unavailable' && (
        <div className="fp-step">
          <p className="muted small">{fill(t.fpUnavailable, { system: state.systemName })}</p>
        </div>
      )}
      {showSetup && !ready && state_ !== 'building' && state_ !== 'unavailable' && (
        <div className="fp-step">
          <strong>{t.fpBuildTitle}</strong>
          <p className="muted small">{t.fpBuildWhy}</p>
          {state_ === 'failed' && <p className="small task-bad">{t.fpBuildFailed}</p>}
          {state_ === 'stuck' && <p className="small task-bad">{t.fpBuildStuck}</p>}
          {problem && <p className="small task-bad">{problem === t.fpAcceptFirst ? problem : fill(t.fpBuildProblem, { problem })}</p>}
          {(state_ === 'stuck' || problem) && build?.diagnostics && (
            <code className="fp-diag">
              {`request ${build.diagnostics.requested ? 'waiting' : 'none'} · trigger ${build.diagnostics.trigger.ActiveState ?? build.diagnostics.trigger.error ?? '?'} · build ${build.diagnostics.service.ActiveState ?? '?'}/${build.diagnostics.service.Result ?? build.diagnostics.service.error ?? '?'} (exit ${build.diagnostics.service.ExecMainStatus ?? '?'})`}
            </code>
          )}
          <label className="fp-accept small">
            <input type="checkbox" checked={accept} onChange={(e) => {
              setAccept(e.target.checked);
              setProblem('');
            }} />
            <span>
              {t.fpLicence}{' '}
              <a href={LICENCE_URL} target="_blank" rel="noreferrer">
                {t.fpLicenceLink}
              </a>
            </span>
          </label>
          <button type="button" className="phones-connect" disabled={busy === 'build'} onClick={() => void startBuild()}>
            🛠️ {state_ === 'failed' ? t.fpRetry : t.fpBuild}
          </button>
        </div>
      )}
      {state_ === 'building' && (
        <div className="fp-step">
          <strong>
            <span className="fp-spinner" aria-hidden="true" /> {t.fpBuilding}
          </strong>
          <p className="muted small">{t.fpBuildingHint}</p>
        </div>
      )}
      {(state_ === 'building' || state_ === 'failed' || state_ === 'stuck' || log !== null) && (
        <button type="button" className="desk-toggle small" onClick={() => setLog(log === null ? '' : null)}>
          {log === null ? t.fpShowLog : t.fpHideLog}
        </button>
      )}
      {log !== null && <pre className="fp-log">{log.split('\n').slice(-40).join('\n') || '…'}</pre>}

      {showSetup && ready && (
        <div className="fp-step fp-connect">
          <strong>{t.fpConnectTitle}</strong>
          <p className="muted small">{android ? t.fpConnectPhone : t.fpConnectDesk}</p>
          {!link && (
            <button type="button" className="phones-connect" disabled={busy === 'link'} onClick={() => void makeLink()}>
              📲 {busy === 'link' ? t.loading : t.fpConnect}
            </button>
          )}
          {link && (
            <div className="phones-setup">
              {android ? (
                // On the phone itself: the same page the QR opens (install, then open linked).
                <a className="phones-connect" href={link.page}>
                  ➡️ {t.fpContinueHere}
                </a>
              ) : (
                <>
                  <img className="fp-qr" src={link.qr} alt={t.fpLinkQr} width={240} height={240} />
                  <ol className="fp-mini-steps">
                    <li>{t.fpScan1}</li>
                    <li>{t.fpScan2}</li>
                    <li>{t.fpScan3}</li>
                  </ol>
                </>
              )}
              <details className="small">
                <summary>{t.fpManual}</summary>
                <div className="profile-inline">
                  <input readOnly value={link.link} onFocus={(e) => e.target.select()} aria-label={t.fpLinkQr} />
                  <button type="button" className="desk-toggle" onClick={() => void copyText(link.link).then(setCopied)}>
                    {copied ? '✓' : t.phonesCopy}
                  </button>
                </div>
                <a href="/faro/api/phones/app/apk" download="faro-phone.apk">
                  ⬇️ {t.fpDownload}
                </a>
              </details>
              <p className="muted small">{t.fpLinkPrivate}</p>
            </div>
          )}
          {link && phones.length === 0 && (
            <p className="fp-waiting small">
              <span className="fp-spinner" aria-hidden="true" /> {t.fpWaitingPhone}
            </p>
          )}
        </div>
      )}

      {phones.length > 0 && (
        <ul className="task-list">
          {phones.map((phone) => (
            <li key={phone.id} className="task">
              <div className="task-main">
                <strong>
                  <span className="phone-dot on" aria-hidden="true" /> {phone.model}
                </strong>
                <p className="muted small">{[phone.android && `Android ${phone.android}`, phone.version && `Faro Phone ${phone.version}`, fill(phone.control === false ? t.fpCallOnly : t.fpReady, { agent: state.agentName })].filter(Boolean).join(' · ')}</p>
                {shot?.id === phone.id && <img className="fp-shot" src={shot.src} alt={t.fpLook} />}
              </div>
              <div className="task-actions">
                <button type="button" className="agent-run" disabled={busy === `look-${phone.id}`} onClick={() => void look(phone)}>
                  👁️ {t.fpLook}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {ready && phones.length === 0 && <p className="muted small">{t.fpNoPhone}</p>}
      {ready && phones.length > 0 && <p className="small">{fill(t.fpTry, { agent: state.agentName })}</p>}
    </div>
  );
}

/** Whether version `a` (like 0.1.24) is newer than `b`. */
export function newerVersion(a: string, b: string): boolean {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}
