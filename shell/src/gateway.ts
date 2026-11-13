/**
 * Client for the agent engine's WebSocket protocol, spoken through faro-core's
 * authenticated bridge at /gateway. The browser holds no engine credential:
 * the passkey session cookie authorizes the upgrade and faro-core vouches for
 * the owner upstream.
 */

export type ConnectionStatus = 'connecting' | 'online' | 'offline' | 'signed-out';

export interface ChatEvent {
  runId: string;
  sessionKey: string;
  state: 'status' | 'delta' | 'final' | 'aborted' | 'error';
  phase?: string;
  deltaText?: string;
  message?: unknown;
  errorMessage?: string;
}

interface Frame {
  type: 'req' | 'res' | 'event';
  id?: string;
  ok?: boolean;
  payload?: unknown;
  error?: { message?: string; code?: string };
  event?: string;
}

interface Pending {
  resolve(value: unknown): void;
  reject(reason: Error): void;
  timer: number;
}

const REQUEST_TIMEOUT_MS = 30_000;
/** Close code faro-core uses when the session behind a live bridge ends. */
const SESSION_ENDED = 4401;

export class Gateway {
  private ws: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private counter = 0;
  private attempts = 0;
  private retryTimer: number | undefined;
  private stopped = false;
  private everConnected = false;

  onStatus: (status: ConnectionStatus) => void = () => {};
  onChat: (event: ChatEvent) => void = () => {};
  onReady: () => void = () => {};
  /** Every other engine event, for callers that follow more than the chat stream. */
  onEvent: (event: string, payload: unknown) => void = () => {};

  start(): void {
    this.stopped = false;
    this.open();
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onVisible);
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.retryTimer);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onVisible);
    this.ws?.close(1000);
    this.ws = null;
    this.failPending('Disconnected');
  }

  /** Phones suspend sockets in the background; reconnect as soon as we are visible again. */
  private onVisible = (): void => {
    if (this.stopped || document.visibilityState !== 'visible') return;
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      window.clearTimeout(this.retryTimer);
      this.attempts = 0;
      this.open();
    }
  };

  private open(): void {
    this.onStatus('connecting');
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/gateway`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onmessage = (message) => {
      let frame: Frame;
      try {
        frame = JSON.parse(String(message.data)) as Frame;
      } catch {
        return;
      }
      if (frame.type === 'event') {
        if (frame.event === 'connect.challenge') void this.handshake();
        else if (frame.event === 'chat') this.onChat(frame.payload as ChatEvent);
        else if (frame.event) this.onEvent(frame.event, frame.payload);
        return;
      }
      if (frame.type === 'res' && frame.id) {
        const entry = this.pending.get(frame.id);
        if (!entry) return;
        this.pending.delete(frame.id);
        window.clearTimeout(entry.timer);
        if (frame.ok) entry.resolve(frame.payload);
        else entry.reject(new Error(frame.error?.message ?? 'Request failed'));
      }
    };

    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.failPending('Connection lost');
      if (this.stopped) return;
      if (event.code === SESSION_ENDED) return this.onStatus('signed-out');
      this.onStatus('offline');
      void this.scheduleRetry();
    };
  }

  private async scheduleRetry(): Promise<void> {
    // A refused upgrade looks like any other failure to the browser, so ask
    // faro-core whether we are still signed in before retrying forever.
    if (!this.everConnected || this.attempts >= 1) {
      try {
        const response = await fetch('/api/state', { credentials: 'same-origin' });
        const state = (await response.json()) as { authenticated?: boolean };
        if (response.ok && state.authenticated === false) return this.onStatus('signed-out');
      } catch {
        /* offline: keep retrying */
      }
    }
    if (this.stopped) return;
    const delay = Math.min(10_000, 400 * 2 ** this.attempts) * (0.75 + Math.random() * 0.5);
    this.attempts += 1;
    this.retryTimer = window.setTimeout(() => this.open(), delay);
  }

  private async handshake(): Promise<void> {
    try {
      await this.request('connect', {
        minProtocol: 3,
        maxProtocol: 4,
        client: { id: 'openclaw-control-ui', version: '0.1.0', platform: 'web', mode: 'ui' },
        role: 'operator',
        scopes: ['operator.read', 'operator.write', 'operator.admin'],
        caps: [],
        locale: navigator.language,
        userAgent: 'faro-shell/0.1.0',
      });
      this.attempts = 0;
      this.everConnected = true;
      this.onStatus('online');
      this.onReady();
    } catch {
      this.ws?.close();
    }
  }

  private failPending(reason: string): void {
    for (const entry of this.pending.values()) {
      window.clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
  }

  /** `timeoutMs: 0` waits indefinitely, for calls that block on a person (sign-in wizards). */
  request<T = unknown>(method: string, params: unknown = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return reject(new Error('Not connected'));
      const id = `f${++this.counter}`;
      const timer = timeoutMs
        ? window.setTimeout(() => {
            this.pending.delete(id);
            reject(new Error('The agent engine did not answer in time'));
          }, timeoutMs)
        : 0;
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      ws.send(JSON.stringify({ type: 'req', id, method, params }));
    });
  }
}

/** Assistant and user messages carry either a string or typed content parts. */
export function messageText(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) =>
      part && typeof part === 'object' && (part as { type?: string }).type === 'text'
        ? String((part as { text?: unknown }).text ?? '')
        : '',
    )
    .join('');
}
