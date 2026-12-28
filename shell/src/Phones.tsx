import { useCallback, useEffect, useRef, useState } from 'react';
import { saveNames } from './api.ts';
import type { SystemState } from './api.ts';
import { Gateway } from './gateway.ts';
import { fill, t, lang } from './i18n.ts';
import QRCode from 'qrcode';
import { withAddress } from './pairing-code.ts';
import { groupPending, type Pending } from './pending-groups.ts';
import { FaroPhoneCard } from './FaroPhone.tsx';
import { copyText } from './copy.ts';

interface Phone {
  nodeId: string;
  displayName?: string;
  platform?: string;
  modelIdentifier?: string;
  version?: string;
  caps?: string[];
  commands?: string[];
  connected?: boolean;
  paired?: boolean;
  lastSeenAtMs?: number;
  lastConnectedAtMs?: number;
  lastDisconnectedAtMs?: number;
  permissions?: Record<string, boolean>;
}



const ago = (at?: number) => (at ? new Date(at).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/**
 * Phones paired with the agent through the engine's own app (OpenClaw for
 * Android): whether they may connect through Faro's door, which are online,
 * what the agent can do on each. Using the phone's apps is Faro Phone's job (FaroPhone.tsx).
 */
export function PhonesSection({ state, onState, onError }: { state: SystemState; onState: (next: SystemState) => void; onError: (cause: unknown) => void }) {
  const gateway = useRef<Gateway | null>(null);
  const [phones, setPhones] = useState<Phone[] | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [busy, setBusy] = useState('');
  const [sent, setSent] = useState('');
  const [setup, setSetup] = useState<{ code: string; qr: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!setup) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [setup]);

  const load = useCallback(() => {
    const gw = gateway.current;
    if (!gw) return;
    gw.request<{ nodes?: Phone[] }>('node.list', {})
      .then((r) => setPhones((r.nodes ?? []).filter((node) => node.platform === 'android' || node.platform === 'ios' || /android|ios/i.test(node.platform ?? ''))))
      .catch(onError);
    // A phone asks to pair in one of two lists, depending on the app's version: show both.
    Promise.all([
      gw.request<{ pending?: Array<Record<string, unknown>> }>('device.pair.list', {}).catch(() => ({ pending: [] })),
      gw.request<{ pending?: Array<Record<string, unknown>> }>('node.pair.list', {}).catch(() => ({ pending: [] })),
    ])
      .then(([devices, nodes]) =>
        setPending([
          ...(devices.pending ?? []).map((r) => ({ ...(r as object), kind: 'device' as const, nodeId: String(r.deviceId ?? r.nodeId ?? r.requestId) })),
          ...(nodes.pending ?? []).map((r) => ({ ...(r as object), kind: 'node' as const, nodeId: String(r.nodeId ?? r.requestId) })),
        ] as Pending[]),
      )
      .catch(() => undefined);
  }, [onError]);

  useEffect(() => {
    const gw = new Gateway({ onStatus: () => undefined, onEvent: () => undefined, onReady: load });
    gateway.current = gw;
    gw.start();
    const timer = window.setInterval(load, 10_000);
    return () => {
      window.clearInterval(timer);
      gw.stop();
    };
  }, [load]);

  const act = async (key: string, method: string, params: Record<string, unknown>) => {
    setBusy(key);
    try {
      await gateway.current?.request(method, params);
      load();
      return true;
    } catch (cause) {
      // The phone refused to show a notification: its notifications for the app are off.
      const text = cause instanceof Error ? cause.message : String(cause);
      if (/NOT_AUTHORIZED/.test(text) && /notification/i.test(text)) onError(new Error(t.phonesNotifyOff));
      else onError(cause);
      return false;
    } finally {
      setBusy('');
    }
  };
  // One phone often asks twice (once as a device, once as a node): the owner sees and answers it once.
  const groups = groupPending(pending);
  const decide = async (key: string, group: Pending[], answer: 'approve' | 'reject') => {
    setBusy(key);
    try {
      for (const request of group) await gateway.current?.request(`${request.kind}.pair.${answer}`, { requestId: request.requestId });
    } catch (cause) {
      onError(cause);
    } finally {
      setBusy('');
      load();
    }
  };
  const toggle = async () => {
    setBusy('switch');
    try {
      const saved = await saveNames({ engineDevices: !state.engineDevices });
      onState({ ...state, engineDevices: saved.engineDevices });
    } catch (cause) {
      onError(cause);
    } finally {
      setBusy('');
    }
  };
  // A one-time code from the engine itself: what the OpenClaw app scans to pair. Not Faro's device code.
  // 'limited' gives the app both halves it opens: the phone's tools for the agent (node) and its own chat (operator, no admin).
  const connectPhone = async () => {
    setBusy('setup');
    setCopied(false);
    try {
      if (!state.engineDevices) {
        const saved = await saveNames({ engineDevices: true });
        onState({ ...state, engineDevices: saved.engineDevices });
      }
      // The phone's own private address, which Faro recognises as the owner's on every connection.
      const link = await fetch('/faro/api/phones/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (!link.ok) throw new Error(String(link.status));
      const { path } = (await link.json()) as { path: string };
      const r = await gateway.current!.request<{ setupCode?: string; expiresAtMs?: number }>('device.pair.setupCode', { bootstrapProfile: 'limited', includeQr: false });
      if (!r.setupCode) throw new Error('no setup code');
      const code = withAddress(r.setupCode, `wss://${location.host}${path}`);
      const qr = await QRCode.toDataURL(code, { errorCorrectionLevel: 'M', margin: 1, width: 480 });
      setSetup({ code, qr, expiresAt: r.expiresAtMs ?? Date.now() + 10 * 60_000 });
      setNow(Date.now());
    } catch (cause) {
      onError(cause);
    } finally {
      setBusy('');
    }
  };
  const left = setup ? Math.max(0, Math.round((setup.expiresAt - now) / 1000)) : 0;

  const notify = async (phone: Phone) => {
    if (await act(`notify-${phone.nodeId}`, 'node.invoke', { nodeId: phone.nodeId, command: 'system.notify', params: { title: state.agentName, body: t.phonesTestBody }, idempotencyKey: crypto.randomUUID() })) {
      setSent(phone.nodeId);
    }
  };

  return (
    <section className="phones">
      <p className="muted">{fill(t.phonesIntro, { agent: state.agentName })}</p>

      <div className="setup-again">
        <div>
          <strong>{t.phonesAllow}</strong>
          <p className="muted small">{t.phonesAllowHint}</p>
        </div>
        <label className="task-switch" title={t.phonesAllow}>
          <input type="checkbox" checked={state.engineDevices} disabled={busy === 'switch'} onChange={() => void toggle()} />
          <span aria-hidden="true" />
        </label>
      </div>

      <FaroPhoneCard state={state} onState={onState} onError={onError} />

      {/* The engine's own phone app (OpenClaw): optional, for people who already use it. Faro Phone does it all. */}
      <details className="phones-advanced" open={groups.length > 0}>
        <summary>{t.phonesAdvanced}</summary>
        <p className="muted small">{t.phonesAdvancedHint}</p>
      <h3>{t.phonesOpenclawTitle}</h3>
      <button type="button" className="phones-connect" onClick={() => void connectPhone()} disabled={busy === 'setup'}>
        📱 {busy === 'setup' ? t.loading : t.phonesConnect}
      </button>
      {setup && (
        <div className="phones-setup">
          {left > 0 ? (
            <>
              <p className="small">
                <strong>{t.phonesScan}</strong>
              </p>
              {setup.qr && <img src={setup.qr} alt={t.phonesQrAlt} width={240} height={240} />}
              <p className="muted small">{t.phonesOrCopy}</p>
              <div className="profile-inline">
                <input readOnly value={setup.code} onFocus={(e) => e.target.select()} aria-label={t.phonesCode} />
                <button
                  type="button"
                  className="desk-toggle"
                  onClick={() => void copyText(setup.code).then(setCopied)}
                >
                  {copied ? '✓' : t.phonesCopy}
                </button>
              </div>
              <p className="muted small">{fill(t.phonesExpires, { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}</p>
            </>
          ) : (
            <p className="muted small">{t.phonesExpired}</p>
          )}
        </div>
      )}

      {groups.length > 0 && (
        <>
          <h3>{t.phonesPending}</h3>
          <ul className="task-list">
            {groups.map((group) => {
              const request = group[0]!;
              const key = group.map((r) => r.requestId ?? r.nodeId).join('+');
              return (
                <li key={key} className="task">
                  <div className="task-main">
                    <strong>{request.displayName ?? request.modelIdentifier ?? request.nodeId.slice(0, 8)}</strong>
                    <p className="muted small">{[request.modelIdentifier, request.platform].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="task-actions">
                    <button type="button" className="agent-run" disabled={busy === `approve-${key}`} onClick={() => void decide(`approve-${key}`, group, 'approve')}>
                      ✓ {t.phonesApprove}
                    </button>
                    <button type="button" className="agent-run danger" disabled={busy === `reject-${key}`} onClick={() => void decide(`reject-${key}`, group, 'reject')}>
                      {t.phonesReject}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <h3>{t.phonesPaired}</h3>
      {phones === null && <p className="muted">{t.loading}</p>}
      {phones?.length === 0 && <p className="muted small">{t.phonesNone}</p>}
      <ul className="task-list">
        {phones?.map((phone) => {
          return (
            <li key={phone.nodeId} className={`task${phone.connected ? '' : ' off'}`}>
              <div className="task-main">
                <strong>
                  <span className={`phone-dot${phone.connected ? ' on' : ''}`} aria-hidden="true" /> {phone.displayName ?? phone.modelIdentifier ?? 'Phone'}
                </strong>
                <p className="muted small">
                  {[phone.modelIdentifier, phone.connected ? t.phonesOnline : phone.lastConnectedAtMs || phone.lastDisconnectedAtMs ? fill(t.phonesOffline, { when: ago(phone.lastDisconnectedAtMs ?? phone.lastConnectedAtMs) }) : t.phonesNotYet].filter(Boolean).join(' · ')}
                </p>
                <p className="small">{(phone.caps ?? []).map((cap) => t.phonesCaps[cap as keyof typeof t.phonesCaps] ?? cap).join(' · ')}</p>
                {sent === phone.nodeId && <p className="small task-good">✓ {t.phonesSent}</p>}
              </div>
              <div className="task-actions">
                <button type="button" className="agent-run" disabled={!phone.connected || busy === `notify-${phone.nodeId}`} onClick={() => void notify(phone)}>
                  🔔 {t.phonesTest}
                </button>
                <button
                  type="button"
                  className="agent-run"
                  onClick={() => {
                    const name = prompt(t.phonesRename, phone.displayName ?? '');
                    if (name?.trim()) void act('rename', 'node.rename', { nodeId: phone.nodeId, displayName: name.trim() });
                  }}
                >
                  {t.phonesRenameButton}
                </button>
                <button
                  type="button"
                  className="agent-run danger"
                  onClick={() => confirm(fill(t.phonesForgetConfirm, { name: phone.displayName ?? '' })) && void act('forget', 'node.pair.remove', { nodeId: phone.nodeId })}
                >
                  {t.phonesForget}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <h3>{t.phonesHowTitle}</h3>
      <ol className="setup-steps phones-how">
        <li>{t.phonesHow1}</li>
        <li>{t.phonesHow2}</li>
        <li>{fill(t.phonesHow3, { origin: location.host })}</li>
        <li>{t.phonesHow4}</li>
        <li>{fill(t.phonesHow5, { agent: state.agentName })}</li>
      </ol>
      </details>
      <p className="muted small">{t.phonesWarning}</p>
      <button
        type="button"
        className="agent-run danger"
        onClick={() => {
          if (!confirm(t.phonesRevokeConfirm)) return;
          void fetch('/faro/api/phones/links', { method: 'DELETE' }).then((r) => !r.ok && onError(new Error(String(r.status))), onError);
        }}
      >
        {t.phonesRevoke}
      </button>
    </section>
  );
}
