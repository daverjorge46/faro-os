import { useCallback, useEffect, useRef, useState } from 'react';
import { saveNames } from './api.ts';
import type { SystemState } from './api.ts';
import { Gateway } from './gateway.ts';
import { fill, t } from './i18n.ts';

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
  lastDisconnectedAtMs?: number;
  permissions?: Record<string, boolean>;
}

interface Pending {
  /** Which of the engine's lists the request is in: phones pairing as devices or as nodes. */
  kind: 'device' | 'node';
  requestId?: string;
  nodeId: string;
  displayName?: string;
  platform?: string;
  modelIdentifier?: string;
}

/** Whether the phone's app has its screen control (Android accessibility) switched on. */
export const controlsScreen = (phone: Phone) =>
  (phone.caps ?? []).some((cap) => /screen|accessib|ui/.test(cap)) || (phone.commands ?? []).some((command) => /^(screen|ui|accessibility|input)\./.test(command));

const ago = (at?: number) => (at ? new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/**
 * Phones paired with the agent through the engine's own app (OpenClaw for
 * Android): whether they may connect through Faro's door, which are online,
 * what the agent can do on each, and the screen control that lets it use apps.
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
      onError(cause);
      return false;
    } finally {
      setBusy('');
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
  const connectPhone = async () => {
    setBusy('setup');
    setCopied(false);
    try {
      if (!state.engineDevices) {
        const saved = await saveNames({ engineDevices: true });
        onState({ ...state, engineDevices: saved.engineDevices });
      }
      const r = await gateway.current!.request<{ setupCode?: string; qrDataUrl?: string; expiresAtMs?: number }>('device.pair.setupCode', { bootstrapProfile: 'node', includeQr: true });
      if (!r.setupCode) throw new Error('no setup code');
      setSetup({ code: r.setupCode, qr: r.qrDataUrl?.startsWith('data:image/') ? r.qrDataUrl : '', expiresAt: r.expiresAtMs ?? Date.now() + 10 * 60_000 });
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
                  onClick={() => void navigator.clipboard?.writeText(setup.code).then(() => setCopied(true), () => undefined)}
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

      {pending.length > 0 && (
        <>
          <h3>{t.phonesPending}</h3>
          <ul className="task-list">
            {pending.map((request) => (
              <li key={request.requestId ?? request.nodeId} className="task">
                <div className="task-main">
                  <strong>{request.displayName ?? request.modelIdentifier ?? request.nodeId.slice(0, 8)}</strong>
                  <p className="muted small">{[request.modelIdentifier, request.platform].filter(Boolean).join(' · ')}</p>
                </div>
                <div className="task-actions">
                  <button type="button" className="agent-run" onClick={() => void act('approve', `${request.kind}.pair.approve`, request.kind === 'device' ? { requestId: request.requestId } : { requestId: request.requestId, nodeId: request.nodeId })}>
                    ✓ {t.phonesApprove}
                  </button>
                  <button type="button" className="agent-run danger" onClick={() => void act('reject', `${request.kind}.pair.reject`, request.kind === 'device' ? { requestId: request.requestId } : { requestId: request.requestId, nodeId: request.nodeId })}>
                    {t.phonesReject}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>{t.phonesPaired}</h3>
      {phones === null && <p className="muted">{t.loading}</p>}
      {phones?.length === 0 && <p className="muted small">{t.phonesNone}</p>}
      <ul className="task-list">
        {phones?.map((phone) => {
          const screen = controlsScreen(phone);
          return (
            <li key={phone.nodeId} className={`task${phone.connected ? '' : ' off'}`}>
              <div className="task-main">
                <strong>
                  <span className={`phone-dot${phone.connected ? ' on' : ''}`} aria-hidden="true" /> {phone.displayName ?? phone.modelIdentifier ?? 'Phone'}
                </strong>
                <p className="muted small">
                  {[phone.modelIdentifier, phone.connected ? t.phonesOnline : fill(t.phonesOffline, { when: ago(phone.lastDisconnectedAtMs ?? phone.lastSeenAtMs) })].filter(Boolean).join(' · ')}
                </p>
                <p className="small">{(phone.caps ?? []).map((cap) => t.phonesCaps[cap as keyof typeof t.phonesCaps] ?? cap).join(' · ')}</p>
                <p className={`small ${screen ? 'task-good' : 'muted'}`}>{screen ? `✓ ${t.phonesScreenOn}` : t.phonesScreenOff}</p>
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
      <p className="muted small">{t.phonesWarning}</p>
    </section>
  );
}
