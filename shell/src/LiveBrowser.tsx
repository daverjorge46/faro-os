import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react';
import { fill, t } from './i18n.ts';

interface Tab {
  id: string;
  title: string;
  url: string;
}

interface Frame {
  width: number;
  height: number;
}

type Phase = 'connecting' | 'live' | 'off';

/** A phone, or anything with a narrow screen: the page is shaped to it. */
const onPhone = () => matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const TAB_KEY = 'faro.browser-tab';

/** What the person typed in the address bar: an address, or words to search for. */
export function addressOf(input: string): string {
  const text = input.trim();
  if (!text) return 'about:blank';
  if (/^https?:\/\//i.test(text) || text === 'about:blank') return text;
  if (!/\s/.test(text) && /^[^\s/]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(text)) return `https://${text}`;
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

/** Keys the page needs by name: what the phone keyboard cannot type as text. */
const KEYS: Record<string, { key: string; code: string; keyCode: number }> = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
};

/** One page of the shared browser, spoken to over Chrome's DevTools protocol through Faro. */
class PageLine {
  private ws: WebSocket;
  private next = 1;
  private waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  onEvent: (method: string, params: Record<string, unknown>) => void = () => undefined;
  onClose: () => void = () => undefined;
  ready: Promise<void>;

  constructor(id: string) {
    const url = new URL(`/faro/api/browser/cdp/${id}`, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    this.ws = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error('closed'));
    });
    this.ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };
      if (message.id !== undefined) {
        const waiter = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.error) waiter?.reject(new Error(message.error.message ?? 'error'));
        else waiter?.resolve(message.result);
      } else if (message.method) this.onEvent(message.method, message.params ?? {});
    };
    this.ws.onclose = () => {
      for (const waiter of this.waiting.values()) waiter.reject(new Error('closed'));
      this.waiting.clear();
      this.onClose();
    };
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('closed'));
    const id = this.next++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise<T>((resolve, reject) => this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject }));
  }

  /** Input that needs no answer: sent and forgotten, so a fast finger is not held up. */
  fire(method: string, params: Record<string, unknown> = {}): void {
    void this.call(method, params).catch(() => undefined);
  }

  close(): void {
    this.onClose = () => undefined;
    this.ws.close();
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/faro/api/browser/${path}`, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const body = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw Object.assign(new Error(body.error ?? String(response.status)), { status: response.status });
  return body;
}

/**
 * The browser the owner shares with the agent, as a page and nothing else: on a
 * phone the page takes the phone's own shape (and the mobile version of sites),
 * on a computer it is a desktop page the size of the pane. Touch, scroll and
 * type go straight to the page; the agent keeps working in the same browser.
 */
export function LiveBrowser({ agent, onDesktop }: { agent: string; onDesktop: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const line = useRef<PageLine | null>(null);
  const frame = useRef<Frame>({ width: 1, height: 1 });
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const typing = useRef<HTMLInputElement>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [current, setCurrent] = useState<string>(() => localStorage.getItem(TAB_KEY) ?? '');
  const [phase, setPhase] = useState<Phase>('connecting');
  const [error, setError] = useState('');
  const [address, setAddress] = useState('');
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [showTabs, setShowTabs] = useState(false);
  const [text, setText] = useState('');
  const [keys, setKeys] = useState(false);
  const [phone, setPhone] = useState(onPhone);
  const [attempt, setAttempt] = useState(0);
  const known = useRef<string[]>([]);

  // ---- the tabs: listed every few seconds, so a page the agent or a sign-in opens shows up ----
  const loadTabs = useCallback(async () => {
    try {
      const { tabs: list } = await api<{ tabs: Tab[] }>('tabs');
      if (list.length === 0) {
        const { tab } = await api<{ tab: Tab }>('tabs', { method: 'POST', body: JSON.stringify({ url: 'https://www.google.com' }) });
        list.push(tab);
      }
      const ids = list.map((tab) => tab.id);
      const fresh = ids.filter((id) => known.current.length > 0 && !known.current.includes(id));
      known.current = ids;
      setTabs(list);
      setError('');
      setCurrent((was) => {
        // A page that just opened (a sign-in window, a link the agent opened) is the one to look at.
        const pick = fresh[fresh.length - 1] ?? (ids.includes(was) ? was : ids[0]!);
        localStorage.setItem(TAB_KEY, pick);
        return pick;
      });
    } catch (e) {
      setPhase('off');
      setError((e as { status?: number }).status === 503 ? t.webOff : e instanceof Error ? e.message : 'error');
    }
  }, []);

  useEffect(() => {
    void loadTabs();
    const timer = window.setInterval(() => document.visibilityState === 'visible' && void loadTabs(), 3_000);
    return () => window.clearInterval(timer);
  }, [loadTabs, attempt]);

  useEffect(() => {
    const media = matchMedia('(max-width: 760px), (pointer: coarse)');
    const change = () => setPhone(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  // ---- one page, shaped to this screen and streamed to it ------------------------------
  useEffect(() => {
    const host = stage.current;
    if (!current || !host) return;
    let live = true;
    let resizeTimer = 0;
    setPhase('connecting');
    const page = new PageLine(current);
    line.current = page;

    const shape = async (first: boolean) => {
      const box = host.getBoundingClientRect();
      const width = Math.max(240, Math.round(box.width));
      const height = Math.max(240, Math.round(box.height));
      const scale = Math.min(window.devicePixelRatio || 1, 3);
      await page.call('Page.stopScreencast').catch(() => undefined);
      if (phone) {
        let wide = false;
        if (first) {
          const shown = await page.call<{ result?: { value?: number } }>('Runtime.evaluate', { expression: 'innerWidth', returnByValue: true }).catch(() => ({}));
          wide = ((shown as { result?: { value?: number } }).result?.value ?? 0) > width + 80;
        }
        await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: true, screenWidth: width, screenHeight: height });
        await page.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        await page.call('Emulation.setUserAgentOverride', { userAgent: navigator.userAgent, platform: 'Android' });
        // A page laid out for a computer is fetched again, so sites send their phone version.
        if (wide) await page.call('Page.reload');
      } else {
        await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false });
      }
      frame.current = { width, height };
      await page.call('Page.startScreencast', { format: 'jpeg', quality: phone ? 70 : 80, maxWidth: Math.round(width * scale), maxHeight: Math.round(height * scale), everyNthFrame: 1 });
    };

    page.onEvent = (method, params) => {
      if (method === 'Page.screencastFrame') {
        if (picture.current) picture.current.src = `data:image/jpeg;base64,${String(params.data)}`;
        const meta = params.metadata as { deviceWidth?: number; deviceHeight?: number } | undefined;
        if (meta?.deviceWidth && meta.deviceHeight) frame.current = { width: meta.deviceWidth, height: meta.deviceHeight };
        page.fire('Page.screencastFrameAck', { sessionId: params.sessionId });
        if (live) setPhase('live');
      } else if (method === 'Page.frameNavigated') {
        const f = params.frame as { parentId?: string; url?: string } | undefined;
        if (f && !f.parentId && f.url) setAddress(f.url);
      } else if (method === 'Page.frameStartedLoading') setLoading(true);
      else if (method === 'Page.loadEventFired' || method === 'Page.frameStoppedLoading') {
        setLoading(false);
        page.call<{ result?: { value?: string } }>('Runtime.evaluate', { expression: 'document.title', returnByValue: true }).then((r) => setTitle(r.result?.value ?? ''), () => undefined);
      }
    };
    page.onClose = () => {
      if (!live) return;
      setPhase('connecting');
      // The page was closed (by the agent, a sign-in finishing): look again at what is open.
      window.setTimeout(() => live && void loadTabs().then(() => setAttempt((n) => n + 1)), 800);
    };

    page.ready
      .then(async () => {
        await page.call('Page.enable');
        await page.call('Runtime.enable').catch(() => undefined);
        const history = await page.call<{ currentIndex: number; entries: Array<{ url: string; title: string }> }>('Page.getNavigationHistory');
        const entry = history.entries[history.currentIndex];
        if (entry) {
          setAddress(entry.url);
          setTitle(entry.title);
        }
        await shape(true);
      })
      .catch(() => live && setPhase('connecting'));

    const observer = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => live && void shape(false).catch(() => undefined), 350);
    });
    observer.observe(host);
    return () => {
      live = false;
      window.clearTimeout(resizeTimer);
      observer.disconnect();
      // Letting go clears this screen's shape: the agent goes on with an ordinary desktop browser.
      page.close();
      if (line.current === page) line.current = null;
    };
  }, [current, phone, attempt, loadTabs]);

  // ---- touch, mouse and wheel, in the page's own coordinates ---------------------------
  const point = (clientX: number, clientY: number) => {
    const img = picture.current;
    if (!img) return { x: 0, y: 0 };
    const box = img.getBoundingClientRect();
    const { width, height } = frame.current;
    const scale = Math.min(box.width / width, box.height / height);
    const left = box.left + (box.width - width * scale) / 2;
    const top = box.top + (box.height - height * scale) / 2;
    return { x: Math.max(0, Math.min(width, (clientX - left) / scale)), y: Math.max(0, Math.min(height, (clientY - top) / scale)) };
  };
  const sendTouches = (type: string) => {
    line.current?.fire('Input.dispatchTouchEvent', { type, touchPoints: [...touches.current.entries()].map(([id, p]) => ({ x: p.x, y: p.y, id })) });
  };
  const buttonsOf = (event: ReactPointerEvent) => (event.buttons & 1 ? 'left' : event.buttons & 2 ? 'right' : 'none');
  const onDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const p = point(event.clientX, event.clientY);
    if (event.pointerType === 'touch' || event.pointerType === 'pen') {
      touches.current.set(event.pointerId, p);
      sendTouches('touchStart');
    } else {
      stage.current?.focus();
      line.current?.fire('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: event.button === 2 ? 'right' : 'left', clickCount: event.detail || 1 });
    }
  };
  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = point(event.clientX, event.clientY);
    if (touches.current.has(event.pointerId)) {
      touches.current.set(event.pointerId, p);
      sendTouches('touchMove');
    } else if (event.pointerType === 'mouse') {
      line.current?.fire('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: buttonsOf(event) });
    }
  };
  const onUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = point(event.clientX, event.clientY);
    if (touches.current.has(event.pointerId)) {
      touches.current.delete(event.pointerId);
      sendTouches(touches.current.size ? 'touchMove' : 'touchEnd');
      // A tap on a field opens the phone's keyboard here, where it can type into the page.
      if (touches.current.size === 0) window.setTimeout(checkTyping, 250);
    } else if (event.pointerType === 'mouse') {
      line.current?.fire('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: event.button === 2 ? 'right' : 'left', clickCount: event.detail || 1 });
      if (phone) window.setTimeout(checkTyping, 250);
    }
  };
  const onCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!touches.current.delete(event.pointerId)) return;
    line.current?.fire('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  };
  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const p = point(event.clientX, event.clientY);
    line.current?.fire('Input.dispatchMouseEvent', { type: 'mouseWheel', x: p.x, y: p.y, deltaX: event.deltaX, deltaY: event.deltaY });
  };
  const checkTyping = () => {
    line.current
      ?.call<{ result?: { value?: boolean } }>('Runtime.evaluate', {
        expression: "(() => { const e = document.activeElement; return !!e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)); })()",
        returnByValue: true,
      })
      .then((r) => {
        if (r.result?.value) {
          setKeys(true);
          window.setTimeout(() => typing.current?.focus(), 50);
        }
      })
      .catch(() => undefined);
  };

  // ---- typing --------------------------------------------------------------------------
  const press = (name: string, modifiers = 0) => {
    const k = KEYS[name];
    if (!k) return;
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers };
    line.current?.fire('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base, ...(name === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) });
    if (name === 'Enter') line.current?.fire('Input.dispatchKeyEvent', { type: 'char', ...base, text: '\r', unmodifiedText: '\r' });
    line.current?.fire('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  const write = (words: string) => words && line.current?.fire('Input.insertText', { text: words });
  // A phone keyboard composes words before settling them: the text goes to the page as a whole.
  const onWrite = () => {
    write(text);
    setText('');
  };
  const paste = () => {
    void navigator.clipboard
      ?.readText()
      .then((pasted) => write(pasted))
      .catch(() => setError(t.deskNoClipboard));
  };
  // On a computer the keyboard types straight into the page while it has the focus.
  const onKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (phone) return;
    const mods = (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
    if (KEYS[event.key]) {
      event.preventDefault();
      return press(event.key, mods);
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') return;
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      write(event.key);
    }
  };
  const onPaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    write(event.clipboardData.getData('text'));
  };

  // ---- address bar and tabs ------------------------------------------------------------
  const go = (input: string) => {
    setEditing(false);
    (document.activeElement as HTMLElement | null)?.blur();
    line.current?.fire('Page.navigate', { url: addressOf(input) });
  };
  const travel = async (step: number) => {
    const page = line.current;
    if (!page) return;
    const history = await page.call<{ currentIndex: number; entries: Array<{ id: number }> }>('Page.getNavigationHistory').catch(() => null);
    const entry = history?.entries[history.currentIndex + step];
    if (entry) page.fire('Page.navigateToHistoryEntry', { entryId: entry.id });
  };
  const openTab = async () => {
    setShowTabs(false);
    try {
      const { tab } = await api<{ tab: Tab }>('tabs', { method: 'POST', body: JSON.stringify({ url: 'https://www.google.com' }) });
      known.current = [...known.current, tab.id];
      setTabs((list) => [...list, tab]);
      localStorage.setItem(TAB_KEY, tab.id);
      setCurrent(tab.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'error');
    }
  };
  const closeTab = async (id: string) => {
    await api(`tabs/${id}`, { method: 'DELETE' }).catch(() => undefined);
    void loadTabs();
  };
  const host = (() => {
    try {
      return address && address !== 'about:blank' ? new URL(address).host.replace(/^www\./, '') : '';
    } catch {
      return address;
    }
  })();

  return (
    <section className={`pane web${phone ? ' in-hand' : ''}`}>
      <form
        className="web-bar"
        onSubmit={(event) => {
          event.preventDefault();
          go(address);
        }}
      >
        <button type="button" onClick={() => void travel(-1)} aria-label={t.webBack}>
          ‹
        </button>
        {!phone && (
          <button type="button" onClick={() => void travel(1)} aria-label={t.webForward}>
            ›
          </button>
        )}
        <input
          type="text"
          inputMode="url"
          enterKeyHint="go"
          value={editing ? address : host || address}
          placeholder={t.webAddress}
          aria-label={t.webAddress}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          onFocus={(event) => {
            setEditing(true);
            window.setTimeout(() => event.target.select(), 0);
          }}
          onBlur={() => setEditing(false)}
          onChange={(event) => setAddress(event.target.value)}
        />
        <button type="button" onClick={() => line.current?.fire('Page.reload')} aria-label={t.webReload}>
          {loading ? '×' : '↻'}
        </button>
        <button type="button" className="web-count" onClick={() => setShowTabs(!showTabs)} aria-label={t.webTabs}>
          {tabs.length || 1}
        </button>
        <button type="button" onClick={onDesktop} aria-label={t.webDesktop} title={t.webDesktop}>
          🖥
        </button>
      </form>
      {loading && <div className="web-progress" aria-hidden="true" />}
      {error && <p className="conv-error">{error}</p>}
      {showTabs && (
        <ul className="web-tabs">
          {tabs.map((tab) => (
            <li key={tab.id} className={tab.id === current ? 'on' : ''}>
              <button
                type="button"
                onClick={() => {
                  localStorage.setItem(TAB_KEY, tab.id);
                  setCurrent(tab.id);
                  setShowTabs(false);
                }}
              >
                <strong>{tab.title || t.webUntitled}</strong>
                <span className="muted small">{tab.url}</span>
              </button>
              <button type="button" className="web-close" onClick={() => void closeTab(tab.id)} aria-label={t.webCloseTab}>
                ×
              </button>
            </li>
          ))}
          <li>
            <button type="button" onClick={() => void openTab()}>
              + {t.webNewTab}
            </button>
          </li>
        </ul>
      )}
      <div
        className="web-stage"
        ref={stage}
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
        onWheel={onWheel}
        onKeyDown={onKey}
        onPaste={onPaste}
        onContextMenu={(event) => event.preventDefault()}
      >
        <img ref={picture} alt={title || host} draggable={false} />
        {phase !== 'live' && (
          <div className="web-state">
            {phase === 'off' ? (
              <>
                <p>{error || t.webOff}</p>
                <button type="button" className="desk-toggle" onClick={() => setAttempt(attempt + 1)}>
                  {t.deskRetry}
                </button>
                <button type="button" className="desk-toggle" onClick={onDesktop}>
                  {t.webDesktop}
                </button>
              </>
            ) : (
              <p className="muted">{t.chatConnecting}</p>
            )}
          </div>
        )}
      </div>
      {phone && phase === 'live' && (
        <div className="desk-keys web-keys">
          {keys ? (
            <>
              <input
                ref={typing}
                type="text"
                placeholder={t.deskType}
                aria-label={t.deskType}
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (text) onWrite();
                  else press('Enter');
                }}
              />
              <button type="button" className="desk-write" onClick={onWrite} disabled={!text}>
                {t.deskWrite}
              </button>
              <button type="button" onClick={() => press('Backspace')} aria-label="Backspace">
                ⌫
              </button>
              <button type="button" onClick={() => press('Enter')} aria-label="Enter">
                ↵
              </button>
              <button type="button" onClick={() => setKeys(false)} aria-label={t.webHideKeys}>
                ⌄
              </button>
            </>
          ) : (
            <>
              <button type="button" className="web-type" onClick={() => (setKeys(true), window.setTimeout(() => typing.current?.focus(), 50))}>
                ⌨ {t.webType}
              </button>
              <button type="button" onClick={paste}>
                {t.deskPaste}
              </button>
              <button type="button" onClick={() => press('Tab')} title="Tab">
                ⇥
              </button>
            </>
          )}
        </div>
      )}
      {!phone && <p className="muted small desk-note">{fill(t.webNote, { agent })}</p>}
    </section>
  );
}
