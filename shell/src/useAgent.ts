import { useCallback, useEffect, useRef, useState } from 'react';
import { Gateway, messageText } from './gateway.ts';
import type { ChatEvent, ConnectionStatus } from './gateway.ts';
import { fill, t } from './i18n.ts';
import { stripVoiceNote, withVoiceNote } from './speech.ts';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'notice';
  text: string;
  streaming?: boolean;
  error?: boolean;
}

/** `listening` is only used for the voice stage's presence indicator. */
export type RunPhase = 'idle' | 'preparing' | 'model' | 'answering' | 'listening';

/** One continuous conversation with the main agent; "new conversation" resets it. */
const SESSION_KEY = 'agent:main:faro';

function fromHistory(raw: unknown[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  raw.forEach((entry, index) => {
    const role = (entry as { role?: string } | null)?.role;
    if (role !== 'user' && role !== 'assistant') return;
    // A spoken message carries a note for the agent; the owner only said the words before it.
    const text = (role === 'user' ? stripVoiceNote(messageText(entry)) : messageText(entry)).trim();
    if (text) out.push({ id: `h${index}`, role, text });
  });
  return out;
}

/** How long one wait for a run may block before asking again. */
const WAIT_SLICE_MS = 60_000;

export function useAgent(onSignedOut: () => void, agentName: string) {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [phase, setPhase] = useState<RunPhase>('idle');
  /** What the agent is doing right now (the tool it is using), when the engine says. */
  const [activity, setActivity] = useState('');
  const name = useRef(agentName);
  name.current = agentName;
  const gateway = useRef<Gateway | null>(null);
  const activeRun = useRef<string | null>(null);
  const signedOut = useRef(onSignedOut);
  signedOut.current = onSignedOut;

  useEffect(() => {
    const gw = new Gateway();
    gateway.current = gw;

    gw.onStatus = (next) => {
      setStatus(next);
      if (next === 'signed-out') signedOut.current();
      if (next !== 'online') {
        // A run cannot be followed across a dropped socket; history reload restores its outcome.
        activeRun.current = null;
        setPhase('idle');
      }
    };

    gw.onReady = () => {
      reload.current();
      // Tool activity is only sent to connections that ask for it.
      void gw.request('sessions.subscribe', {}).catch(() => undefined);
      syncName.current();
    };

    gw.onEvent = (event, payload) => {
      // Tool use arrives as its own event; the name and phase live under `data`.
      const tool = payload as { stream?: string; sessionKey?: string; data?: { phase?: string; name?: string } } | undefined;
      if ((event !== 'session.tool' && event !== 'agent') || tool?.stream !== 'tool' || tool.sessionKey !== SESSION_KEY) return;
      setActivity(tool.data?.phase === 'start' || tool.data?.phase === 'update' ? (tool.data.name ?? '') : '');
    };

    gw.onChat = (event: ChatEvent) => {
      if (event.sessionKey !== SESSION_KEY) return;
      const id = `r${event.runId}`;
      const upsert = (update: (current: ChatMessage | undefined) => ChatMessage) =>
        setMessages((list) => {
          const index = list.findIndex((m) => m.id === id);
          if (index === -1) return [...list, update(undefined)];
          const copy = list.slice();
          copy[index] = update(list[index]);
          return copy;
        });
      const finish = () => {
        if (activeRun.current === event.runId) activeRun.current = null;
        setActivity('');
        setPhase('idle');
      };

      switch (event.state) {
        case 'status':
          activeRun.current = event.runId;
          setPhase(event.phase === 'starting_model' ? 'model' : 'preparing');
          break;
        case 'delta':
          activeRun.current = event.runId;
          setPhase('answering');
          upsert((current) => ({
            id,
            role: 'assistant',
            text: (current?.text ?? '') + (event.deltaText ?? ''),
            streaming: true,
          }));
          break;
        case 'final': {
          const text = messageText(event.message);
          upsert((current) => ({ id, role: 'assistant', text: text || current?.text || '' }));
          finish();
          break;
        }
        case 'aborted':
          upsert((current) => ({ id, role: 'assistant', text: current?.text || t.runStopped }));
          finish();
          break;
        case 'error':
          upsert((current) => ({
            id,
            role: current?.text ? 'assistant' : 'notice',
            text: current?.text ? `${current.text}\n\n${event.errorMessage ?? ''}` : (event.errorMessage ?? 'Error'),
            error: true,
          }));
          finish();
          break;
      }
    };

    gw.start();
    return () => gw.stop();
  }, []);

  const reload = useRef(() => {
    gateway.current
      ?.request<{ messages?: unknown[] }>('chat.history', { sessionKey: SESSION_KEY, limit: 200 })
      .then((history) => setMessages(fromHistory(history.messages ?? [])))
      .catch(() => undefined);
  });

  /** The agent should know the name its owner gave it, not introduce itself as a blank assistant. */
  const syncName = useRef(() => {
    const gw = gateway.current;
    if (!gw) return;
    gw.request<{ name?: string }>('agent.identity.get', {})
      .then((identity) => (identity.name === name.current ? undefined : gw.request('agents.update', { agentId: 'main', name: name.current })))
      .catch(() => undefined);
  });
  useEffect(() => {
    if (status === 'online') syncName.current();
  }, [agentName, status]);

  /**
   * The stream of events is how a run is followed, but an event can be lost
   * (a phone that slept, a proxy that dropped a frame). So every run is also
   * waited on directly: when the engine says it ended and the stream did not,
   * the conversation is re-read and the interface stops "thinking".
   */
  const watchRun = useCallback(async (runId: string) => {
    const gw = gateway.current;
    if (!gw) return;
    activeRun.current ??= runId;
    for (;;) {
      let result: { status?: string };
      try {
        result = await gw.request<{ status?: string }>('agent.wait', { runId, timeoutMs: WAIT_SLICE_MS }, WAIT_SLICE_MS + 15_000);
      } catch {
        return; // disconnected: reconnecting re-reads the conversation
      }
      if (result.status === 'timeout') {
        if (activeRun.current !== runId) return;
        continue;
      }
      // Give the stream a moment to deliver its own ending first.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (activeRun.current !== runId) return;
      activeRun.current = null;
      reload.current();
      setActivity('');
      setPhase('idle');
      return;
    }
  }, []);

  const send = useCallback((text: string, options: { voice?: boolean } = {}) => {
    const trimmed = text.trim();
    const gw = gateway.current;
    if (!trimmed || !gw) return;
    const key = crypto.randomUUID();
    setMessages((list) => [...list, { id: `u${key}`, role: 'user', text: trimmed }]);
    setPhase('preparing');
    gw.request<{ runId?: string }>('chat.send', { sessionKey: SESSION_KEY, message: options.voice ? withVoiceNote(trimmed) : trimmed, deliver: false, idempotencyKey: key })
      .then((accepted) => {
        if (accepted?.runId) void watchRun(accepted.runId);
      })
      .catch((error: Error) => {
        setPhase('idle');
        setMessages((list) => [
          ...list,
          { id: `e${key}`, role: 'notice', text: fill(t.sendFailed, { error: error.message }), error: true },
        ]);
      });
  }, [watchRun]);

  const stop = useCallback(() => {
    const runId = activeRun.current;
    void gateway.current?.request('chat.abort', runId ? { sessionKey: SESSION_KEY, runId } : { sessionKey: SESSION_KEY }).catch(() => undefined);
  }, []);

  const reset = useCallback(() => {
    const gw = gateway.current;
    if (!gw) return;
    gw.request('sessions.reset', { key: SESSION_KEY })
      .then(() => setMessages([]))
      .catch(() => undefined);
  }, []);

  /** Direct engine call for screens other than the conversation. */
  const request = useCallback(<T,>(method: string, params?: unknown, timeoutMs?: number): Promise<T> => {
    const gw = gateway.current;
    return gw ? gw.request<T>(method, params, timeoutMs) : Promise.reject(new Error('Not connected'));
  }, []);

  return { status, messages, phase, activity, send, stop, reset, request };
}
