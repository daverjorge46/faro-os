/**
 * The live channel to the agent's engine: the same WebSocket its own interface
 * uses, reached through faro-core, which checks the session and states who is
 * asking. Requests are answered by id; everything else arrives as events.
 */

export type GatewayStatus = 'connecting' | 'online' | 'offline' | 'signed-out';

export interface GatewayEvent {
  event: string;
  payload: Record<string, unknown>;
}

interface Pending {
  resolve: (payload: unknown) => void;
  reject: (error: Error) => void;
  timer: number;
}

const QUIET_EVENTS = new Set(['tick', 'health', 'presence', 'heartbeat', 'connect.challenge']);

export class Gateway {
  private ws: WebSocket | null = null;
  private seq = 0;
  private attempt = 0;
  private stopped = false;
  private retry = 0;
  private readonly pending = new Map<string, Pending>();
  private readonly handlers: { onStatus: (status: GatewayStatus) => void; onEvent: (event: GatewayEvent) => void; onReady: () => void };

  constructor(handlers: { onStatus: (status: GatewayStatus) => void; onEvent: (event: GatewayEvent) => void; onReady: () => void }) {
    this.handlers = handlers;
  }

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.retry);
    this.ws?.close(1000);
    this.ws = null;
    this.failAll('closed');
  }

  /**
   * Phones drop the connection while the app is in the background, often without
   * saying so. Called when the app is looked at again: it reconnects at once if
   * the connection is gone, and checks that it is truly alive if it seems open.
   */
  wake(): void {
    if (this.stopped) return;
    const ws = this.ws;
    if (!ws || ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CLOSED) {
      window.clearTimeout(this.retry);
      this.attempt = 0;
      this.ws = null;
      this.open();
      return;
    }
    if (ws.readyState !== WebSocket.OPEN) return;
    this.send('health', {}, 4_000).catch(() => {
      if (this.ws !== ws || this.stopped) return;
      // Open in name only: drop it without waiting for a close that may never come.
      this.ws = null;
      ws.onclose = null;
      ws.onmessage = null;
      try {
        ws.close();
      } catch {
        // already gone
      }
      this.failAll('disconnected');
      this.attempt = 0;
      this.open();
    });
  }

  private open(): void {
    this.handlers.onStatus('connecting');
    const url = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.send<unknown>(
        'connect',
        {
          minProtocol: 3,
          maxProtocol: 9,
          client: { id: 'openclaw-control-ui', version: '2.0.0', platform: 'web', mode: 'ui' },
          role: 'operator',
          scopes: ['operator.read', 'operator.write', 'operator.admin'],
          caps: ['chat', 'messages', 'sessions'],
          locale: navigator.language,
          userAgent: 'faro-os',
        },
        15_000,
      )
        .then(() => {
          if (this.ws !== ws) return;
          this.attempt = 0;
          this.handlers.onStatus('online');
          this.handlers.onReady();
        })
        .catch(() => ws.close());
    };
    ws.onmessage = (message) => {
      let frame: { type?: string; id?: string; ok?: boolean; payload?: unknown; error?: { message?: string }; event?: string };
      try {
        frame = JSON.parse(String(message.data)) as typeof frame;
      } catch {
        return;
      }
      if (frame.type === 'res' && frame.id) {
        const waiting = this.pending.get(frame.id);
        if (!waiting) return;
        this.pending.delete(frame.id);
        window.clearTimeout(waiting.timer);
        if (frame.ok) waiting.resolve(frame.payload);
        else waiting.reject(new Error(frame.error?.message ?? 'Request failed'));
      } else if (frame.type === 'event' && frame.event && !QUIET_EVENTS.has(frame.event)) {
        this.handlers.onEvent({ event: frame.event, payload: (frame.payload ?? {}) as Record<string, unknown> });
      }
    };
    ws.onclose = (close) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.failAll('disconnected');
      if (this.stopped) return;
      // faro-core closes with 4401 when the Faro session ended.
      if (close.code === 4401) return this.handlers.onStatus('signed-out');
      this.handlers.onStatus('offline');
      const wait = Math.min(10_000, 400 * 2 ** this.attempt++) * (0.75 + Math.random() / 2);
      this.retry = window.setTimeout(() => this.open(), wait);
    };
  }

  private failAll(reason: string): void {
    for (const waiting of this.pending.values()) {
      window.clearTimeout(waiting.timer);
      waiting.reject(new Error(reason));
    }
    this.pending.clear();
  }

  private send<T>(method: string, params: unknown, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return reject(new Error('disconnected'));
      const id = `f${++this.seq}`;
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('timeout'));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (payload: unknown) => void, reject, timer });
      ws.send(JSON.stringify({ type: 'req', id, method, params }));
    });
  }

  request<T>(method: string, params: unknown = {}, timeoutMs = 30_000): Promise<T> {
    return this.send<T>(method, params, timeoutMs);
  }
}
