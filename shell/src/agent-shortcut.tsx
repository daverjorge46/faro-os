import { useCallback, useState } from 'react';
import { fill, t } from './i18n.ts';

/**
 * The agent on the phone's home screen under its own name and picture ("Luna"), from Faro Phone.
 * Android installs the app under the name it was built with (the app YoYoClaw hands out is one app
 * for everyone, so it installs as "YoYoClaw"); a shortcut can carry any name and picture, and the
 * person confirms it on the home screen. Only inside Faro Phone, and only when the person taps.
 */
interface ShortcutApp {
  agentShortcut?(): string;
  pinAgent?(name: string, picture: string): string;
}

type ShortcutState = 'pinned' | 'ask' | 'asked' | 'unsupported' | '';

function app(): ShortcutApp | undefined {
  return (window as unknown as { FaroPhone?: ShortcutApp }).FaroPhone;
}

function current(): ShortcutState {
  try {
    const state = app()?.agentShortcut?.() ?? '';
    return state === 'pinned' || state === 'ask' || state === 'unsupported' ? state : '';
  } catch {
    return '';
  }
}

/** The agent's picture as base64 (a picture on this Faro or one already inline), or '' for its initial. */
async function pictureOf(avatar: string): Promise<string> {
  if (avatar.startsWith('data:image/')) return avatar.slice(avatar.indexOf(',') + 1);
  if (!avatar.startsWith('/') || avatar.startsWith('//')) return '';
  try {
    const answer = await fetch(avatar, { credentials: 'same-origin' });
    if (!answer.ok) return '';
    const blob = await answer.blob();
    if (!blob.type.startsWith('image/') || blob.size > 3 * 1024 * 1024) return '';
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

export function useAgentShortcut(agent: string, avatar: string) {
  const [state, setState] = useState<ShortcutState>(current);
  const [busy, setBusy] = useState(false);
  const pin = useCallback(async () => {
    const phone = app();
    if (!phone?.pinAgent || busy) return;
    setBusy(true);
    const picture = await pictureOf(avatar);
    let after = '';
    try {
      after = phone.pinAgent(agent, picture);
    } catch {
      after = 'unsupported';
    }
    setBusy(false);
    setState(after === 'pinned' || after === 'asked' ? after : after === 'unsupported' ? 'unsupported' : current());
  }, [agent, avatar, busy]);
  return { state, busy, pin };
}

const OFFERED_KEY = 'faro.agentShortcutOffered';

function offered(): boolean {
  try {
    return localStorage.getItem(OFFERED_KEY) === '1';
  } catch {
    return true;
  }
}

/** Once, in the chat of Faro Phone: the offer to put the agent on the home screen. */
export function AgentShortcutOffer({ agent, avatar }: { agent: string; avatar: string }) {
  const { state, busy, pin } = useAgentShortcut(agent, avatar);
  const [hidden, setHidden] = useState(offered);
  if (hidden || !agent || (state !== 'ask' && state !== 'asked')) return null;
  // Answered once (yes or not now), it is not offered again: the profile keeps the button.
  const remember = () => {
    try {
      localStorage.setItem(OFFERED_KEY, '1');
    } catch {
      /* private mode: offered again next time */
    }
  };
  const done = () => {
    remember();
    setHidden(true);
  };
  return (
    <div className="chat-brainless agent-shortcut-offer" role="status">
      <span>{state === 'asked' ? t.shortcutAsked : fill(t.shortcutOffer, { agent })}</span>
      {state === 'asked' ? (
        <button type="button" onClick={done}>
          {t.shortcutOk}
        </button>
      ) : (
        <>
          <button type="button" onClick={() => { remember(); void pin(); }} disabled={busy}>
            {t.shortcutYes}
          </button>
          <button type="button" className="quiet" onClick={done}>
            {t.shortcutLater}
          </button>
        </>
      )}
    </div>
  );
}

/** In the agent's profile: put it on the home screen, or bring its name and picture up to date there. */
export function AgentShortcutButton({ agent, avatar }: { agent: string; avatar: string }) {
  const { state, busy, pin } = useAgentShortcut(agent, avatar);
  if (state === '' || state === 'unsupported') return null;
  return (
    <div className="agent-shortcut">
      <button type="button" className="desk-toggle" onClick={() => void pin()} disabled={busy}>
        {state === 'pinned' ? fill(t.shortcutUpdate, { agent }) : fill(t.shortcutAdd, { agent })}
      </button>
      {state === 'pinned' && <small className="muted">{fill(t.shortcutPinned, { agent })}</small>}
      {state === 'asked' && <small className="muted">{t.shortcutAsked}</small>}
    </div>
  );
}
