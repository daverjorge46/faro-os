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

/** A phone, or anything with a narrow screen: the desktop is reshaped to it while in hand. */
const onPhone = () => matchMedia('(max-width: 760px), (pointer: coarse)').matches;

/** The size the desktop goes back to when the phone lets go: the agent works on a full-size screen. */
const FULL = { width: 1920, height: 1080 };

/**
 * Asks the desktop to go back to full size: a brief, invisible connection of
 * that size, which the desktop takes as the size to have.
 */
async function restoreSize(request: <T>(method: string, params?: unknown) => Promise<T>): Promise<void> {
  const observed = await request<Observed>('desktop.observe', { source: { kind: 'host' }, control: true });
  const { default: RFB } = await import('@novnc/novnc/core/rfb.js');
  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:-${FULL.width + 100}px;top:0;width:${FULL.width}px;height:${FULL.height}px;overflow:hidden;`;
  document.body.append(box);
  const client = new RFB(box, `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${observed.wsPath}`, {
    ...(observed.vncPassword ? { credentials: { password: observed.vncPassword } } : {}),
    shared: true,
  });
  // Not view-only: a view-only connection is not allowed to ask for a size. Nothing is clicked or typed through it.
  client.viewOnly = false;
  client.resizeSession = true;
  await new Promise((resolve) => {
    client.addEventListener('connect', () => window.setTimeout(resolve, 1500));
    client.addEventListener('disconnect', resolve);
    window.setTimeout(resolve, 8000);
  });
  client.disconnect();
  box.remove();
  await request('desktop.release', { wsPath: observed.wsPath }).catch(() => undefined);
}

/**
 * The agent's own desktop on the server, live: the screen it works on, with
 * its browser. Watching is the default; taking control lets the owner click
 * and type there, to sign in to a site with their own hands, so that no
 * password ever passes through the agent or the conversation.
 */
export function Desktop({ agent, onWeb }: { agent: string; onWeb?: () => void }) {
  const source = useContext(FileSourceContext);
  const screen = useRef<HTMLDivElement>(null);
  const rfb = useRef<import('@novnc/novnc/core/rfb.js').default | null>(null);
  const typing = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>('connecting');
  const [control, setControl] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const resized = useRef(false);
  const retries = useRef(0);
  const tookBack = useRef(false);
  const sized = useRef(false);
  const [text, setText] = useState('');
  const controlNow = useRef(false);
  const canControl = useRef(true);
  const phone = onPhone();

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
        const observed = await source.request<Observed>('desktop.observe', { source: { kind: 'host' }, control: true });
        wsPath = observed.wsPath;
        const { default: RFB } = await import('@novnc/novnc/core/rfb.js');
        if (!live || !screen.current) return;
        screen.current.replaceChildren();
        client = new RFB(screen.current, `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${wsPath}`, {
          ...(observed.vncPassword ? { credentials: { password: observed.vncPassword } } : {}),
          shared: true,
        });
        canControl.current = observed.control !== false;
        // On a phone the screen takes the phone's shape while it is open here, so its browser lays pages out
        // for a phone; on a computer it stays a computer's screen. Asking for a size needs a connection that
        // is not view-only, so a phone starts with one and only then goes back to watching.
        client.resizeSession = phone && !sized.current;
        client.viewOnly = !(phone || (controlNow.current && canControl.current));
        if (phone) {
          resized.current = true;
          sized.current = true;
        }
        client.scaleViewport = true;
        client.focusOnClick = true;
        client.background = 'transparent';
        client.addEventListener('connect', () => {
          if (!live) return;
          setPhase('live');
          if (phone)
            window.setTimeout(() => {
              if (!client || !live) return;
              // The size is asked for once. Asking again each time the phone's screen changes (the keyboard
              // opening, the address bar hiding) resized the desktop over and over, and each resize ends the connection.
              client.resizeSession = false;
              client.viewOnly = !(controlNow.current && canControl.current);
            }, 2000);
          // On a computer, a screen a phone left narrow (the app closed before it could give it back) is made full size again.
          // Once per opening only: if a phone is using the screen at the same time, it keeps it rather
          // than the two of them taking it from each other.
          if (!phone && !tookBack.current)
            window.setTimeout(() => {
              const canvas = screen.current?.querySelector('canvas');
              if (!live || !canvas || canvas.width >= 1280 || tookBack.current) return;
              tookBack.current = true;
              void restoreSize(source.request).catch(() => undefined);
            }, 1500);
        });
        // A change of the screen's size ends every connection to it: come back on our own, a few times.
        client.addEventListener('disconnect', () => {
          if (!live) return;
          if (retries.current < 4) {
            retries.current += 1;
            setPhase('connecting');
            window.setTimeout(() => live && setAttempt((n) => n + 1), 1200);
          } else setPhase('ended');
        });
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
      // Back to full size for the agent once the phone lets go.
      if (resized.current) {
        resized.current = false;
        void restoreSize(source.request).catch(() => undefined);
      }
    };
  }, [source, attempt, phone]);

  // Taking or giving back the mouse and keyboard changes nothing else: same connection, same size.
  useEffect(() => {
    controlNow.current = control;
    if (rfb.current) rfb.current.viewOnly = !(control && canControl.current);
  }, [control]);


  // A phone has no keys until a text box is focused: what is typed there is sent on, key by key.
  const send = (keysym: number) => {
    rfb.current?.sendKey(keysym, null, true);
    rfb.current?.sendKey(keysym, null, false);
  };
  const write = (words: string) => {
    for (const char of words) send(char === '\n' ? ENTER : keysymOf(char));
  };
  // A phone's keyboard composes words before it settles them; sending as it types lost what was written.
  // The text is written on the desktop as a whole, when the person says so.
  const onType = () => {
    if (!text) return;
    write(text);
    setText('');
  };
  const paste = () => {
    void navigator.clipboard
      ?.readText()
      .then((pasted) => pasted && write(pasted))
      .catch(() => setError(t.deskNoClipboard));
  };

  return (
    <section className={`pane desk${phone ? ' in-hand' : ''}`}>
      <header className="pane-head desk-head">
        <div>
          <h2>{t.deskTitle}</h2>
          <p className="muted small">{phase === 'live' ? (control ? t.deskControlling : fill(t.deskWatching, { agent })) : phase === 'connecting' ? t.chatConnecting : phase === 'ended' ? t.deskEnded : t.deskUnavailable}</p>
        </div>
        {onWeb && (
          <button type="button" className="desk-toggle" onClick={onWeb}>
            {t.deskWeb}
          </button>
        )}
        {phase === 'live' || phase === 'connecting' ? (
          <button type="button" className={`desk-toggle${control ? ' on' : ''}`} onClick={() => setControl(!control)} aria-pressed={control}>
            {control ? t.deskRelease : t.deskTake}
          </button>
        ) : (
          <button type="button" className="desk-toggle" onClick={() => ((retries.current = 0), setAttempt(attempt + 1))}>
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
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                onType();
              }}
            />
            <button type="button" className="desk-write" onClick={onType} disabled={!text}>
              {t.deskWrite}
            </button>
            <button type="button" onClick={() => send(TAB)} title="Tab">
              ⇥
            </button>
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
        {!phone && <p className="muted small desk-note">{control ? t.deskControlNote : fill(t.deskWatchNote, { agent })}</p>}
      </div>
    </section>
  );
}
