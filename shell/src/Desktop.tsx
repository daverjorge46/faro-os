import { useContext, useEffect, useRef, useState } from 'react';
import { FileSourceContext } from './ChatFiles.tsx';
import { fill, t } from './i18n.ts';

interface Observed {
  wsPath: string;
  control?: boolean;
  vncPassword?: string;
}

type Phase = 'connecting' | 'live' | 'ended' | 'unavailable';

/** A character as the remote desktop's keyboard names it. */
function keysymOf(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  return code < 0x100 ? code : 0x01000000 + code;
}
const ENTER = 0xff0d;
const BACKSPACE = 0xff08;
const TAB = 0xff09;
const ESCAPE = 0xff1b;

/**
 * The agent's own desktop on the server, live: the screen it works on, with
 * its browser. Watching is the default; taking control lets the owner click
 * and type there, to sign in to a site with their own hands, so that no
 * password ever passes through the agent or the conversation.
 */
export function Desktop({ agent }: { agent: string }) {
  const source = useContext(FileSourceContext);
  const screen = useRef<HTMLDivElement>(null);
  const rfb = useRef<import('@novnc/novnc/core/rfb.js').default | null>(null);
  const typing = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>('connecting');
  const [control, setControl] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!source || !screen.current) return;
    let live = true;
    let wsPath = '';
    let client: import('@novnc/novnc/core/rfb.js').default | null = null;
    setPhase('connecting');
    setError('');
    void (async () => {
      try {
        // The engine hands out a short-lived address for its screen, and says whether it may be acted on.
        const observed = await source.request<Observed>('desktop.observe', { source: { kind: 'host' }, control });
        wsPath = observed.wsPath;
        const { default: RFB } = await import('@novnc/novnc/core/rfb.js');
        if (!live || !screen.current) return;
        screen.current.replaceChildren();
        client = new RFB(screen.current, `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${wsPath}`, {
          ...(observed.vncPassword ? { credentials: { password: observed.vncPassword } } : {}),
          shared: true,
        });
        client.viewOnly = !(control && observed.control !== false);
        client.scaleViewport = true;
        client.focusOnClick = true;
        client.background = 'transparent';
        client.addEventListener('connect', () => live && setPhase('live'));
        client.addEventListener('disconnect', () => live && setPhase('ended'));
        client.addEventListener('securityfailure', () => live && setPhase('unavailable'));
        rfb.current = client;
      } catch (e) {
        if (!live) return;
        setError(e instanceof Error ? e.message : 'error');
        setPhase('unavailable');
      }
    })();
    return () => {
      live = false;
      rfb.current = null;
      client?.disconnect();
      if (wsPath) void source.request('desktop.release', { wsPath }).catch(() => undefined);
    };
  }, [source, control, attempt]);

  // A phone has no keys until a text box is focused: what is typed there is sent on, key by key.
  const send = (keysym: number) => {
    rfb.current?.sendKey(keysym, null, true);
    rfb.current?.sendKey(keysym, null, false);
  };
  const onType = (text: string) => {
    for (const char of text) send(char === '\n' ? ENTER : keysymOf(char));
    if (typing.current) typing.current.value = '';
  };
  const paste = () => {
    void navigator.clipboard
      ?.readText()
      .then((text) => text && onType(text))
      .catch(() => setError(t.deskNoClipboard));
  };

  return (
    <section className="pane desk">
      <header className="pane-head desk-head">
        <div>
          <h2>{t.deskTitle}</h2>
          <p className="muted small">{phase === 'live' ? (control ? t.deskControlling : fill(t.deskWatching, { agent })) : phase === 'connecting' ? t.chatConnecting : phase === 'ended' ? t.deskEnded : t.deskUnavailable}</p>
        </div>
        {phase === 'live' || phase === 'connecting' ? (
          <button type="button" className={`desk-toggle${control ? ' on' : ''}`} onClick={() => setControl(!control)} aria-pressed={control}>
            {control ? t.deskRelease : t.deskTake}
          </button>
        ) : (
          <button type="button" className="desk-toggle" onClick={() => setAttempt(attempt + 1)}>
            {t.deskRetry}
          </button>
        )}
      </header>
      <div className="desk-body">
        {error && <p className="conv-error">{error}</p>}
        <div className={`desk-screen${control ? ' control' : ''}`} ref={screen} />
        {control && phase === 'live' && (
          <div className="desk-keys">
            <input
              ref={typing}
              type="text"
              placeholder={t.deskType}
              aria-label={t.deskType}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              onInput={(e) => onType((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                const key = e.key === 'Enter' ? ENTER : e.key === 'Backspace' ? BACKSPACE : e.key === 'Tab' ? TAB : e.key === 'Escape' ? ESCAPE : 0;
                if (!key) return;
                e.preventDefault();
                send(key);
              }}
            />
            <button type="button" onClick={() => send(ENTER)}>
              ↵
            </button>
            <button type="button" onClick={() => send(BACKSPACE)}>
              ⌫
            </button>
            <button type="button" onClick={paste}>
              {t.deskPaste}
            </button>
          </div>
        )}
        <p className="muted small desk-note">{control ? t.deskControlNote : fill(t.deskWatchNote, { agent })}</p>
      </div>
    </section>
  );
}
