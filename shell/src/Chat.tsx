import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import type { SystemState } from './api.ts';
import { emptyChat, fromHistory, reduce, sameSession, withSendFailure, withSent } from './chat-state.ts';
import type { ChatMessage, ChatState, ToolStep } from './chat-state.ts';
import { splitMedia } from './chat-files.ts';
import { FileCards, FileSourceContext } from './ChatFiles.tsx';
import type { FileSource } from './ChatFiles.tsx';
import { Gateway } from './gateway.ts';
import type { GatewayStatus } from './gateway.ts';
import { fill, lang, t } from './i18n.ts';
import { Markdown } from './markdown.tsx';
import { Viewer, ViewerContext } from './Viewer.tsx';
import type { Viewable } from './Viewer.tsx';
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

interface ModelChoice {
  value: string;
  label: string;
  group: string;
}

interface SessionInfo {
  model: string;
  thinking: string;
  levels: string[];
  used: number;
  window: number;
}

/** How a message says which files came with it: the agent reads the paths, the person sees the names. */
const ATTACHED_HEADER = '[Attached files: read them from these paths]';
const ATTACHED_LINE = /^📎 (.+) → (\/.+)$/;

function splitAttachments(text: string): { body: string; files: string[] } {
  const at = text.indexOf(ATTACHED_HEADER);
  if (at < 0) return { body: text, files: [] };
  const files = text
    .slice(at + ATTACHED_HEADER.length)
    .split('\n')
    .map((line) => ATTACHED_LINE.exec(line.trim())?.[1])
    .filter((name): name is string => !!name);
  return { body: text.slice(0, at).trim(), files };
}

/** Sound as a link the page is allowed to play: its security policy admits blob links, not data links. */
function soundUrl(base64: string, mimeType: string): string {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}
/** The language spoken to the agent. The browser cannot tell languages apart by ear, so the person chooses. */
type VoiceLang = 'es-US' | 'en-US';
const VOICE_KEY = 'faro.voice-language';
function storedVoiceLang(): VoiceLang {
  try {
    const stored = localStorage.getItem(VOICE_KEY);
    if (stored === 'es-US' || stored === 'en-US') return stored;
  } catch {
    // no storage: fall through to the browser's languages
  }
  return lang === 'es' || navigator.languages.some((l) => l.toLowerCase().startsWith('es')) ? 'es-US' : 'en-US';
}

const SILENCE = 'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

function Clip() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.9-8.9a3.7 3.7 0 0 1 5.2 5.2l-8.9 8.9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2" />
    </svg>
  );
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
    const { body, files } = splitAttachments(message.text);
    return (
      <div className={`chat-row user${message.pending ? ' pending' : ''}`}>
        {files.length > 0 && (
          <div className="chat-files">
            {files.map((name, index) => (
              <span key={index} className="chat-file">
                <Clip />
                {name}
              </span>
            ))}
          </div>
        )}
        {body && <div className="chat-bubble">{body}</div>}
        {message.failed && <p className="warning small">{t.chatSendFailed}</p>}
      </div>
    );
  }
  const produced = splitMedia(message.text);
  return (
    <div className="chat-row agent">
      <Tools tools={message.tools} />
      {produced.text && <Markdown text={produced.text} />}
      <FileCards paths={produced.files} media={message.media} />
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
  const [dictating, setDictating] = useState(false);
  const [voiceLang, setVoiceLang] = useState<VoiceLang>(storedVoiceLang);
  const voiceLangNow = useRef(voiceLang);
  voiceLangNow.current = voiceLang;
  const [viewing, setViewing] = useState<Viewable | null>(null);
  const switchVoiceLang = () => {
    const next: VoiceLang = voiceLang === 'es-US' ? 'en-US' : 'es-US';
    setVoiceLang(next);
    try {
      localStorage.setItem(VOICE_KEY, next);
    } catch {
      // remembered for this visit only
    }
  };
  const [heard, setHeard] = useState('');
  const [models, setModels] = useState<ModelChoice[]>([]);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const gateway = useRef<Gateway | null>(null);
  const sessionKey = useRef('');
  const thread = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const box = useRef<HTMLTextAreaElement>(null);
  const recognition = useRef<Recognition | null>(null);
  const voiceOn = useRef(false);
  const dictation = useRef<Recognition | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const silences = useRef(0);
  const wakeLock = useRef<{ release(): Promise<void> } | null>(null);
  const spoken = useRef('');
  const agent = state.agentName;
  const canTalk = !!recognitionClass() && 'speechSynthesis' in window;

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

  // Which model answers here, how hard it thinks, and how full its context is.
  const loadSession = useCallback(() => {
    const gw = gateway.current;
    if (!gw) return;
    gw.request<{ sessions?: Array<Record<string, unknown>> }>('sessions.list', { limit: 100 })
      .then((list) => {
        const entry = list.sessions?.find((s) => sameSession(s.key, sessionKey.current || 'main') && (s.isMain === true || s.key === sessionKey.current));
        if (!entry) return;
        if (typeof entry.key === 'string') sessionKey.current = entry.key;
        const levels = Array.isArray(entry.thinkingOptions) ? entry.thinkingOptions.filter((l): l is string => typeof l === 'string') : [];
        setSession({
          model: entry.modelProvider && entry.model ? `${String(entry.modelProvider)}/${String(entry.model)}` : '',
          thinking: typeof entry.thinkingLevel === 'string' ? entry.thinkingLevel : typeof entry.thinkingDefault === 'string' ? entry.thinkingDefault : '',
          levels,
          used: typeof entry.totalTokens === 'number' ? entry.totalTokens : 0,
          window: typeof entry.contextTokens === 'number' ? entry.contextTokens : 0,
        });
      })
      .catch(() => undefined);
  }, []);

  const loadModels = useCallback(() => {
    gateway.current
      ?.request<{ models?: Array<Record<string, unknown>> }>('models.list')
      .then((list) => {
        const choices: ModelChoice[] = [];
        for (const m of list.models ?? []) {
          const tags = Array.isArray(m.tags) ? m.tags.map(String) : [];
          // The ones set up on this server and the ones the engine recommends; the full catalogue is under Advanced.
          if (m.available === false || !(m.recommended === true || tags.some((tag) => tag === 'default' || tag === 'configured'))) continue;
          const provider = String(m.provider ?? '');
          choices.push({ value: `${provider}/${String(m.id)}`, label: String(m.name ?? m.id).replace(/^Claude /, ''), group: provider === 'anthropic' ? 'Claude' : provider === 'openai' ? 'ChatGPT' : provider });
        }
        setModels(choices);
        // Just after a restart the engine has not read its catalogue yet: ask again shortly.
        if (choices.length === 0) window.setTimeout(loadModels, 8000);
      })
      .catch(() => window.setTimeout(loadModels, 8000));
  }, []);

  const patchSession = (patch: Record<string, unknown>) => {
    const gw = gateway.current;
    if (!gw || !sessionKey.current.startsWith('agent:')) return;
    gw.request('sessions.patch', { key: sessionKey.current, ...patch })
      .catch((error: unknown) => setNotice(error instanceof Error ? error.message : 'error'))
      .finally(loadSession);
  };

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
        loadSession();
        loadModels();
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
  }, [loadHistory, loadSession, loadModels]);

  const running = useRef(false);
  running.current = !!chat.run;
  // After each answer the context has grown: read it again.
  useEffect(() => {
    if (!chat.run && chat.settled) loadSession();
  }, [chat.run, chat.settled, loadSession]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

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
    if ((!draft.trim() && files.length === 0) || chat.run || uploading) return;
    if (files.length === 0) {
      send(draft);
      setDraft('');
      return;
    }
    // Files go to the server first, where the agent can read them; the message then says where they are.
    setUploading(true);
    Promise.all(
      files.map(async (file) => {
        const response = await fetch('/faro/api/chat/files', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) }, body: file });
        const body = (await response.json().catch(() => ({}))) as { path?: string; name?: string; error?: string };
        if (!response.ok || !body.path) throw new Error(body.error ?? `${file.name}: ${response.status}`);
        return `📎 ${body.name ?? file.name} → ${body.path}`;
      }),
    )
      .then((lines) => {
        send(`${draft.trim() || t.chatSeeAttached}\n\n${ATTACHED_HEADER}\n${lines.join('\n')}`);
        setDraft('');
        setFiles([]);
      })
      .catch((error: unknown) => setNotice(fill(t.chatUploadFailed, { reason: error instanceof Error ? error.message : 'error' })))
      .finally(() => setUploading(false));
  };
  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const picked = [...list];
    const tooBig = picked.find((file) => file.size > 25 * 1024 * 1024);
    if (tooBig) setNotice(fill(t.chatFileTooBig, { name: tooBig.name }));
    setFiles((current) => [...current, ...picked.filter((file) => file.size <= 25 * 1024 * 1024)].slice(0, 10));
    if (picker.current) picker.current.value = '';
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on a keyboard; on a phone Enter is a new line and the button sends.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) submit();
  };
  const stopRun = () => {
    const run = chat.run;
    if (run) void gateway.current?.request('chat.abort', { sessionKey: sessionKey.current, runId: run.runId }).catch(() => undefined);
  };

  // ---- dictating: speech becomes the draft, and the person sends it ---------------
  const toggleDictation = () => {
    if (dictation.current) return dictation.current.stop();
    const Recognizer = recognitionClass();
    if (!Recognizer) return setNotice(t.voiceUnsupported);
    const rec = new Recognizer();
    const before = draft.trim();
    rec.lang = voiceLangNow.current;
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
      setDraft([before, (final + interim).trim()].filter(Boolean).join(' '));
    };
    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') setNotice(t.voiceDenied);
    };
    rec.onend = () => {
      if (dictation.current === rec) dictation.current = null;
      setDictating(false);
      box.current?.focus();
    };
    dictation.current = rec;
    setDictating(true);
    try {
      rec.start();
    } catch {
      dictation.current = null;
      setDictating(false);
    }
  };

  // ---- a call: speech in, the same conversation, the agent's voice out -------------
  const listen = useCallback(() => {
    const Recognizer = recognitionClass();
    if (!Recognizer || !voiceOn.current) return;
    const rec = new Recognizer();
    recognition.current = rec;
    rec.lang = voiceLangNow.current;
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
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setNotice(t.voiceDenied);
        endVoice();
      }
    };
    rec.onend = () => {
      if (!voiceOn.current || recognition.current !== rec) return;
      const said = final.trim();
      setHeard('');
      // Nothing said: listen again a few times, then hang up rather than chime forever.
      if (!said) return ++silences.current >= 3 ? endVoice() : listen();
      silences.current = 0;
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
    player.current?.pause();
    window.speechSynthesis?.cancel();
    void wakeLock.current?.release().catch(() => undefined);
    wakeLock.current = null;
    setHeard('');
    setVoice('off');
  }, []);
  useEffect(() => endVoice, [endVoice]);
  useEffect(() => () => dictation.current?.abort(), []);

  const startCall = () => {
    if (voiceOn.current) return;
    if (!canTalk) return setNotice(t.voiceUnsupported);
    dictation.current?.abort();
    voiceOn.current = true;
    silences.current = 0;
    // Phones only let a page make sound after a tap: this tap opens the way for the answers to come.
    const audio = player.current ?? new Audio();
    player.current = audio;
    audio.onended = audio.onerror = null;
    audio.src = soundUrl(SILENCE, 'audio/wav');
    void audio.play().catch(() => undefined);
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
    const lock = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    void lock
      ?.request('screen')
      .then((held) => {
        if (voiceOn.current) wakeLock.current = held;
        else void held.release();
      })
      .catch(() => undefined);
    listen();
  };

  /** Stops whatever is being said and listens: the person spoke over the agent, or tapped. */
  const interrupt = () => {
    if (!voiceOn.current || voice !== 'speaking') return;
    player.current?.pause();
    window.speechSynthesis?.cancel();
    listen();
  };

  // When the answer to something said aloud is complete, say it, then listen again.
  const last = chat.messages[chat.messages.length - 1];
  useEffect(() => {
    if (voice !== 'waiting' || chat.run || !last || last.role !== 'assistant' || spoken.current === last.id) return;
    spoken.current = last.id;
    const words = forSpeech(splitMedia(last.text).text);
    if (!words) return listen();
    setVoice('speaking');
    const again = () => {
      if (voiceOn.current) listen();
    };
    const browserVoice = () => {
      if (!voiceOn.current) return;
      const utterance = new SpeechSynthesisUtterance(words);
      utterance.lang = voiceLangNow.current;
      utterance.onend = utterance.onerror = again;
      window.speechSynthesis.speak(utterance);
    };
    // The agent's own voice, made by the engine; the browser's voice if that fails.
    const gw = gateway.current;
    const audio = player.current;
    if (!gw || !audio) return browserVoice();
    gw.request<{ audioBase64?: string; mimeType?: string }>('tts.speak', { text: words.slice(0, 2500) }, 45_000)
      .then((speech) => {
        if (!voiceOn.current) return;
        if (!speech.audioBase64) return browserVoice();
        audio.onended = again;
        audio.onerror = browserVoice;
        if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
        audio.src = soundUrl(speech.audioBase64, speech.mimeType ?? 'audio/mpeg');
        audio.play().catch(browserVoice);
      })
      .catch(browserVoice);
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
    // Its contents too: a picture that finishes loading makes the conversation taller.
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);

  const agentId = /^agent:([^:]+):/.exec(sessionKey.current)?.[1];
  const fileSource = useMemo<FileSource>(
    () => ({
      request: (method, params, timeoutMs) => (gateway.current ? gateway.current.request(method, params, timeoutMs) : Promise.reject(new Error('offline'))),
      sessionKey: () => sessionKey.current || 'main',
    }),
    [],
  );
  const run = chat.run;

  return (
    <FileSourceContext.Provider value={fileSource}>
    <ViewerContext.Provider value={setViewing}>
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
        {(notice || dictating) && (
          <p className={`chat-voice-status${notice ? ' warning' : ''}`} aria-live="polite">
            {notice || t.voiceListening}
          </p>
        )}
        {voice !== 'off' && (
          <div className="chat-call" aria-live="polite">
            <button type="button" className={`chat-call-orb ${voice}`} onClick={interrupt} aria-label={voice === 'speaking' ? t.callInterrupt : agent} />
            <div className="chat-call-text">
              <strong>{voice === 'listening' ? t.voiceListening : voice === 'waiting' ? fill(t.voiceThinking, { agent }) : t.callSpeaking}</strong>
              {voice === 'listening' && heard && <span>{heard}</span>}
            </div>
            <button type="button" className="chat-call-end" onClick={endVoice}>
              {t.voiceStop}
            </button>
          </div>
        )}
        <div className="chat-inputs">
          {files.length > 0 && (
            <div className="chat-files draft">
              {files.map((file, index) => (
                <span key={index} className="chat-file">
                  <Clip />
                  {file.name}
                  <button type="button" onClick={() => setFiles((current) => current.filter((_, i) => i !== index))} aria-label={fill(t.chatRemoveFile, { name: file.name })}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <textarea ref={box} rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} placeholder={fill(t.chatPlaceholder, { agent })} aria-label={fill(t.chatPlaceholder, { agent })} maxLength={32000} />
          <div className="chat-actions">
            <input ref={picker} type="file" multiple hidden onChange={(e) => addFiles(e.target.files)} />
            <button type="button" className="chat-icon" onClick={() => picker.current?.click()} aria-label={t.chatAttach} title={t.chatAttach}>
              <Clip />
            </button>
            {session && models.length > 0 && (
              <select className="chat-pick" value={session.model} onChange={(e) => patchSession({ model: e.target.value })} aria-label={t.chatModel} title={t.chatModel} disabled={!!run}>
                {!models.some((m) => m.value === session.model) && session.model && <option value={session.model}>{session.model.split('/')[1]}</option>}
                {[...new Set(models.map((m) => m.group))].map((group) => (
                  <optgroup key={group} label={group}>
                    {models
                      .filter((m) => m.group === group)
                      .map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            )}
            {session && session.levels.length > 0 && (
              <select className="chat-pick" value={session.thinking} onChange={(e) => patchSession({ thinkingLevel: e.target.value })} aria-label={t.chatThinking} title={t.chatThinking} disabled={!!run}>
                {session.levels.map((level) => (
                  <option key={level} value={level}>
                    {(t.chatThinkingLevels as Record<string, string>)[level] ?? level}
                  </option>
                ))}
              </select>
            )}
            {session && session.window > 0 && (
              <span className="chat-context" title={fill(t.chatContextHint, { used: Math.round(session.used / 1000), total: Math.round(session.window / 1000) })}>
                <span className="chat-context-bar">
                  <span style={{ width: `${Math.min(100, Math.max(2, (session.used / session.window) * 100))}%` }} />
                </span>
                {fill(t.chatContext, { percent: Math.round((session.used / session.window) * 100) })}
              </span>
            )}
            <span className="chat-break" />
            <span className="chat-actions-gap" />
            {canTalk && (
              <button type="button" className="chat-lang" onClick={switchVoiceLang} aria-label={t.voiceLanguage} title={t.voiceLanguage} disabled={dictating || voice !== 'off'}>
                {voiceLang === 'es-US' ? 'ES' : 'EN'}
              </button>
            )}
            <button type="button" className={`chat-icon${dictating ? ' active' : ''}`} onClick={toggleDictation} aria-label={dictating ? t.dictateStop : t.dictateStart} title={dictating ? t.dictateStop : t.dictateStart} aria-pressed={dictating}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" />
              </svg>
            </button>
            <button type="button" className={`chat-icon${voice !== 'off' ? ' active' : ''}`} onClick={voice === 'off' ? startCall : endVoice} aria-label={voice === 'off' ? fill(t.voiceStart, { agent }) : t.voiceStop} title={voice === 'off' ? fill(t.voiceStart, { agent }) : t.voiceStop} aria-pressed={voice !== 'off'}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3" />
              </svg>
            </button>
            {run ? (
              <button type="button" className="chat-icon stop" onClick={stopRun} aria-label={t.chatStop}>
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                  <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
                </svg>
              </button>
            ) : (
              <button type="submit" className="chat-icon send" disabled={(!draft.trim() && files.length === 0) || status !== 'online' || uploading} aria-label={t.askSend}>
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5M5 12l7-7 7 7" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </form>
      {viewing && <Viewer file={viewing} onClose={() => setViewing(null)} />}
    </div>
    </ViewerContext.Provider>
    </FileSourceContext.Provider>
  );
}