import { useEffect, useState } from 'react';
import { Icon } from './Icons.tsx';
import { fill, t } from './i18n.ts';

/** Faro Phone's switch for everything on the phone (present only inside the app). */
interface PowerApp {
  powerState?(): string;
  setPower?(on: boolean): void;
}

const phoneApp = () => (window as unknown as { FaroPhone?: PowerApp }).FaroPhone;

/** "on", "off", or null outside Faro Phone (a browser has nothing to switch off). */
export function usePower(): ['on' | 'off' | null, (on: boolean) => void] {
  const read = (): 'on' | 'off' | null => {
    const state = phoneApp()?.powerState?.();
    return state === 'on' || state === 'off' ? state : null;
  };
  const [state, setState] = useState(read);
  useEffect(() => {
    if (!phoneApp()?.powerState) return;
    // It can also be switched from the widget or the notification: follow it.
    const timer = window.setInterval(() => setState(read()), 1500);
    const visible = () => document.visibilityState === 'visible' && setState(read());
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  const set = (on: boolean) => {
    phoneApp()?.setPower?.(on);
    window.setTimeout(() => setState(read()), 300);
  };
  return [state, set];
}

/**
 * The ⏻ button: off stops everything on this phone (calls, the wake phrase, the agent using the
 * phone) and nothing turns it back on by itself; on brings it back. Turning off asks once.
 */
export function PowerButton({ agent, variant }: { agent: string; variant: 'simple' | 'head' }) {
  const [state, set] = usePower();
  if (!state) return null;
  const off = state === 'off';
  const label = fill(off ? t.powerTurnOn : t.powerTurnOff, { agent });
  const click = () => {
    if (!off && !confirm(fill(t.powerConfirm, { agent }))) return;
    set(off);
  };
  if (variant === 'head') {
    return (
      <button type="button" className={`chat-head-button head-power${off ? ' off' : ''}`} onClick={click} aria-label={label} title={label}>
        <Icon name="power" size={22} />
      </button>
    );
  }
  return (
    <button type="button" className={`simple-power${off ? ' off' : ''}`} onClick={click} aria-label={label}>
      <Icon name="power" size={22} /> {off ? t.powerOnShort : t.powerOffShort}
    </button>
  );
}

/** What the simple view shows while switched off: what that means, and the way back. */
export function PowerOffNotice({ agent }: { agent: string }) {
  const [state, set] = usePower();
  if (state !== 'off') return null;
  return (
    <div className="power-off" role="alert">
      <Icon name="power" size={40} />
      <strong>{fill(t.powerOffTitle, { agent })}</strong>
      <p>{fill(t.powerOffBody, { agent })}</p>
      <button type="button" className="simple-big power-on" onClick={() => set(true)}>
        {fill(t.powerTurnOn, { agent })}
      </button>
    </div>
  );
}
