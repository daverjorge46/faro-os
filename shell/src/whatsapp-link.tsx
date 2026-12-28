import { useEffect, useRef, useState } from 'react';
import type { Gateway } from './gateway.ts';
import { fill, t } from './i18n.ts';

type Raw = Record<string, unknown>;

/** Whether the owner's WhatsApp is linked, from the engine's channel status (fields vary a little). */
export function whatsappLinked(status: Raw): boolean | null {
  const accounts = ((status.channelAccounts ?? {}) as Raw).whatsapp;
  const first = (Array.isArray(accounts) ? accounts[0] : undefined) as Raw | undefined;
  const summary = ((status.channels ?? {}) as Raw).whatsapp as Raw | undefined;
  const source = first ?? summary;
  if (!source) return null;
  const v = source.linked ?? source.connected ?? source.authenticated;
  return typeof v === 'boolean' ? v : source.running === true;
}

/**
 * Link the owner's WhatsApp to the agent, like WhatsApp Web: a QR code to scan from the phone's
 * WhatsApp (Linked devices). Then the agent sends the alerts, reports and answers there, and the
 * family listed below may write to it. Unlinking is one tap.
 */
export function WhatsAppLink({ gateway, agent, onError }: { gateway: React.MutableRefObject<Gateway | null>; agent: string; onError: (e: unknown) => void }) {
  const [linked, setLinked] = useState<boolean | null>(null);
  const [qr, setQr] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const check = () => {
    const gw = gateway.current;
    if (!gw) return;
    gw.request<Raw>('channels.status', { probe: false })
      .then((s) => alive.current && setLinked(whatsappLinked(s) ?? false))
      .catch(() => alive.current && setLinked(false));
  };
  useEffect(() => {
    alive.current = true;
    const timer = window.setTimeout(check, 600);
    return () => {
      alive.current = false;
      window.clearTimeout(timer);
    };
  }, []);

  const link = async () => {
    const gw = gateway.current;
    if (!gw) return;
    setBusy(true);
    try {
      const start = await gw.request<{ qrDataUrl?: string; connected?: boolean; message?: string }>('web.login.start', { channel: 'whatsapp', force: true, timeoutMs: 30_000 }, 45_000);
      if (start.connected) {
        setLinked(true);
        return;
      }
      if (!start.qrDataUrl) throw new Error(start.message || t.waNoQr);
      let current = start.qrDataUrl;
      setQr(current);
      // Waits for the scan; the code changes every little while, so it is shown again when it does.
      for (let i = 0; i < 12 && alive.current; i++) {
        const wait = await gw.request<{ connected?: boolean; qrDataUrl?: string; message?: string }>('web.login.wait', { channel: 'whatsapp', timeoutMs: 25_000, currentQrDataUrl: current }, 40_000);
        if (wait.connected) {
          setQr('');
          setLinked(true);
          return;
        }
        if (wait.qrDataUrl && wait.qrDataUrl !== current) {
          current = wait.qrDataUrl;
          setQr(current);
        }
      }
      setQr('');
      throw new Error(t.waTimedOut);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const unlink = async () => {
    if (!confirm(t.waUnlinkConfirm)) return;
    setBusy(true);
    try {
      await gateway.current?.request('channels.logout', { channel: 'whatsapp' });
      setLinked(false);
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wa-link">
      <strong>{t.waTitle}</strong>
      <p className="muted small">{fill(t.waIntro, { agent })}</p>
      {linked === null && <p className="muted small">{t.loading}</p>}
      {linked === true && (
        <>
          <p className="family-ai-on">✓ {t.waLinked}</p>
          <button type="button" className="danger" onClick={() => void unlink()} disabled={busy}>
            {t.waUnlink}
          </button>
        </>
      )}
      {linked === false && !qr && (
        <button type="button" className="primary" onClick={() => void link()} disabled={busy}>
          {busy ? t.waStarting : t.waLink}
        </button>
      )}
      {qr && (
        <div className="wa-qr">
          <img src={qr} alt="WhatsApp QR" />
          <ol className="small">
            <li>{t.waStep1}</li>
            <li>{t.waStep2}</li>
            <li>{t.waStep3}</li>
          </ol>
        </div>
      )}
    </section>
  );
}
