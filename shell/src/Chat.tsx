import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import type { SystemState } from './api.ts';
import { emptyChat, fromHistory, reduce, sameSession, withSendFailure, withSent } from './chat-state.ts';
import type { ChatMessage, ChatState, ToolStep } from './chat-state.ts';
import { Gateway } from './gateway.ts';
import type { GatewayStatus } from './gateway.ts';
import { fill, lang, t } from './i18n.ts';
import { Markdown } from './markdown.tsx';
import { forSpeech, recognitionClass } from './Voice.tsx';
import type { Recognition } from './Voice.tsx';

/**
 * Faro's chat: the one conversation with the resident agent. It is the agent's
 * main session, the same one its other channels and automations use, read and
 * written over the engine's live channel, so answers appear as they are written
 * and the work behind them (commands, searches, files) is shown as it happens.
 */

interface History {
  sessionKey: string;
  messages: unknown[];
}

function Tools({ tools }: { tools: ToolStep[] }) {
  if (tools.length === 0) return null;
  return (
    <ul className="chat-tools">
      {tools.map((tool) => (
        <li key={tool.id} className={tool.status}>
          <span className="chat-tool-mark" aria-hidden="true" />
          <span className="chat-tool-title">{tool.title}</span>
          {tool.detail && <span className="chat-tool-detail">{tool.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

function Bubble({ message }: { message: ChatMessage }) {
  if (message.role === 'user') {
    return (
      <div className={`chat-row user${message.pending ? ' pending' : ''}`}>
        <div className="chat-bubble">{message.text}</div>
        {message.failed && <p className="warning small">{t.chatSendFailed}</p>}
      </div>
    );
  }
  return (
    <div className="chat-row agent">
      <Tools tools={message.tools} />
      {message.text && <Markdown text={message.text} />}
      {message.failed && <p className="warning small">{message.failed === 'aborted' ? t.chatStopped : fill(t.chatFailed, { reason: message.failed })}</p>}
    </div>
  );
}

export function Chat({ state, pendingApprovals }: { state: SystemState; pendingApprovals: number }) {
  const [chat, setChat] = useState<ChatState>(emptyChat);
  const [status, setStatus] = useState<GatewayStatus>('connecting');
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState('');
  const [voice, setVoice] = useState<'off' | 'listening' | 'waiting' | 'speaking'>('off');
  const [heard, setHeard] = useState('');
  const gateway = useRef<Gateway | null>(null);
  const sessionKey = useRef('');
  const thread = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const box = useRef<HTMLTextAreaElement>(null);
  const recognition = useRef<Recognition | null>(null);
  const voiceOn = useRef(false);
  const spoken = useRef('');
  const agent = state.agentName;

  // ---- the live channel -------------------------------------------------------
  const loadHistory = useCallback(() => {
    const gw = gateway.current;
    if (!gw) return;
    gw.request<History>('chat.history', { sessionKey: sessionKey.current || 'main', limit: 200 })
      .then((history) => {
        sessionKey.current = history.sessionKey;
        setChat((current) => ({ ...current, messages: fromHistory(history.messages), stale: false }));
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);

  useEffect(() => {
    const gw = new Gateway({
      onStatus: setStatus,
      onEvent: (event) => {
        // Learn the conversation's full name from the engine the first time it uses it.
        const key = event.payload.sessionKey;
        if (typeof key === 'string' && key.startsWith('agent:') && key !== sessionKey.current && sameSession(key, sessionKey.current || 'main')) sessionKey.current = key;
        setChat((current) => reduce(current, event, sessionKey.current || 'main', Date.now()));
      },
      onReady: () => {
        // Without this the engine does not send this screen what the agent is doing.
        void gw.request('sessions.subscribe').catch(() => undefined);
        loadHistory();
      },
    });
    gateway.current = gw;
    gw.start();
    // Back in view (a phone unlocked, a tab returned to): make sure the line is alive and catch up.
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      gw.wake();
      if (!running.current) loadHistory();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('pageshow', wake);
      gw.stop();
    };
  }, [loadHistory]);

  const running = useRef(false);
  running.current = !!chat.run;

  useEffect(() => {
    if (chat.stale) loadHistory();
  }, [chat.stale, loadHistory]);

  useEffect(() => {
    if (status === 'signed-out') location.reload();
  }, [status]);

  // ---- sending ----------------------------------------------------------------
  const send = useCallback((text: string) => {
    const message = text.trim();
    const gw = gateway.current;
    if (!message || !gw) return;
    const id = `s${crypto.randomUUID()}`;
    pinned.current = true;
    setChat((current) => withSent(current, id, message, Date.now()));
    gw.request('chat.send', { sessionKey: sessionKey.current || 'main', message, deliver: false, idempotencyKey: id.slice(1) })
      // Accepted by the engine: no longer in doubt, even though the answer has yet to come.
      .then(() => {
        setChat((current) => ({ ...current, messages: current.messages.map((m) => (m.id === id ? { ...m, pending: false } : m)) }));
        // Should the live events not arrive, the answer is still read from the conversation itself.
        window.setTimeout(() => {
          if (!running.current) loadHistory();
        }, 8000);
      })
      .catch((error: unknown) => setChat((current) => withSendFailure(current, id, error instanceof Error ? error.message : 'error')));
  }, [loadHistory]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!draft.trim() || chat.run) return;
    send(draft);
    setDraft('');
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on a keyboard; on a phone Enter is a new line and the button sends.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) submit();
  };
  const stopRun = () => {
    const run = chat.run;
    if (run) void gateway.current?.request('chat.abort', { sessionKey: sessionKey.current, runId: run.runId }).catch(() => undefined);
  };

  // ---- talking: speech in, the same conversation, speech out ---------------------
  const listen = useCallback(() => {
    const Recognizer = recognitionClass();
    if (!Recognizer || !voiceOn.current) return;
    const rec = new Recognizer();
    recognition.current = rec;
    rec.lang = lang === 'es' ? 'es-US' : 'en-US';
    rec.continuous = false;
    rec.interimResults = true;
    let final = '';
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        if (result.isFinal) final += result[0]!.transcript;
        else interim += result[0]!.transcript;
      }
      setHeard((final + interim).trim());
    };
    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') endVoice();
    };
    rec.onend = () => {
      if (!voiceOn.current || recognition.current !== rec) return;
      const said = final.trim();
      setHeard('');
      if (!said) return endVoice(); // silence ends the turn-taking; one tap starts it again
      setVoice('waiting');
      send(said);
    };
    setVoice('listening');
    try {
      rec.start();
    } catch {
      // A second start while one is running: the running one carries on.
    }
  }, [send]);

  const endVoice = useCallback(() => {
    voiceOn.current = false;
    recognition.current?.abort();
    recognition.current = null;
    window.speechSynthesis?.cancel();
    setHeard('');
    setVoice('off');
  }, []);
  useEffect(() => endVoice, [endVoice]);

  const toggleVoice = () => {
    if (voiceOn.current) return endVoice();
    voiceOn.current = true;
    // Phones only let a page speak after a tap; an empty utterance unlocks it.
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
    listen();
  };

  // When an answer to something said aloud is complete, read it, then listen again.
  const last = chat.messages[chat.messages.length - 1];
  useEffect(() => {
    if (voice !== 'waiting' || chat.run || !last || last.role !== 'assistant' || spoken.current === last.id) return;
    spoken.current = last.id;
    const words = forSpeech(last.text);
    if (!words) return listen();
    const utterance = new SpeechSynthesisUtterance(words);
    utterance.lang = lang === 'es' ? 'es-US' : 'en-US';
    utterance.onend = utterance.onerror = () => {
      if (voiceOn.current) listen();
    };
    setVoice('speaking');
    window.speechSynthesis.speak(utterance);
  }, [voice, chat.run, last, listen]);

  // ---- keeping the latest in view, unless the person scrolled up to read ----------
  useLayoutEffect(() => {
    const el = thread.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [chat.messages.length, chat.run?.text, chat.run?.tools.length, loaded]);
  const onScroll = () => {
    const el = thread.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    el.style.overflowY = el.scrollHeight > 200 ? 'auto' : 'hidden';
  }, [draft]);
  // The thread shrinks when the keyboard opens or the draft grows: stay at the latest.
  useEffect(() => {
    const el = thread.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const canTalk = !!recognitionClass() && 'speechSynthesis' in window;
  const agentId = /^agent:([^:]+):/.exec(sessionKey.current)?.[1];
  const run = chat.run;

  return (
    <div className="chat">
      <header className="chat-head">
        <span className={`chat-orb ${run ? 'working' : status}`} aria-hidden="true" />
        <div className="chat-title">
          <strong>{agent}</strong>
          <span className="muted small">{status === 'online' ? (run ? t.chatWorking : state.systemName) : status === 'connecting' ? t.chatConnecting : t.chatOffline}</span>
        </div>
        <a className="chat-head-link" href={agentId ? `/chat/${encodeURIComponent(agentId)}` : '/chat'}>
          {t.chatAdvanced}
        </a>
        <a className="chat-head-button" href="/faro/?section=menu" aria-label={t.chatMenu}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
          {pendingApprovals > 0 && <span className="chat-dot" />}
        </a>
      </header>

      <div className="chat-thread" ref={thread} onScroll={onScroll}>
        <div className="chat-column">
          {loaded && chat.messages.length === 0 && !run && (
            <div className="chat-empty">
              <span className="chat-orb online big" aria-hidden="true" />
              <h2>{fill(t.chatHello, { agent })}</h2>
              <p className="muted">{t.chatHelloHint}</p>
            </div>
          )}
          {!loaded && <p className="muted chat-loading">{t.loading}</p>}
          {chat.messages.map((message) => (
            <Bubble key={message.id} message={message} />
          ))}
          {run && (
            <div className="chat-row agent live">
              <Tools tools={run.tools} />
              {run.text ? <Markdown text={run.text} /> : <p className="chat-thinking">{fill(t.voiceThinking, { agent })}</p>}
            </div>
          )}
        </div>
      </div>

      <form className="chat-composer" onSubmit={submit}>
        {voice !== 'off' && (
          <p className="chat-voice-status" aria-live="polite">
            {voice === 'listening' ? heard || t.voiceListening : voice === 'waiting' ? fill(t.voiceThinking, { agent }) : t.voiceSpeaking}
          </p>
        )}
        <div className="chat-inputs">
          <textarea ref={box} rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} placeholder={fill(t.chatPlaceholder, { agent })} aria-label={fill(t.chatPlaceholder, { agent })} maxLength={32000} />
          {canTalk && (
            <button type="button" className={`chat-icon${voice !== 'off' ? ' active' : ''}`} onClick={toggleVoice} aria-label={voice === 'off' ? fill(t.voiceStart, { agent }) : t.voiceStop} aria-pressed={voice !== 'off'}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </button>
          )}
          {run ? (
            <button type="button" className="chat-icon stop" onClick={stopRun} aria-label={t.chatStop}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
              </svg>
            </button>
          ) : (
            <button type="submit" className="chat-icon send" disabled={!draft.trim() || status !== 'online'} aria-label={t.askSend}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
