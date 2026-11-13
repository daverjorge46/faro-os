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

export function useAgent(onSignedOut: () => void) {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [phase, setPhase] = useState<RunPhase>('idle');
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
      gw.request<{ messages?: unknown[] }>('chat.history', { sessionKey: SESSION_KEY, limit: 200 })
        .then((history) => setMessages(fromHistory(history.messages ?? [])))
        .catch(() => undefined);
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

  const send = useCallback((text: string, options: { voice?: boolean } = {}) => {
    const trimmed = text.trim();
    const gw = gateway.current;
    if (!trimmed || !gw) return;
    const key = crypto.randomUUID();
    setMessages((list) => [...list, { id: `u${key}`, role: 'user', text: trimmed }]);
    setPhase('preparing');
    gw.request('chat.send', { sessionKey: SESSION_KEY, message: options.voice ? withVoiceNote(trimmed) : trimmed, deliver: false, idempotencyKey: key }).catch(
      (error: Error) => {
        setPhase('idle');
        setMessages((list) => [
          ...list,
          { id: `e${key}`, role: 'notice', text: fill(t.sendFailed, { error: error.message }), error: true },
        ]);
      },
    );
  }, []);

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

  return { status, messages, phase, send, stop, reset, request };
}
