import { useBack, useBackHome } from './back.ts';
import { useFocusTrap, useLayer } from './layers.ts';
import { Companion } from './Companion.tsx';
import { backdropAskedIn, saveBackdrop } from './companion-backdrop.ts';
import { aiLimit, providerOf } from './ai-limit.ts';
import { useTranslated } from './translate.ts';
import { Icon } from './Icons.tsx';
import { useUpdatesAvailable } from './UpdateAll.tsx';
import { PowerButton } from './Power.tsx';
import { setAgentModel } from './model-backup.ts';
import { type CareCall, asCareCall } from './companion-call.tsx';
import { withoutVoiceTags } from './voice-tags.ts';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import type { SystemState } from './api.ts';
import { DraftBook, draftKey, withoutSentFiles } from './chat-drafts.ts';
import { LiveFace } from './companion-face.tsx';
import { emptyChat, fromHistory, reduce, sameSession, withSendFailure, withSent } from './chat-state.ts';
import type { ChatMessage, ChatState, ToolStep } from './chat-state.ts';
import { ask, getHub } from './api.ts';
import type { ApiTarget } from './api.ts';
import { splitMedia } from './chat-files.ts';
import { AgentSheet } from './AgentSheet.tsx';
import { LiveBrowser } from './LiveBrowser.tsx';
import { Orb } from './Orb.tsx';
import { CarMode, type CarCall } from './CarMode.tsx';
import { ModePicker } from './ModePicker.tsx';
import { modeById, modeMemoryPath, modeOfSession, modeOpening, modeSession } from './modes.ts';
import { AgentProfile } from './AgentProfile.tsx';
import { Setup } from './Setup.tsx';
import { publishAppIcon } from './app-icon.ts';
import { Conversations, conversationTitle } from './Conversations.tsx';
import { Desktop } from './Desktop.tsx';
import { Library } from './Library.tsx';
import { Plans } from './Plans.tsx';
import { Documents } from './Documents.tsx';
import type { PlansTab } from './Plans.tsx';
import { enterSends, prefs as currentPrefs, setPrefs } from './prefs.ts';
import { FileCards, FileSourceContext } from './ChatFiles.tsx';
import { ModeResult, hasSomethingToSee } from './ModeResult.tsx';
import { turnResult } from './companion-result.ts';
import { AgentShortcutOffer } from './agent-shortcut.tsx';
import type { FileSource } from './ChatFiles.tsx';
import { Gateway } from './gateway.ts';
import type { GatewayStatus } from './gateway.ts';
import { fill, lang, t, errorText } from './i18n.ts';
import { VOICE_KEY, storedVoiceLang } from './voice-lang.ts';
import type { VoiceLang } from './voice-lang.ts';
import { Markdown } from './markdown.tsx';
import { Requests } from './Requests.tsx';
import type { Approval, Ask } from './Requests.tsx';
import { Viewer, ViewerContext } from './Viewer.tsx';
import type { Viewable } from './Viewer.tsx';
import { forSpeech, recognitionClass } from './Voice.tsx';
import type { Recognition } from './Voice.tsx';
import { probeServerSpeech, releaseMicrophone } from './stream-mic.ts';
import { trace } from './voice-trace.ts';
import { copyText } from './copy.ts';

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
/** Added to what is said aloud, so the agent knows its answer will be heard. The person never sees it. */
/** Added when the owner stopped the agent mid-answer to say this. */
const CUT_IN_NOTE = "[The owner stopped you while you were speaking, to say this. Do not carry on with what you were saying unless they ask: answer this.]";
const SPOKEN_NOTE = "[Spoken through Faro's chat. Your answer is read aloud in your own voice: answer in the language spoken to you, briefly, in plain sentences, with no lists, tables, code or markdown.]";
const ATTACHED_LINE = /^📎 (.+) → (\/.+)$/;

function splitAttachments(full: string): { body: string; files: string[] } {
  const text = full.replace(SPOKEN_NOTE, '').replace(CUT_IN_NOTE, '').trim();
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

const SESSION_KEY = 'faro.chat-session';
const ASIDE_KEY = 'faro.chat-aside:';
const OTHER_NAMES: Record<ApiTarget, string> = { xai: 'Grok', gemini: 'Gemini' };

function stored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function store(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // kept for this visit only
  }
}

interface SkillChoice {
  name: string;
  description: string;
}

const SILENCE = 'UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

function Clip() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.9-8.9a3.7 3.7 0 0 1 5.2 5.2l-8.9 8.9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2" />
    </svg>
  );
}

/** Opens the agent's browser from inside the conversation. */
const OpenBrowserContext = createContext<() => void>(() => undefined);

/** A card where the agent used its browser or desktop, as in the conversation it happened in. */
function BrowserCard({ tools }: { tools: ToolStep[] }) {
  const open = useContext(OpenBrowserContext);
  const used = tools.filter((tool) => /browser|computer|desktop|chrome|navegador/i.test(`${tool.title} ${tool.detail}`));
  if (used.length === 0) return null;
  const last = used[used.length - 1]!;
  return (
    <button type="button" className="chat-browser" onClick={open}>
      <span className="chat-browser-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
      </span>
      <span className="chat-browser-text">
        <strong>{t.browserCard}</strong>
        <span>{last.detail || last.title}</span>
      </span>
      <span className="chat-browser-open">{t.browserCardOpen}</span>
    </button>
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

/** A reply to an earlier message: a one-line quote first (who said it, and what), then the answer. */
const QUOTE_LINE = /^> ↩ ([^:\n]{1,40}): (.+)\n\n/;

function plainExcerpt(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`#>|~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

export function withReply(reply: { who: string; text: string } | null, body: string): string {
  if (!reply) return body;
  return `> ↩ ${reply.who}: ${reply.text}\n\n${body}`;
}

export function splitQuote(text: string): { quote: { who: string; text: string } | null; body: string } {
  const match = QUOTE_LINE.exec(text);
  if (!match) return { quote: null, body: text };
  return { quote: { who: match[1]!, text: match[2]! }, body: text.slice(match[0].length) };
}

/**
 * A message that can be answered by sliding it to the right, as in WhatsApp (a light tap when it
 * is far enough), or with its reply button (shown on hover or focus, and always there for TalkBack).
 */
function Swipe({ onReply, children }: { onReply: () => void; children: ReactNode }) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; id: number; horizontal: boolean | null } | null>(null);
  const armed = useRef(false);
  const reset = () => {
    start.current = null;
    armed.current = false;
    setDx(0);
  };
  return (
    <div
      className={`chat-swipe${dx > 0 ? ' moving' : ''}${dx >= 56 ? ' armed' : ''}`}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse') return;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, horizontal: null };
      }}
      onPointerMove={(e) => {
        const from = start.current;
        if (!from || from.id !== e.pointerId) return;
        const x = e.clientX - from.x;
        const y = e.clientY - from.y;
        if (from.horizontal === null && Math.abs(x) + Math.abs(y) > 10) from.horizontal = Math.abs(x) > Math.abs(y) * 1.4 && x > 0;
        if (!from.horizontal) return;
        const next = Math.max(0, Math.min(84, x * 0.8));
        if (next >= 56 && !armed.current) {
          armed.current = true;
          navigator.vibrate?.(12);
        } else if (next < 56) armed.current = false;
        setDx(next);
      }}
      onPointerUp={() => {
        if (armed.current) onReply();
        reset();
      }}
      onPointerCancel={reset}
    >
      <span className="chat-swipe-icon" aria-hidden="true" style={{ opacity: Math.min(1, dx / 56) }}>
        <ReplyIcon />
      </span>
      <div className="chat-swipe-body" style={dx ? { transform: `translateX(${dx}px)` } : undefined}>
        {children}
      </div>
      <button type="button" className="chat-reply-button" onClick={onReply} aria-label={t.chatReply} title={t.chatReply}>
        <ReplyIcon />
      </button>
    </div>
  );
}

function ReplyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  );
}

function Quote({ quote }: { quote: { who: string; text: string } }) {
  return (
    <span className="chat-quote">
      <strong>{quote.who}</strong>
      <span>{quote.text}</span>
    </span>
  );
}

export type ReplyTarget = { who: string; text: string };

/** What can be done with an answer: copy, share, hear it, ask again (the last one only). */
interface AnswerActions {
  listen: (id: string, text: string) => void;
  listening: string | null;
  retry?: () => void;
}

function Bubble({ message, agent, onReply, actions }: { message: ChatMessage; agent: string; onReply: (target: ReplyTarget) => void; actions?: AnswerActions }) {
  if (message.role === 'user') {
    const { quote, body: rest } = splitQuote(message.text);
    const { body, files } = splitAttachments(rest);
    const reply = () => onReply({ who: t.chatReplyYou, text: plainExcerpt(body || files.join(', ')) });
    return (
      <Swipe onReply={reply}>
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
        {message.via && <span className="chat-via">→ {message.via}</span>}
        {(body || quote) && (
          <div className="chat-bubble">
            {quote && <Quote quote={quote} />}
            {/* Said in a call: a small "by voice" label instead of the phone emoji the call marks it with. */}
            {/^📞\s*/.test(body) ? (
              <>
                <span className="chat-said">
                  <Icon name="phone" size={14} /> {t.chatByVoice}
                </span>
                {body.replace(/^📞\s*/, '')}
              </>
            ) : (
              body
            )}
          </div>
        )}
        {message.failed && <p className="warning small" role="alert">{t.chatSendFailed}</p>}
      </div>
      </Swipe>
    );
  }
  const produced = splitMedia(message.text);
  const reply = () => onReply({ who: agent, text: plainExcerpt(produced.text) });
  if (!produced.text.trim()) return <AgentRow message={message} produced={produced} />;
  return (
    <Swipe onReply={reply}>
      <AgentRow message={message} produced={produced} actions={actions} />
    </Swipe>
  );
}

function AnswerBar({ id, text, actions }: { id: string; text: string; actions: AnswerActions }) {
  const [copied, setCopied] = useState(false);
  const plain = forSpeech(text) || text;
  const copy = () =>
    void copyText(text).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  const share = () => void navigator.share?.({ text }).catch(() => undefined);
  const hearing = actions.listening === id;
  return (
    <div className="answer-bar">
      <button type="button" onClick={copy} aria-label={t.answerCopy} title={copied ? t.answerCopied : t.answerCopy}>
        {copied ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>}
      </button>
      {'share' in navigator && (
        <button type="button" onClick={share} aria-label={t.answerShare} title={t.answerShare}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></svg>
        </button>
      )}
      <button type="button" onClick={() => actions.listen(id, plain)} aria-label={hearing ? t.answerStopListening : t.answerListen} title={hearing ? t.answerStopListening : t.answerListen} aria-pressed={hearing}>
        {hearing ? <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>}
      </button>
      {actions.retry && (
        <button type="button" onClick={actions.retry} aria-label={t.answerRetry} title={t.answerRetry}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" /></svg>
        </button>
      )}
    </div>
  );
}

function AgentRow({ message, produced, actions }: { message: ChatMessage; produced: ReturnType<typeof splitMedia>; actions?: AnswerActions }) {
  return (
    <div className="chat-row agent">
      <Tools tools={message.tools} />
      <BrowserCard tools={message.tools} />
      {message.via && <span className="chat-via">{fill(t.asideVia, { name: message.via })}</span>}
      {produced.text && <Markdown text={produced.text} />}
      <FileCards paths={produced.files} media={message.media} />
      {message.failed && <p className="warning small">{message.failed === 'aborted' ? t.chatStopped : fill(t.chatFailed, { reason: message.failed })}</p>}
      {actions && produced.text.trim() && !message.pending && <AnswerBar id={message.id} text={produced.text} actions={actions} />}
    </div>
  );
}

export function Chat({ state, onStateChange, pendingApprovals }: { state: SystemState; onStateChange: (next: SystemState) => void; pendingApprovals: number }) {
  const [chat, setChat] = useState<ChatState>(emptyChat);
  const [status, setStatus] = useState<GatewayStatus>('connecting');
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState('');
  // The message being answered (slid to the right, or its reply button): quoted before the answer.
  const [replying, setReplying] = useState<ReplyTarget | null>(null);
  const [voice, setVoice] = useState<'off' | 'listening' | 'waiting' | 'speaking'>('off');
  const [dictating, setDictating] = useState(false);
  const voiceNow = useRef(voice);
  voiceNow.current = voice;
  const [voiceLang, setVoiceLang] = useState<VoiceLang>(storedVoiceLang);
  const voiceLangNow = useRef(voiceLang);
  voiceLangNow.current = voiceLang;
  const [viewing, setViewing] = useState<Viewable | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [tab, setTab] = useState<'chat' | 'desktop' | 'plans' | 'library' | 'agent'>('chat');
  // A light tap under the finger when moving between sections (phones that cannot, ignore it).
  const goTab = (next: 'chat' | 'desktop' | 'plans' | 'library' | 'agent') => {
    if (next !== tab) navigator.vibrate?.(8);
    if (next === 'plans') setPlansTab(undefined);
    setTab(next);
  };
  const openBrowser = useCallback(() => setTab('desktop'), []);
  // One steady function for the screens that talk to the engine (Setup, the agent's profile): a new
  // one each render made the AI sign-in cancel itself whenever this screen redrew.
  const engineRequest = useCallback(
    <T,>(method: string, params?: unknown, timeoutMs?: number) => gateway.current!.request<T>(method, params, timeoutMs),
    [],
  );
  // Links inside answers that point into Faro itself ("#plans=tasks"): open that place, stay here.
  const [plansTab, setPlansTab] = useState<PlansTab | undefined>(undefined);
  const [docsOpen, setDocsOpen] = useState(false);
  useEffect(() => {
    const follow = () => {
      if (location.hash === '#documents') {
        // Over the animated screen it opens on top of the conversation; Back comes back to it.
        setDocsOpen(true);
        history.replaceState(null, '', location.pathname + location.search);
        return;
      }
      const match = /^#plans=(goals|hundred|expenses|tasks|ideas|notes)$/.exec(location.hash);
      if (!match) return;
      setPlansTab(match[1] as PlansTab);
      if (companionNow.current) setPaneOver('tasks');
      else setTab('plans');
      history.replaceState(null, '', location.pathname + location.search);
    };
    follow();
    window.addEventListener('hashchange', follow);
    // A link in an answer opens its place without a page step of its own: Back then closes that
    // place and returns to the same conversation, nothing more.
    const click = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
      const href = link?.getAttribute('href') ?? '';
      if (!/^#(?:documents|plans=\w+)$/.test(href)) return;
      event.preventDefault();
      history.replaceState(null, '', location.pathname + location.search + href);
      follow();
    };
    document.addEventListener('click', click);
    return () => {
      window.removeEventListener('hashchange', follow);
      document.removeEventListener('click', click);
    };
  }, []);
  // The browser tab shows the shared web page; the whole desktop is one tap away.
  const [browseMode, setBrowseMode] = useState<'web' | 'desktop'>(() => (localStorage.getItem('faro.browser-mode') === 'desktop' ? 'desktop' : 'web'));
  const chooseBrowseMode = (mode: 'web' | 'desktop') => {
    localStorage.setItem('faro.browser-mode', mode);
    setBrowseMode(mode);
  };
  // From a pane, straight into the conversation: the request goes to the agent and the chat shows it working.
  const askFromPane = (prompt: string) => {
    setTab('chat');
    send(prompt);
  };
  const [title, setTitle] = useState('');
  const [skills, setSkills] = useState<SkillChoice[]>([]);
  const [others, setOthers] = useState<ApiTarget[]>([]);
  const [target, setTarget] = useState<ApiTarget | ''>('');
  const [aside, setAside] = useState<ChatMessage[]>([]);
  const [asking, setAsking] = useState(false);
  const [asks, setAsks] = useState<Ask[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [muted, setMuted] = useState(false);
  const mutedNow = useRef(false);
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
  // Drafts of the other conversations (memory only), and the current one as refs for openConversation.
  const drafts = useRef(new DraftBook<ReplyTarget, File>());
  const draftNow = useRef('');
  const replyingNow = useRef<ReplyTarget | null>(null);
  const filesNow = useRef<File[]>([]);
  draftNow.current = draft;
  replyingNow.current = replying;
  filesNow.current = files;
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const gateway = useRef<Gateway | null>(null);
  const setupShown = useRef(false);
  const [tuneOpen, setTuneOpen] = useState(false);
  // A new version shows as a dot on the menu (Updates inside), not as a bar over the screen.
  const updates = useUpdatesAvailable(state.admin);
  const sessionKey = useRef(stored<string>(SESSION_KEY, ''));
  // The agent is waiting on an answer in this conversation. A new message would make the engine drop its request,
  // so nothing is sent, typed or spoken, until the card is answered.
  const held = asks.some((a) => !a.sessionKey || sameSession(a.sessionKey, sessionKey.current || 'main'));
  const heldNow = useRef(false);
  heldNow.current = held;
  const thread = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const box = useRef<HTMLTextAreaElement>(null);
  const recognition = useRef<Recognition | null>(null);
  const voiceOn = useRef(false);
  const dictation = useRef<Recognition | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const silences = useRef(0);
  const carry = useRef('');
  const cutIn = useRef(false);
  const wakeLock = useRef<{ release(): Promise<void> } | null>(null);
  const spoken = useRef('');
  /** The last answer read aloud, by its words: a reloaded conversation gives messages new ids. */
  const spokenText = useRef('');
  /** When the person last spoke a message in a call. */
  const lastAskAt = useRef(0);
  /** Picks a call up again when Faro comes back to the screen (see below). */
  const resumeCall = useRef<(attempt?: number) => void>(() => undefined);
  const agent = state.agentName;
  // Whether this server transcribes speech itself; known after one quick check.
  const [, setServerSpeech] = useState(false);
  const startCallRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    void probeServerSpeech().then(setServerSpeech);
  }, []);
  // Listening is what matters: the agent's voice comes from the engine, the browser's voice is only a fallback.
  const canTalk = !!recognitionClass();
  // Inside Faro Phone the call is the app's own: it keeps going while the agent uses other apps.
  const phoneApp = (window as unknown as { FaroPhone?: { startCall?(): void; endCall?(): void; callState?(): string; muted?(): boolean; setMuted?(on: boolean): void } }).FaroPhone;
  const nativeCall = !!phoneApp?.startCall;
  const [appCall, setAppCall] = useState('off');
  const [appMuted, setAppMuted] = useState(false);
  // The car view: remembered on this device (a dashboard tablet opens straight into it), or ?car=1.
  const [car, setCarState] = useState(() => {
    try {
      // A car tablet opens straight in it (Settings → Appearance, or remembered); Android Auto and the tablet's home button open it too.
      // On a phone (not a car tablet) the car is Android Auto's screen: a remembered car view does not come back.
      const bridge = (window as unknown as { FaroPhone?: { isHome?(): boolean } }).FaroPhone;
      const phoneOnly = !!bridge && !bridge.isHome?.();
      return new URLSearchParams(location.search).get('car') === '1' || currentPrefs().startView === 'car' || (!phoneOnly && localStorage.getItem('faro.car') === '1');
    } catch {
      return false;
    }
  });
  // The Companion (the agent's animated face, full screen): Faro's home screen. ?simple=1 (the old
  // simple view's link, still used by Faro Phone's widget and after a call) opens it too.
  const [companion, setCompanionState] = useState(() => {
    try {
      const q = new URLSearchParams(location.search);
      return q.get('companion') === '1' || (q.get('simple') === '1' && !('FaroPhone' in window)) || currentPrefs().startView === 'companion' || localStorage.getItem('faro.companion') === '1';
    } catch {
      return false;
    }
  });
  // When the owner last chose a screen themselves (the chat, the animated one…): after a call Faro
  // then stays where they are instead of going back to the start view.
  const chosenAt = useRef(0);
  // The written conversation over the animated screen: the same chat (history, editor, files, states),
  // with the agent's face small in its header; the arrow goes back to the face.
  const [companionChat, setCompanionChat] = useState(false);
  const companionNow = useRef(companion);
  companionNow.current = companion;
  const setCompanion = (on: boolean) => {
    setCompanionState(on);
    if (!on) setCompanionChat(false);
    try {
      // Remembered on this device until it is left: Faro reopening (after a task) finds it again.
      if (on) localStorage.setItem('faro.companion', '1');
      else localStorage.removeItem('faro.companion');
    } catch {
      /* private mode */
    }
    // Leaving it lasts until Faro opens again: the chosen start view stays as the owner set it.
  };
  // The call's voice knows which screen the owner has open: moving to the chat is not the end of a call.
  const screen = car ? 'car' : companion ? 'companion' : 'chat';
  useEffect(() => {
    void fetch('/faro/api/voice/view', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ view: screen }) }).catch(() => undefined);
  }, [screen]);
  // Faro Phone keeps the Companion as the default, so a call or "Hey Norton" opens it, not the bubble.
  useEffect(() => {
    if (currentPrefs().startView === 'companion') (window as unknown as { FaroPhone?: { companion?(on: boolean): void } }).FaroPhone?.companion?.(true);
  }, []);
  useEffect(() => {
    // The old way of remembering it (before the setting): moved into the setting once.
    try {
      // The simple view is gone: remembered or chosen, it is now the animated screen.
      if (localStorage.getItem('faro.simple') === '1') {
        setPrefs({ startView: 'companion' });
        localStorage.removeItem('faro.simple');
      }
    } catch {
      /* private mode */
    }
  }, []);
  // Whether the screen is dark now (the setting, or the phone's when automatic), for the day/night button.
  const [darkNow, setDarkNow] = useState(() => {
    const theme = currentPrefs().theme;
    return theme === 'dark' || (theme === 'auto' && !matchMedia('(prefers-color-scheme: light)').matches);
  });
  // A fun mode: its own conversation, opened with the mode's instructions and memory, kept to go on later.
  const [modeId, setModeId] = useState<string | null>(() => modeOfSession(sessionKey.current)?.id ?? null);
  const [modesOpen, setModesOpen] = useState(false);
  const mode = modeById(modeId);
  // Which conversation a call talks to. Before a call it is where the call will go; during a call
  // it moves only when the owner chose it here (move: a mode, a conversation picked), never because
  // a screen opened or a button was pressed with a stale call state.
  const callTalksTo = (key: string, move = false) =>
    void fetch('/faro/api/voice/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, move }) }).catch(() => undefined);
  const pickMode = (id: string | null) => {
    setModesOpen(false);
    const gw = gateway.current;
    if (!gw || id === modeId) return;
    const next = modeById(id);
    if (!next) {
      setModeId(null);
      openConversation('');
      callTalksTo('main', true);
      return;
    }
    const short = modeSession(next.id);
    setModeId(next.id);
    void (async () => {
      // The mode's conversation goes on if it is there (named after the mode, in the list);
      // otherwise it starts, with what this mode remembers from earlier sessions.
      const list = await gw.request<{ sessions?: Array<{ key: string }> }>('sessions.list', { limit: 200 }).catch(() => ({ sessions: [] as Array<{ key: string }> }));
      let key = list.sessions?.find((s) => sameSession(s.key, short))?.key;
      const fresh = !key;
      if (!key) {
        await gw.request('sessions.patch', { key: short, label: `${next.icon} ${next.name[lang]}` }).catch(() => undefined);
        const again = await gw.request<{ sessions?: Array<{ key: string }> }>('sessions.list', { limit: 200 }).catch(() => ({ sessions: [] as Array<{ key: string }> }));
        key = again.sessions?.find((s) => sameSession(s.key, short))?.key ?? short;
      }
      openConversation(key);
      callTalksTo(short, true);
      if (!fresh) return;
      const remembered = await gw
        .request<{ file?: { content?: string } }>('sessions.files.get', { sessionKey: 'main', path: modeMemoryPath(next.id) })
        .then((r) => r.file?.content ?? '', () => '');
      await gw.request('chat.send', { sessionKey: key, message: modeOpening(next, voiceLangNow.current.startsWith('en') ? 'en' : 'es', remembered), deliver: false, thinking: 'low', idempotencyKey: crypto.randomUUID() });
    })().catch((error: unknown) => setNotice(errorText(error)));
  };
  // The agent calling the owner by itself (Care): the animated screen opens with the call on it.
  const [careCall, setCareCall] = useState<CareCall | null>(null);
  useEffect(() => {
    const ring = (raw: unknown) => {
      const call = asCareCall(raw);
      if (!call) return;
      chosenAt.current = 0;
      setCar(false);
      setCompanion(true);
      setCareCall(call);
    };
    const onCard = (e: Event) => ring((e as CustomEvent).detail);
    // Opened (or back on screen) while it rings: the call is still there.
    const look = () => {
      if (document.hidden) return;
      void fetch('/faro/api/care')
        .then((r) => (r.ok ? r.json() : null))
        .then((body: { pending?: unknown } | null) => body?.pending && ring(body.pending))
        .catch(() => undefined);
    };
    look();
    window.addEventListener('faro:card', onCard);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.removeEventListener('faro:card', onCard);
      document.removeEventListener('visibilitychange', look);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Faro Phone ended a call whose task is done: back to the home screen (the car view stays on top if it is on).
  useEffect(() => {
    // Back to the view chosen in Settings → Appearance (the normal chat stays as it is).
    const home = () => {
      if (Date.now() - chosenAt.current < 15 * 60_000) return;
      const view = currentPrefs().startView;
      if (view === 'companion') setCompanion(true);
      else if (view === 'car') setCar(true);
    };
    window.addEventListener('faro:simple', home);
    return () => window.removeEventListener('faro:simple', home);
  }, []);
  // Faro is the car tablet's home screen: its home button brings the car view back.
  useEffect(() => {
    const back = () => setCar(true);
    window.addEventListener('faro:car', back);
    return () => window.removeEventListener('faro:car', back);
  });
  const setCar = (on: boolean) => {
    setCarState(on);
    try {
      if (on) localStorage.setItem('faro.car', '1');
      else localStorage.removeItem('faro.car');
    } catch {
      /* private mode */
    }
  };
  const canMuteApp = nativeCall && !!phoneApp?.setMuted;
  useEffect(() => {
    if (!nativeCall) return;
    const read = () => {
      setAppCall(phoneApp?.callState?.() ?? 'off');
      setAppMuted(!!phoneApp?.muted?.());
    };
    read();
    const timer = window.setInterval(read, 700);
    return () => window.clearInterval(timer);
  }, [nativeCall]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleAppCall = () => {
    // The call talks to the conversation open here, not always the main one.
    if (appCall === 'off') {
      callTalksTo(sessionKey.current || 'main');
      phoneApp?.startCall?.();
    }
    else phoneApp?.endCall?.();
    window.setTimeout(() => setAppCall(phoneApp?.callState?.() ?? 'off'), 300);
  };

  /** Mutes the microphone during the app's call: the agent keeps working and talking. */
  const toggleAppMute = () => {
    phoneApp?.setMuted?.(!appMuted);
    // What the phone really has (the bubble shows the same), not what was asked.
    setAppMuted(!!phoneApp?.muted?.());
  };
  // The app's call and the chat's dictation never listen at once.
  useEffect(() => {
    if (appCall !== 'off') dictation.current?.stop();
  }, [appCall]);

  // ---- the live channel -------------------------------------------------------
  const [historyFailed, setHistoryFailed] = useState(false);
  const loadHistory = useCallback(() => {
    const gw = gateway.current;
    if (!gw) return;
    const asked = sessionKey.current || 'main';
    gw.request<History>('chat.history', { sessionKey: asked, limit: 200 })
      .then((history) => {
        // Another conversation was opened while this one was on its way. (The same one may have gained its full name meanwhile.)
        if (!sameSession(sessionKey.current || 'main', asked)) return;
        if (sameSession(history.sessionKey, asked) && history.sessionKey.length > asked.length) sessionKey.current = history.sessionKey;
        setHistoryFailed(false);
        setChat((current) => ({ ...current, messages: fromHistory(history.messages), stale: false }));
        setLoaded(true);
      })
      .catch(() => {
        if (!sameSession(sessionKey.current || 'main', asked)) return;
        // A failed read is not evidence of a missing conversation: only sessions.list can confirm
        // removal. If the remembered conversation is really gone, back to the main one (as before);
        // otherwise say it could not load, with a retry, and keep the conversation chosen.
        const fail = () => {
          if (!sameSession(sessionKey.current || 'main', asked)) return;
          setHistoryFailed(true);
          setLoaded(true);
        };
        if (asked === 'main' || asked.endsWith(':main')) return fail();
        gw.request<{ sessions?: Array<{ key: string }> }>('sessions.list', { limit: 200 })
          .then((list) => {
            if (!sameSession(sessionKey.current || 'main', asked)) return;
            if (Array.isArray(list.sessions) && !list.sessions.some((s) => sameSession(s.key, asked))) {
              sessionKey.current = '';
              store(SESSION_KEY, null);
              loadHistory();
            } else fail();
          })
          .catch(fail);
      });
  }, []);

  // Which model answers here, how hard it thinks, and how full its context is.
  // The agent's own picture, as its identity says; the Faro orb until it has one.
  const [avatar, setAvatar] = useState('');
  // The key vault's "AI accounts" button lands here with ?ai=1: the agent's profile opens on connecting.
  const [askedAi] = useState(() => new URLSearchParams(location.search).has('ai'));
  const [profile, setProfile] = useState(askedAi);
  // The agent's sheet (identity, dreams) opened from its profile on the animated screen: over it.
  const [sheetOver, setSheetOver] = useState(false);
  // Tasks or the Library opened from the animated screen's buttons: over it as well.
  const [paneOver, setPaneOver] = useState<'' | 'tasks' | 'library'>('');
  // The back gesture closes what is open on top, newest first; with nothing open it goes to the
  // animated screen (the main one). It never closes the app.
  const chatRoot = useRef<HTMLDivElement>(null);
  const faceVisible = companion && !companionChat;
  const previousView = useRef({ companion, companionChat });
  useEffect(() => {
    const before = previousView.current;
    previousView.current = { companion, companionChat };
    if (profile || modesOpen || paneOver || sheetOver || docsOpen || drawer || car) return;
    if (before.companion === companion && before.companionChat === companionChat) return;
    const selector = faceVisible ? '.open-chat' : companionChat ? '.head-back' : '.head-simple';
    chatRoot.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [companion, companionChat, faceVisible, profile, modesOpen, paneOver, sheetOver, docsOpen, drawer, car]);
  useBack(!!paneOver, () => setPaneOver(''));
  useBack(companion && companionChat, () => setCompanionChat(false));
  const paneBox = useRef<HTMLDivElement>(null);
  const sheetBox = useRef<HTMLDivElement>(null);
  useFocusTrap(paneBox, !!paneOver && companion);
  useFocusTrap(sheetBox, sheetOver && companion);
  useLayer(companion && companionChat, () => setCompanionChat(false));
  useLayer(!!paneOver, () => setPaneOver(''));
  useLayer(sheetOver, () => setSheetOver(false));
  useBack(sheetOver, () => setSheetOver(false));
  useBack(profile, () => setProfile(false));
  useBack(drawer, () => setDrawer(false));
  useBack(modesOpen, () => setModesOpen(false));
  useBackHome(() => {
    setTab('chat');
    setCompanion(true);
  });
  useEffect(() => {
    if (askedAi) history.replaceState(null, '', location.pathname);
  }, [askedAi]);
  /** The agent has no AI account to think with yet. */
  const [brainless, setBrainless] = useState(false);
  /** A reply that has shown nothing for a long while (the engine retrying a refusing AI account). */
  const [slow, setSlow] = useState(false);
  // The installed app wears the agent's picture: redrawn whenever the picture changes.
  const iconFor = useRef('');
  useEffect(() => {
    if (!state.admin || !avatar.startsWith('/') || avatar === state.appIconSource || iconFor.current === avatar) return;
    iconFor.current = avatar;
    publishAppIcon(avatar).then(
      () => onStateChange({ ...state, appIconSource: avatar }),
      () => undefined,
    );
  }, [avatar, state, onStateChange]);
  const [sheetStart, setSheetStart] = useState<'activity' | 'identity' | 'dreams'>('activity');
  const loadIdentity = useCallback(() => {
    const agentNow = /^agent:([^:]+):/.exec(sessionKey.current)?.[1];
    void gateway.current
      ?.request<{ avatar?: string }>('agent.identity.get', agentNow ? { agentId: agentNow } : {})
      .then((identity) => {
        const picture = identity.avatar ?? '';
        setAvatar(picture.startsWith('/') && !picture.startsWith('//') ? picture : picture.startsWith('data:image/') ? picture : '');
      })
      .catch(() => undefined);
  }, []);
  const loadSession = useCallback(() => {
    const gw = gateway.current;
    if (!gw) return;
    gw.request<{ sessions?: Array<Record<string, unknown>> }>('sessions.list', { limit: 100 })
      .then((list) => {
        const entry = list.sessions?.find((s) => sameSession(s.key, sessionKey.current || 'main') && (s.isMain === true || s.key === sessionKey.current || !sameSession(sessionKey.current || 'main', 'main')));
        if (!entry) {
          // A conversation remembered on this device that no longer exists: back to the main one.
          if (sessionKey.current && !sameSession(sessionKey.current, 'main') && (list.sessions?.length ?? 0) < 100) setLost(true);
          return;
        }
        if (typeof entry.key === 'string') sessionKey.current = entry.key;
        setTitle(conversationTitle(entry));
        setAside(stored<ChatMessage[]>(ASIDE_KEY + sessionKey.current, []));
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
        // No account the agent can think with (every model in the catalogue says it is unavailable):
        // the chat says so plainly instead of "working…" forever.
        const all = list.models ?? [];
        setBrainless(all.length > 0 && all.every((m) => m.available === false));
        // Just after a restart the engine has not read its catalogue yet: ask again shortly.
        if (choices.length === 0) window.setTimeout(loadModels, 8000);
      })
      .catch(() => window.setTimeout(loadModels, 8000));
  }, []);

  /** What the agent is waiting on a person for: a question, a secret, leave to run a command. */
  const loadRequests = useCallback(() => {
    const gw = gateway.current;
    if (!gw) return;
    gw.request<{ questions?: Array<Ask & { status?: string }> }>('question.list', {})
      .then((list) => setAsks((list.questions ?? []).filter((q) => q.status === undefined || q.status === 'pending')))
      .catch(() => undefined);
    gw.request<Approval[] | { approvals?: Approval[] }>('exec.approval.list', {})
      .then((list) => setApprovals(Array.isArray(list) ? list : (list.approvals ?? [])))
      .catch(() => undefined);
  }, []);

  const loadSkills = useCallback(() => {
    gateway.current
      ?.request<{ skills?: Array<Record<string, unknown>> }>('skills.status', {})
      .then((status) =>
        setSkills(
          (status.skills ?? [])
            .filter((skill) => skill.eligible === true && skill.disabled !== true && skill.userInvocable !== false && typeof skill.name === 'string')
            // The owner's own skills first: the ones their brain brought.
            .sort((a, b) => Number(b.source === 'openclaw-extra') - Number(a.source === 'openclaw-extra') || String(a.name).localeCompare(String(b.name)))
            .map((skill) => ({ name: String(skill.name), description: typeof skill.description === 'string' ? skill.description : '' })),
        ),
      )
      .catch(() => undefined);
  }, []);

  /** Reads another conversation: everything on screen belongs to the one being left. */
  const [lost, setLost] = useState(false);
  const openConversation = useCallback(
    (key: string) => {
      setDrawer(false);
      if (key && key === sessionKey.current) return;
      // What was being written stays with its conversation, and the one opened gets back its own.
      drafts.current.keep(sessionKey.current, { text: draftNow.current, quote: replyingNow.current, files: filesNow.current });
      const back = drafts.current.take(key);
      setDraft(back.text);
      setReplying(back.quote);
      setFiles(back.files);
      sessionKey.current = key;
      store(SESSION_KEY, key || null);
      // During the app's call, the call follows to the conversation opened.
      if ((phoneApp?.callState?.() ?? 'off') !== 'off') callTalksTo(key || 'main', true);
      setModeId(modeOfSession(key)?.id ?? null);
      pinned.current = true;
      setChat(emptyChat);
      setLoaded(false);
      setHistoryFailed(false);
      setSession(null);
      setAside([]);
      setTitle('');
      setTarget('');
      loadHistory();
      loadSession();
    },
    [loadHistory, loadSession],
  );
  useEffect(() => {
    if (!lost) return;
    setLost(false);
    openConversation('');
  }, [lost, openConversation]);

  const patchSession = (patch: Record<string, unknown>) => {
    const gw = gateway.current;
    if (!gw || !sessionKey.current.startsWith('agent:')) return;
    gw.request('sessions.patch', { key: sessionKey.current, ...patch })
      .catch((error: unknown) => setNotice(errorText(error)))
      .finally(loadSession);
  };

  useEffect(() => {
    const gw = new Gateway({
      onStatus: setStatus,
      onEvent: (event) => {
        // Learn the conversation's full name from the engine the first time it uses it.
        if (/^(question|exec\.approval)\.(requested|resolved)$/.test(event.event)) loadRequests();
        const key = event.payload.sessionKey;
        if (typeof key === 'string' && key.startsWith('agent:') && key !== sessionKey.current && sameSession(key, sessionKey.current || 'main')) sessionKey.current = key;
        setChat((current) => reduce(current, event, sessionKey.current || 'main', Date.now()));
      },
      onReady: () => {
        // Without this the engine does not send this screen what the agent is doing.
        void gw.request('sessions.subscribe').catch(() => undefined);
        loadHistory();
        loadSession();
        loadIdentity();
        loadModels();
        loadSkills();
        loadRequests();
      },
    });
    gateway.current = gw;
    gw.start();
    // Back in view (a phone unlocked, a tab returned to): make sure the line is alive and catch up.
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      gw.wake();
      loadRequests();
      if (voiceOn.current) resumeCall.current();
      else if (!running.current) loadHistory();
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
  }, [loadHistory, loadSession, loadIdentity, loadModels, loadSkills, loadRequests]);

  // Which other AIs have a key in the vault. Only the owner may ask; for anyone else the list stays empty.
  useEffect(() => {
    getHub()
      .then((hub) => setOthers(hub.providers.filter((p) => p.configured).map((p) => p.id)))
      .catch(() => undefined);
  }, []);

  const running = useRef(false);
  running.current = !!chat.run;
  // While the agent works, look now and then for something it is waiting on: its work stands still until answered.
  useEffect(() => {
    if (!chat.run) return;
    const timer = window.setInterval(loadRequests, 5000);
    return () => window.clearInterval(timer);
  }, [chat.run, loadRequests]);
  // After each answer the context has grown: read it again.
  // When the agent opens or changes a page in the shared browser while it works, the Browser
  // pane comes up by itself on that page, once per piece of work: no link to go and look for.
  const working = !!chat.run;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(() => {
    if (!working) return;
    let live = true;
    let before: Map<string, string> | null = null;
    let shown = false;
    const pageOf = (url: string) => {
      try {
        const u = new URL(url);
        return u.host + u.pathname;
      } catch {
        return url;
      }
    };
    const look = async () => {
      const response = await fetch('/faro/api/browser/tabs').catch(() => null);
      if (!live || !response) return;
      if (response.status === 403) return window.clearInterval(timer);
      if (!response.ok) return;
      const { tabs } = (await response.json()) as { tabs: Array<{ id: string; url: string }> };
      const now = new Map(tabs.map((tab) => [tab.id, tab.url]));
      if (!before) {
        before = now;
        return;
      }
      const changed = tabs.find((tab) => !before!.has(tab.id) ? tab.url !== 'about:blank' : pageOf(before!.get(tab.id)!) !== pageOf(tab.url));
      before = now;
      if (!changed || shown || tabRef.current !== 'chat') return;
      shown = true;
      localStorage.setItem('faro.browser-tab', changed.id);
      chooseBrowseMode('web');
      setTab('desktop');
    };
    void look();
    const timer = window.setInterval(() => void look(), 2_500);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [working]);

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
  const send = useCallback((text: string, to?: string) => {
    const message = text.trim();
    const gw = gateway.current;
    if (!message || !gw) return;
    // Written in another conversation (an upload that finished after switching): it goes there, not here.
    if (to !== undefined && draftKey(sessionKey.current) !== draftKey(to)) {
      gw.request('chat.send', { sessionKey: to || 'main', message, deliver: false, idempotencyKey: crypto.randomUUID() }).catch((error: unknown) => setNotice(fill(t.chatSendElsewhereFailed, { reason: errorText(error) })));
      return;
    }
    // "Pon de fondo una ciudad de noche": the animated screen's background changes at once, drawn
    // by Faro itself, whatever the agent then answers (its own [[screen background …]] still counts).
    const backdropAsked = backdropAskedIn(message);
    if (backdropAsked) {
      saveBackdrop(backdropAsked === 'auto' ? null : backdropAsked);
      window.dispatchEvent(new CustomEvent('faro:backdrop'));
    }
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
      .catch((error: unknown) => setChat((current) => withSendFailure(current, id, errorText(error))));
  }, [loadHistory]);

  // ---- an answer read aloud on demand (its play button), in the agent's voice -------
  const [listening, setListening] = useState<string | null>(null);
  const listenAudio = useRef<HTMLAudioElement | null>(null);
  const listenTo = useCallback((id: string, text: string) => {
    const audio = (listenAudio.current ??= new Audio());
    audio.pause();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    if (listening === id) return setListening(null);
    const words = text.slice(0, 2500);
    if (!words.trim()) return;
    setListening(id);
    const done = () => setListening((now) => (now === id ? null : now));
    const browserVoice = () => {
      if (!('speechSynthesis' in window)) return done();
      const utterance = new SpeechSynthesisUtterance(words);
      utterance.lang = voiceLangNow.current;
      utterance.onend = utterance.onerror = done;
      window.speechSynthesis.speak(utterance);
    };
    const gw = gateway.current;
    if (!gw) return browserVoice();
    gw.request<{ audioBase64?: string; mimeType?: string }>('tts.speak', { text: words }, 45_000)
      .then((speech) => {
        if (!speech.audioBase64) return browserVoice();
        if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
        audio.src = soundUrl(speech.audioBase64, speech.mimeType ?? 'audio/mpeg');
        audio.onended = done;
        audio.onerror = browserVoice;
        return audio.play();
      })
      .catch(browserVoice);
  }, [listening]);

  /** Asks the last question again, for a new answer. */
  const retryLast = useCallback(() => {
    const messages = chat.messages;
    const lastAnswer = messages.map((m) => m.role).lastIndexOf('assistant');
    const question = [...messages.slice(0, lastAnswer)].reverse().find((m) => m.role === 'user');
    if (question?.text.trim()) send(question.text);
  }, [chat.messages, send]);

  /** A question for another AI, through Faro's own router. It is shown here but is not part of the agent's conversation. */
  const sendAside = (text: string, to: ApiTarget) => {
    const prompt = text.trim();
    if (!prompt) return;
    const name = OTHER_NAMES[to];
    const key = ASIDE_KEY + sessionKey.current;
    const keep = (next: ChatMessage[]) => {
      const kept = next.slice(-40);
      store(key, kept);
      return kept;
    };
    const now = Date.now();
    pinned.current = true;
    setAsking(true);
    setAside((current) => keep([...current, { id: `a${now}`, role: 'user', text: prompt, at: now, tools: [], via: name }]));
    ask(prompt, to)
      .then((task) => {
        const body = task.answer ?? fill(t.asideFailed, { name, reason: task.error ?? 'error' });
        setAside((current) => keep([...current, { id: `a${now}r`, role: 'assistant', text: body, at: Date.now(), tools: [], via: name, ...(task.answer ? {} : { failed: task.error ?? 'error' }) }]));
      })
      .catch((error: unknown) => setNotice(fill(t.asideFailed, { name, reason: errorText(error) })))
      .finally(() => setAsking(false));
  };
  // "Try" on a card in Menu → Connections: the example is asked in the chat.
  const sendNow = useRef(send);
  sendNow.current = send;
  useEffect(() => {
    const onTry = (e: Event) => {
      const text = String((e as CustomEvent).detail ?? '').slice(0, 300);
      if (text) sendNow.current(text);
    };
    window.addEventListener('faro:try', onTry);
    return () => window.removeEventListener('faro:try', onTry);
  }, []);

  const replyTo = useCallback((target: ReplyTarget) => {
    setReplying(target);
    window.setTimeout(() => box.current?.focus(), 0);
  }, []);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if ((!draft.trim() && files.length === 0) || uploading || asking) return;
    const quote = replying;
    if (held && !target) return setNotice(t.askFirst);
    if (target && files.length > 0) return setNotice(fill(t.asideNoFiles, { agent }));
    if (target) {
      setReplying(null);
      sendAside(withReply(quote, draft), target);
      setDraft('');
      return;
    }
    if (files.length === 0) {
      setReplying(null);
      send(withReply(quote, draft));
      setDraft('');
      return;
    }
    // Files go to the server first, where the agent can read them; the message then says where they are.
    // It is sent to the conversation it was written in, even if another one is open by then.
    const from = sessionKey.current || 'main';
    const wrote = draft;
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
        send(withReply(quote, `${wrote.trim() || t.chatSeeAttached}\n\n${ATTACHED_HEADER}\n${lines.join('\n')}`), from);
        // Keep any edits made while the upload was in flight, even after switching away.
        if (draftKey(sessionKey.current) === draftKey(from)) {
          setDraft((current) => (current === wrote ? '' : current));
          setReplying((current) => (current === quote ? null : current));
          setFiles((current) => current.filter((file) => !files.includes(file)));
        } else {
          drafts.current.keep(from, withoutSentFiles(drafts.current.take(from), wrote, files, quote));
        }
      })
      .catch((error: unknown) => setNotice(fill(t.chatUploadFailed, { reason: errorText(error) })))
      .finally(() => setUploading(false));
  };
  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const origin = sessionKey.current;
    const picked = [...list];
    if (picker.current) picker.current.value = '';
    const tooBig = picked.find((file) => file.size > 200 * 1024 * 1024);
    if (tooBig) setNotice(fill(t.chatFileTooBig, { name: tooBig.name }));
    // Phones can hand back a file they cannot actually give (a cloud copy, another app's private
    // folder): it shows up empty or fails to read. Say so instead of attaching nothing silently.
    void Promise.all(
      picked
        .filter((file) => file.size <= 200 * 1024 * 1024)
        .map((file) =>
          file.size === 0
            ? Promise.resolve(null)
            : file
                .slice(0, 1)
                .arrayBuffer()
                .then(() => file)
                .catch(() => null),
        ),
    ).then((checked) => {
      const usable = checked.filter((file): file is File => file !== null);
      const lost = picked.find((file) => file.size <= 200 * 1024 * 1024 && !usable.includes(file));
      if (lost) setNotice(fill(t.chatFileUnreadable, { name: lost.name || 'audio' }));
      if (!usable.length) return;
      if (draftKey(origin) === draftKey(sessionKey.current)) {
        setFiles((current) => [...current, ...usable].slice(0, 10));
      } else {
        drafts.current.addFiles(origin, usable);
      }
    });
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on a keyboard; on a phone Enter is a new line and the button sends.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && enterSends()) {
      event.preventDefault();
      submit();
    }
  };
  const stopRun = () => {
    const run = chat.run;
    if (run) void gateway.current?.request('chat.abort', { sessionKey: sessionKey.current, runId: run.runId }).catch(() => undefined);
  };

  // ---- dictating: speech becomes the draft, and the person sends it ---------------
  const toggleDictation = () => {
    if (dictation.current) return dictation.current.stop();
    const Recognizer = recognitionClass();
    if (!Recognizer) {
      // The check for the server's own speech to text may not have answered yet: ask again.
      void probeServerSpeech(true).then((ready) => (ready ? toggleDictation() : setNotice(t.voiceUnsupported)));
      return;
    }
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
      if (!voiceOn.current) releaseMicrophone();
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
  /**
   * Takes down what the person says, then sends it. The microphone is only open while the agent is
   * silent: a phone's speaker is right next to its microphone, and what the agent said was heard back
   * and sent as if the person had said it. To speak over the agent, the person taps the microphone.
   */
  const listen = useCallback((grace = false) => {
    const Recognizer = recognitionClass();
    if (!Recognizer || !voiceOn.current) return;
    setVoice('listening');
    // Faro is not on screen (the agent opened another app): the phone would cut the microphone
    // and the call would seem to hang up. It waits instead, and listens again on return.
    if (document.visibilityState === 'hidden') return void trace('listen: waits, Faro off screen');
    trace(`listen${grace ? ' (grace)' : ''}${mutedNow.current ? ' muted' : ''}${heldNow.current ? ' held' : ''}`);
    // Muted: the conversation stays open, and nothing is taken down until the microphone is opened again.
    if (mutedNow.current || heldNow.current) {
      // Muted mid-phrase: what was already said still goes out.
      const kept = carry.current;
      carry.current = '';
      if (kept && voiceOn.current) {
        setHeard('');
        setVoice('waiting');
        send(`${kept}\n\n${cutIn.current ? `${CUT_IN_NOTE}\n${SPOKEN_NOTE}` : SPOKEN_NOTE}`);
      }
      return;
    }
    const rec = new Recognizer();
    recognition.current = rec;
    rec.lang = voiceLangNow.current;
    rec.continuous = false;
    rec.interimResults = true;
    let final = '';
    // After a phrase, the microphone stays open a moment longer so a pause for breath does not send it.
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    if (grace) graceTimer = setTimeout(() => rec.stop(), 1500);
    rec.onstart = () => {
      // A short buzz tells the person the microphone is open (phones that cannot vibrate ignore it).
      if (!grace) navigator.vibrate?.(40);
    };
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        if (result.isFinal) final += result[0]!.transcript;
        else interim += result[0]!.transcript;
      }
      if (graceTimer && (final || interim)) {
        clearTimeout(graceTimer);
        graceTimer = undefined;
      }
      setHeard([carry.current, final + interim].filter(Boolean).join(' ').trim());
    };
    rec.onerror = (event) => {
      trace(`recognition error: ${event.error}`);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setNotice(t.voiceDenied);
        endVoice();
      }
    };
    rec.onend = () => {
      trace(`recognition ended${recognition.current !== rec ? ' (replaced)' : ''} final=${final.trim().length} carry=${carry.current.length} silences=${silences.current}`);
      if (!voiceOn.current || recognition.current !== rec) return;
      recognition.current = null;
      clearTimeout(graceTimer);
      if (final.trim()) {
        carry.current = [carry.current, final.trim()].filter(Boolean).join(' ');
        return listen(true);
      }
      const said = carry.current || final.trim();
      carry.current = '';
      setHeard('');
      // Nothing said: listen again a few times, then close the microphone rather than chime forever.
      if (!said) {
        if (++silences.current < 3) return listen();
        silences.current = 0;
        trace('microphone closed after three silences');
        mutedNow.current = true;
        setMuted(true);
        return;
      }
      silences.current = 0;
      const note = cutIn.current ? `${CUT_IN_NOTE}\n${SPOKEN_NOTE}` : SPOKEN_NOTE;
      cutIn.current = false;
      setVoice('waiting');
      lastAskAt.current = Date.now();
      send(`${said}\n\n${note}`);
    };
    try {
      rec.start();
    } catch {
      // A second start while one is running: the running one carries on.
    }
  }, [send]);

  const endVoice = useCallback(() => {
    if (voiceOn.current) trace('call ended');
    sessionStorage.removeItem('faro.call');
    voiceOn.current = false;
    releaseMicrophone();
    mutedNow.current = false;
    setMuted(false);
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
  // While the agent works or speaks the microphone is closed: nothing around it, its own voice included, is taken down.
  useEffect(() => {
    if (voice !== 'waiting' && voice !== 'speaking') return;
    const rec = recognition.current;
    recognition.current = null;
    rec?.abort();
    setHeard('');
  }, [voice]);
  useEffect(() => () => dictation.current?.abort(), []);

  const startCall = () => {
    if (voiceOn.current) return;
    trace('call started');
    sessionStorage.setItem('faro.call', '1');
    if (!canTalk) {
      void probeServerSpeech(true).then((ready) => (ready ? (setServerSpeech(true), startCallRef.current?.()) : setNotice(t.voiceUnsupported)));
      return;
    }
    dictation.current?.abort();
    voiceOn.current = true;
    silences.current = 0;
    // Phones only let a page make sound after a tap: this tap opens the way for the answers to come.
    const audio = player.current ?? new Audio();
    player.current = audio;
    audio.onended = audio.onerror = null;
    audio.src = soundUrl(SILENCE, 'audio/wav');
    void audio.play().catch(() => undefined);
    if ('speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(''));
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
  startCallRef.current = startCall;


  /**
   * The one switch of a call. While the agent speaks, it stops it and opens the microphone. Otherwise
   * it closes or opens the microphone; closed, nothing around is taken down, and the agent still speaks.
   */
  const toggleMute = () => {
    if (!voiceOn.current) return;
    if (voice === 'speaking') return interrupt();
    const next = !mutedNow.current;
    mutedNow.current = next;
    setMuted(next);
    if (next) {
      const rec = recognition.current;
      recognition.current = null;
      rec?.abort();
      setHeard('');
    } else if (voice === 'listening') {
      silences.current = 0;
      listen();
    }
  };

  // A card came up during a spoken conversation: stop taking down what is said; listen again once it is answered.
  useEffect(() => {
    if (!voiceOn.current) return;
    if (held) {
      const rec = recognition.current;
      recognition.current = null;
      rec?.abort();
      setHeard('');
    } else if (voice === 'listening' && !recognition.current) listen();
  }, [held]);

  /** Stops whatever is being said and listens: the person spoke over the agent, or tapped. */
  const interrupt = () => {
    if (!voiceOn.current || voice !== 'speaking') return;
    if (player.current) {
      player.current.onended = player.current.onerror = null;
      player.current.pause();
    }
    window.speechSynthesis?.cancel();
    // Stopped to be heard: the microphone opens even if it was closed, and the agent is told it was cut off.
    cutIn.current = true;
    mutedNow.current = false;
    setMuted(false);
    silences.current = 0;
    listen();
  };

  // When the answer to something said aloud is complete, say it, then listen again.
  const last = chat.messages[chat.messages.length - 1];
  useEffect(() => {
    if (voice !== 'waiting' || chat.run || !last || last.role !== 'assistant' || spoken.current === last.id || spokenText.current === last.text) return;
    // Off screen the phone would not play it: it is read when Faro comes back.
    if (document.visibilityState === 'hidden') return void trace('answer waits: Faro off screen');
    trace('speaking the answer');
    spoken.current = last.id;
    spokenText.current = last.text;
    const words = forSpeech(splitMedia(last.text).text);
    if (!words) return listen();
    setVoice('speaking');
    // Finished speaking: the microphone opens, unless the person closed it.
    const again = () => {
      if (voiceOn.current && voiceNow.current === 'speaking') listen();
    };
    const browserVoice = () => {
      if (!voiceOn.current) return;
      // Some web views (Faro Phone's) have no voice of their own: just listen again.
      if (!('speechSynthesis' in window)) return again();
      const utterance = new SpeechSynthesisUtterance(words);
      utterance.lang = voiceLangNow.current;
      utterance.onend = utterance.onerror = again;
      window.speechSynthesis.speak(utterance);
    };
    // The agent's own voice, made by the engine; the browser's voice if that fails.
    const gw = gateway.current;
    const audio = player.current;
    if (!gw || !audio) return browserVoice();
    // The free voice service turns a request away now and then: ask a second time before giving up on the agent's voice.
    const speak = () => gw.request<{ audioBase64?: string; mimeType?: string }>('tts.speak', { text: words.slice(0, 2500) }, 45_000);
    speak()
      .catch(() => new Promise((resolve) => window.setTimeout(resolve, 900)).then(speak))
      .then((speech) => {
        if (!voiceOn.current) return;
        if (!speech.audioBase64) {
          trace('engine voice: no audio, browser voice');
          return browserVoice();
        }
        audio.onended = again;
        audio.onerror = () => {
          trace('engine voice: audio error, browser voice');
          browserVoice();
        };
        if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
        audio.src = soundUrl(speech.audioBase64, speech.mimeType ?? 'audio/mpeg');
        audio.play().catch((error: unknown) => {
          trace(`engine voice: play refused (${error instanceof Error ? error.name : 'error'}), browser voice`);
          browserVoice();
        });
      })
      .catch((error: unknown) => {
        trace(`engine voice failed: ${errorText(error)}`);
        browserVoice();
      });
  }, [voice, chat.run, last, listen]);

  // ---- a call survives Faro going to the background -------------------------------
  // While the agent uses other apps Faro is off screen and the phone cuts its microphone.
  // The call does not end: on return it catches up with the conversation, reads what the
  // agent answered meanwhile, then listens again.
  resumeCall.current = (attempt = 0) => {
    const gw = gateway.current;
    trace(`resume call (attempt ${attempt})${voiceOn.current ? '' : ': no call on'}${gw ? '' : ': no line'}`);
    if (!gw || !voiceOn.current) return;
    const lock = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    void lock
      ?.request('screen')
      .then((held) => {
        if (voiceOn.current) wakeLock.current = held;
        else void held.release();
      })
      .catch(() => undefined);
    const asked = sessionKey.current || 'main';
    gw.request<History>('chat.history', { sessionKey: asked, limit: 200 }, 15_000)
      .then((history) => {
        if (!voiceOn.current || !sameSession(sessionKey.current || 'main', asked)) return;
        const messages = fromHistory(history.messages);
        const latest = messages[messages.length - 1];
        const answered = latest?.role === 'assistant' && (!latest.at || latest.at >= lastAskAt.current - 1000);
        trace(`resume: answered=${answered} new=${!!latest && latest.text !== spokenText.current} state=${voiceNow.current}`);
        // An answer that arrived while away also ends the run this screen was still showing.
        setChat((current) => ({ ...current, messages, stale: false, ...(answered ? { run: null } : {}) }));
        if (answered && latest.text !== spokenText.current) setVoice('waiting');
        else if (!answered && voiceNow.current === 'waiting') return;
        else listen();
      })
      // Coming back, the line is often still reconnecting: try again shortly.
      .catch((error: unknown) => {
        trace(`resume: history failed (${errorText(error)})`);
        if (attempt < 4) window.setTimeout(() => resumeCall.current(attempt + 1), 1500);
        else listen();
      });
  };
  useEffect(() => {
    const away = () => {
      if (document.visibilityState !== 'hidden' || !voiceOn.current) return;
      const rec = recognition.current;
      recognition.current = null;
      rec?.abort();
      setHeard('');
    };
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, []);

  // ---- keeping the latest in view, unless the person scrolled up to read ----------
  useLayoutEffect(() => {
    const el = thread.current;
    if (el && pinned.current) el.scrollTop = chat.messages.length || chat.run ? el.scrollHeight : 0;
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
      if (pinned.current) el.scrollTop = el.querySelector('.chat-empty') ? 0 : el.scrollHeight;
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
  // What other AIs answered is kept beside the conversation and shown in its place in time.
  const shown = aside.length ? [...chat.messages, ...aside].sort((a, b) => a.at - b.at) : chat.messages;
  const lastAnswerId = [...chat.messages].reverse().find((m) => m.role === 'assistant')?.id;
  const turn = useMemo(() => turnResult(chat.messages), [chat.messages]);
  // The AI account refused (out of requests, or overloaded): say what is going on and what to do.
  const limited = chat.run ? null : aiLimit(chat.messages.find((m) => m.id === lastAnswerId)?.text);
  const quietRun = chat.run && !chat.run.text && chat.run.tools.length === 0 ? chat.run.runId : '';
  useEffect(() => {
    setSlow(false);
    if (!quietRun) return;
    const timer = window.setTimeout(() => setSlow(true), 45_000);
    return () => window.clearTimeout(timer);
  }, [quietRun]);
  // In the Companion, a finished answer with something to look at (a picture,
  // a document, a link) opens over them, so the person sees it instead of hunting for it.
  const [resultId, setResultId] = useState<string | null>(null);
  const resultSeen = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!loaded) return;
    // What was already there when Faro opened is not news.
    if (resultSeen.current === undefined) {
      resultSeen.current = lastAnswerId ?? null;
      return;
    }
    if (chat.run || !lastAnswerId || lastAnswerId === resultSeen.current) return;
    resultSeen.current = lastAnswerId;
    // An answer to something asked in the last half hour comes over the animated screen (a picture
    // or a document can take minutes to make); one much later (a task forgotten or cancelled long
    // ago) waits in the chat.
    const asked = [...chat.messages].reverse().find((m) => m.role === 'user');
    const fresh = !!asked && Date.now() - asked.at < 30 * 60_000;
    // Already in the written conversation, it is right there in the thread: nothing comes over it.
    // Pictures and files are shown on the Companion itself (below); this is for the rest (links, tables).
    if (companion && !companionChat && fresh && !turn && hasSomethingToSee(chat.messages.find((m) => m.id === lastAnswerId))) setResultId(lastAnswerId);
  }, [loaded, lastAnswerId, chat.run, companion, companionChat, chat.messages, turn]);
  const resultMessage = resultId ? chat.messages.find((m) => m.id === resultId) : undefined;
  // What the last turn made to look at (a picture, a song, a document), on the Companion between its
  // face and its buttons. It opens once when it arrives (never while the answer is still coming, and
  // not what was already there when Faro opened); once closed it stays closed until something new
  // comes, with a small button to see it again.
  const [shownTurn, setShownTurn] = useState('');
  const [turnClosed, setTurnClosed] = useState(false);
  const turnSeen = useRef<string | undefined>(undefined);
  const turnSession = useRef('');
  useEffect(() => {
    if (!loaded) return;
    const key = turn?.key ?? '';
    // What was there when Faro opened, or in a conversation just switched to, is not news.
    if (turnSeen.current === undefined || turnSession.current !== sessionKey.current) {
      turnSeen.current = key;
      turnSession.current = sessionKey.current;
      setShownTurn('');
      return;
    }
    if (chat.run || !key || key === turnSeen.current) return;
    turnSeen.current = key;
    const asked = [...chat.messages].reverse().find((m) => m.role === 'user');
    const fresh = !!asked && Date.now() - asked.at < 30 * 60_000;
    // In the written conversation it is right there in the thread.
    if (!companion || companionChat || !fresh) return;
    setShownTurn(key);
    setTurnClosed(false);
  }, [loaded, turn, chat.run, companion, companionChat, chat.messages]);
  const companionResult = turn && turn.key === shownTurn ? turn : null;
  const slash = /^\/([\w-]*)$/.exec(draft);
  const offered = slash ? skills.filter((skill) => skill.name.includes(slash[1]!.toLowerCase())).slice(0, 30) : [];
  const offeredText = useTranslated(offered.map((skill) => skill.description));

  // Once the first-run setup is on screen it stays there while the connection drops (a phone
  // that opened the ChatGPT sign-in page puts this page in the background): unmounting it would
  // throw away what the owner typed and cancel the sign-in half way.
  if (state.admin && !state.setupDone && status === 'online') setupShown.current = true;
  return (
    <FileSourceContext.Provider value={fileSource}>
    <OpenBrowserContext.Provider value={openBrowser}>
    <ViewerContext.Provider value={setViewing}>
    <div className="chat" ref={chatRoot}>
      {state.admin && !state.setupDone && (status === 'online' || setupShown.current) && gateway.current && (
        <Setup
          state={state}
          agentId={/^agent:([^:]+):/.exec(sessionKey.current)?.[1] ?? 'main'}
          avatar={avatar}
          request={engineRequest}
          onAvatar={(next) => setAvatar(next)}
          onDone={(next, firstMessage) => {
            onStateChange(next);
            loadIdentity();
            if (firstMessage) send(firstMessage);
          }}
        />
      )}
      {profile && gateway.current && (
        <AgentProfile
          state={state}
          agentId={/^agent:([^:]+):/.exec(sessionKey.current)?.[1] ?? 'main'}
          avatar={avatar}
          models={models}
          onModelsChanged={loadModels}
          startConnecting={askedAi}
          request={engineRequest}
          onClose={() => setProfile(false)}
          onChanged={(next) => {
            if (next.avatar !== undefined) setAvatar(next.avatar.startsWith('/') || next.avatar.startsWith('data:image/') ? next.avatar : '');
            if (next.agentName) onStateChange({ ...state, agentName: next.agentName });
          }}
          onOpenSheet={(sheet) => {
            setProfile(false);
            setSheetStart(sheet);
            // On the animated screen it opens over it (switching the normal view's tab hid it behind).
            if (companion) setSheetOver(true);
            else setTab('agent');
          }}
        />
      )}
      {/* Covered by Plans, the Library or the agent's sheet: out of the keyboard's way too. */}
      <header className="chat-head" inert={tab !== 'chat' || faceVisible || car}>
        {companion && companionChat && (
          <button type="button" className="chat-head-button head-back" onClick={() => setCompanionChat(false)} aria-label={fill(t.compBackToFace, { agent })} title={fill(t.compBackToFace, { agent })}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
        )}
        <button type="button" className={`chat-avatar${companion && companionChat ? ' face' : ''}`} onClick={() => setProfile(true)} aria-label={fill(t.profileTitle, { agent })} title={fill(t.profileTitle, { agent })}>
          {companion && companionChat ? (
            // The agent's own animated face, small: it still listens, talks and works here.
            <LiveFace
              face="happy"
              move="still"
              color="#99d9ff"
              talking={(nativeCall ? appCall === 'speaking' && !appMuted : voice === 'speaking')}
              listening={nativeCall ? appCall === 'listening' && !appMuted : voice === 'listening' && !muted}
              task={run ? 'work' : ''}
              width={40}
              height={30}
            />
          ) : (
            <Orb avatar={avatar} className={voice === 'speaking' ? 'speaking' : voice === 'listening' ? 'listening' : run ? 'working' : status} />
          )}
        </button>
        <button type="button" className="chat-title" onClick={() => setDrawer(true)} aria-haspopup="dialog" title={t.convTitle}>
          <strong>
            {agent}
          </strong>
          <span className="muted small">{status === 'online' ? (run ? t.chatWorking : title || state.systemName) : status === 'connecting' ? t.chatConnecting : t.chatOffline}</span>
        </button>
        <button type="button" className={`chat-head-button head-mode${mode ? ' active' : ''}`} onClick={() => setModesOpen(true)} aria-label={t.modesTitle} title={mode ? `${t.modesTitle}: ${mode.name[lang]}` : t.modesTitle}>
          <Icon name="sparkles" size={21} />
          {mode && <span className="chat-dot mode-on" />}
        </button>
        <div className="head-tools">
          <PowerButton agent={agent} />
          {/* One view button: the animated screen, or the car view when that is the start view (over the animated screen, the arrow does it). */}
          {!(companion && companionChat) && (() => {
            const toCar = currentPrefs().startView === 'car';
            const title = toCar ? t.carTitle : t.compOpen;
            const go = () => {
              chosenAt.current = Date.now();
              if (toCar) setCar(true);
              else if (companion) setCompanionChat(false);
              else setCompanion(true);
            };
            return (
              <button type="button" className="chat-head-button head-simple" onClick={go} aria-label={title} title={title}>
                <Icon name={toCar ? 'car' : 'robot'} size={21} />
              </button>
            );
          })()}
          {/* Day or night at a touch (the car view opens by itself in Android Auto and on a car tablet). */}
          <button
            type="button"
            className="chat-head-button head-theme"
            onClick={() => {
              setPrefs({ theme: darkNow ? 'light' : 'dark' });
              setDarkNow(!darkNow);
            }}
            aria-label={darkNow ? t.themeToDay : t.themeToNight}
            title={darkNow ? t.themeToDay : t.themeToNight}
          >
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {darkNow ? (
                <>
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                </>
              ) : (
                <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
              )}
            </svg>
          </button>
          {canMuteApp && appCall !== 'off' && (
            // During the call: stop being heard (to talk with someone else) without hanging up.
            <button
              type="button"
              className={`chat-head-button head-mute${appMuted ? ' active' : ''}`}
              onClick={toggleAppMute}
              aria-label={appMuted ? t.unmuteMic : t.muteMic}
              title={appMuted ? t.unmuteMic : t.muteMic}
              aria-pressed={appMuted}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4" />
                {appMuted && <path d="M3 3l18 18" />}
              </svg>
            </button>
          )}
          {nativeCall && (
            // Inside the app the call is the app's own, and it lives up here, always in reach.
            <button
              type="button"
              className={`chat-head-button head-call${appCall !== 'off' ? ' active' : ''}`}
              onClick={toggleAppCall}
              aria-label={appCall === 'off' ? fill(t.voiceStart, { agent }) : t.voiceStop}
              title={appCall === 'off' ? fill(t.voiceStart, { agent }) : t.voiceStop}
              aria-pressed={appCall !== 'off'}
            >
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />
              </svg>
            </button>
          )}
          <a className="chat-head-button" href="/faro/?section=menu" aria-label={t.chatMenu}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
            {(pendingApprovals > 0 || updates.any) && <span className="chat-dot" />}
          </a>
        </div>
      </header>

      <div className="chat-thread" ref={thread} onScroll={onScroll} inert={tab !== 'chat' || faceVisible || car}>
        <div className="chat-column">
          {historyFailed && (
            <p className="chat-history-error" role="alert">
              {t.historyFailed} <button type="button" className="link" onClick={loadHistory}>{t.retry}</button>
            </p>
          )}
          {loaded && !historyFailed && shown.length === 0 && !run && (
            <div className="chat-empty">
              <Orb avatar={avatar} className="online big" />
              <h2>{fill(t.chatHello, { agent })}</h2>
              <p className="muted">{t.chatHelloHint}</p>
              <div className="chat-starters">
                {t.setupStarters.map((starter) => (
                  <button key={starter} type="button" onClick={() => send(fill(starter, { agent }))} disabled={status !== 'online'}>
                    {fill(starter, { agent })}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!loaded && <p className="muted chat-loading">{t.loading}</p>}
          {shown.map((message) => (
            <Bubble
              key={message.id}
              message={message}
              agent={agent}
              onReply={replyTo}
              actions={message.role === 'assistant' ? { listen: listenTo, listening, retry: message.id === lastAnswerId && !run ? retryLast : undefined } : undefined}
            />
          ))}
          {asking && target && (
            <div className="chat-row agent live">
              <p className="chat-thinking">{fill(t.voiceThinking, { agent: OTHER_NAMES[target] })}</p>
            </div>
          )}
          {run && (
            <div className="chat-row agent live">
              <Tools tools={run.tools} />
              <BrowserCard tools={run.tools} />
              {run.text ? <Markdown text={withoutVoiceTags(run.text)} /> : <p className="chat-thinking">{fill(t.voiceThinking, { agent })}</p>}
            </div>
          )}
        </div>
      </div>

      <div className="chat-requests" inert={faceVisible || car}>
        <Requests asks={asks} approvals={approvals} request={fileSource.request} onDone={loadRequests} />
      </div>
      {limited && !brainless && (
        <div className="chat-brainless" role="status">
          <span>
            {fill(limited === 'busy' ? t.chatBusy : providerOf(session?.model) === 'google' ? t.chatLimitGemini : t.chatLimit, { agent })}
          </span>
          <button type="button" onClick={() => setProfile(true)}>
            {t.chatLimitAccounts}
          </button>
        </div>
      )}
      {!limited && !slow && !brainless && !companion && !car && tab === 'chat' && <AgentShortcutOffer agent={agent} avatar={avatar} />}
      {slow && !brainless && (
        <div className="chat-brainless" role="status">
          <span>{fill(t.chatSlow, { agent })}</span>
        </div>
      )}
      {brainless && (
        <div className="chat-brainless" role="status">
          <span>{fill(t.chatBrainless, { agent })}</span>
          <button type="button" onClick={() => setProfile(true)}>
            {t.chatBrainlessConnect}
          </button>
        </div>
      )}
      <form className="chat-composer" onSubmit={submit} inert={tab !== 'chat' || faceVisible || car}>
        {(notice || dictating) && (
          <p className={`chat-voice-status${notice ? ' warning' : ''}`} aria-live="polite">
            {notice || t.voiceListening}
          </p>
        )}
        {offered.length > 0 && (
          <ul className="chat-slash" aria-label={t.slashHint}>
            {offered.map((skill, index) => (
              <li key={skill.name}>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(`/skill ${skill.name} `);
                    box.current?.focus();
                  }}
                >
                  <strong>/{skill.name}</strong>
                  <span>{offeredText[index] ?? skill.description}</span>
                </button>
              </li>
            ))}
          </ul>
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
          {replying && (
            <div className="chat-replying">
              <ReplyIcon />
              <Quote quote={replying} />
              <button type="button" onClick={() => setReplying(null)} aria-label={t.chatReplyCancel} title={t.chatReplyCancel}>
                ×
              </button>
            </div>
          )}
          {voice === 'listening' && heard && <p className="chat-heard">{heard}</p>}
          <textarea ref={box} rows={1} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} placeholder={held ? t.askFirst : nativeCall && appCall !== 'off' ? fill(appMuted ? t.appCallMuted : appCall === 'speaking' ? t.appCallSpeaking : appCall === 'thinking' || appCall === 'working' ? t.appCallThinking : t.appCallListening, { agent }) : voice === 'listening' ? (muted ? t.callMuted : t.voiceListening) : voice === 'speaking' ? t.callSpeaking : voice === 'waiting' ? fill(t.voiceThinking, { agent }) : fill(t.chatPlaceholder, { agent })} aria-label={fill(t.chatPlaceholder, { agent })} maxLength={32000} />
          <div className="chat-actions">
            <input ref={picker} type="file" multiple hidden onChange={(e) => addFiles(e.target.files)} />
            <button type="button" className="chat-icon" onClick={() => picker.current?.click()} aria-label={t.chatAttach} title={t.chatAttach}>
              <Clip />
            </button>
            {(session || canTalk) && (
              <button
                type="button"
                className={`chat-icon${tuneOpen ? ' active' : ''}`}
                onClick={() => setTuneOpen((open) => !open)}
                aria-label={t.chatTune}
                title={t.chatTune}
                aria-expanded={tuneOpen}
              >
                <Icon name="sliders" size={22} />
              </button>
            )}
            {/* The model, how hard it thinks, how full the conversation is and the voice's language:
                there when wanted, out of the way otherwise. */}
            {tuneOpen && (
            <div className="chat-tune">
            {session && models.length > 0 && (
              <select
                className="chat-pick"
                value={target ? `faro:${target}` : session.model}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value.startsWith('faro:')) return setTarget(value.slice(5) as ApiTarget);
                  setTarget('');
                  // The agent's one model: the chat, the animated screen, WhatsApp and the rest follow it.
                  const gw = gateway.current;
                  const agentNow = /^agent:([^:]+):/.exec(sessionKey.current)?.[1];
                  if (value !== session.model && gw && agentNow)
                    void setAgentModel((m, p, ms) => gw.request(m, p as Record<string, unknown>, ms), agentNow, value, models.map((m) => m.value))
                      .catch((error: unknown) => setNotice(errorText(error)))
                      .finally(loadSession);
                }}
                aria-label={t.chatModel}
                title={t.chatModel}
                disabled={!!run || asking}
              >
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
                {others.length > 0 && (
                  <optgroup label={t.otherAis}>
                    {others.map((id) => (
                      <option key={id} value={`faro:${id}`}>
                        {OTHER_NAMES[id]}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            )}
            {session && session.levels.length > 0 && !target && (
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
            {canTalk && (
              <button type="button" className="chat-lang" onClick={switchVoiceLang} aria-label={t.voiceLanguage} title={t.voiceLanguage} disabled={dictating || voice !== 'off'}>
                {voiceLang === 'es-US' ? 'ES' : 'EN'}
              </button>
            )}
            </div>
            )}
            <span className="chat-actions-gap" />
{voice !== 'off' ? (
              <button
                type="button"
                className={`chat-icon mic-switch${voice === 'speaking' ? ' cut' : muted ? ' muted' : voice === 'listening' ? ' open' : ''}`}
                onClick={toggleMute}
                aria-label={voice === 'speaking' ? t.callInterrupt : muted ? t.callUnmute : t.callMute}
                title={voice === 'speaking' ? t.callInterrupt : muted ? t.callUnmute : t.callMute}
                aria-pressed={!muted && voice === 'listening'}
              >
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" />
                  {(muted || voice !== 'listening') && <path d="M4 4l16 16" />}
                </svg>
              </button>
            ) : nativeCall && appCall !== 'off' ? (
              // In the app's call this is the call's own microphone switch, the same as the
              // bubble's: never a second microphone (dictation) on top of the call.
              <button
                type="button"
                className={`chat-icon mic-switch${appMuted ? ' muted' : ' open'}`}
                onClick={toggleAppMute}
                aria-label={appMuted ? t.unmuteMic : t.muteMic}
                title={appMuted ? t.unmuteMic : t.muteMic}
                aria-pressed={!appMuted}
              >
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" />
                  {appMuted && <path d="M4 4l16 16" />}
                </svg>
              </button>
            ) : (
              <button type="button" className={`chat-icon${dictating ? ' active' : ''}`} onClick={toggleDictation} aria-label={dictating ? t.dictateStop : t.dictateStart} title={dictating ? t.dictateStop : t.dictateStart} aria-pressed={dictating}>
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3" />
                </svg>
              </button>
            )}
            {!nativeCall && (
              <button type="button" className={`chat-icon${voice !== 'off' ? ' active' : ''}`} onClick={voice === 'off' ? startCall : endVoice} aria-label={voice === 'off' ? fill(t.voiceStart, { agent }) : t.voiceStop} title={voice === 'off' ? fill(t.voiceStart, { agent }) : t.voiceStop} aria-pressed={voice !== 'off'}>
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 10v3M6 6v11M10 3v18M14 8v7M18 5v13M22 10v3" />
                </svg>
              </button>
            )}
            {(run || voice === 'speaking') && (
              <button type="button" className="chat-icon stop" onClick={run ? stopRun : interrupt} aria-label={run ? t.chatStop : t.callInterrupt}>
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                  <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
                </svg>
              </button>
            )}
            {/* While the agent works a message can still be sent: the engine keeps it in line and takes it next. */}
            {(!(run || voice === 'speaking') || draft.trim() || files.length > 0) && (
              <button type="submit" className="chat-icon send" disabled={(!draft.trim() && files.length === 0) || status !== 'online' || uploading || asking} aria-label={run ? t.chatQueue : t.askSend} title={run ? t.chatQueue : t.askSend}>
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5M5 12l7-7 7 7" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </form>
      <nav className="chat-nav" aria-label={state.systemName} hidden={companion && companionChat} inert={faceVisible || car}>
        <button type="button" className={tab === 'chat' ? 'on' : ''} onClick={() => goTab('chat')} aria-current={tab === 'chat'}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 5h16v11H9l-5 4z" />
          </svg>
          <span>{t.navChat}</span>
        </button>
        <button type="button" className={tab === 'desktop' ? 'on' : ''} onClick={() => goTab('desktop')} aria-current={tab === 'desktop'}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 5h18v11H3zM9 20h6M12 16v4" />
          </svg>
          <span>{t.navDesktop}</span>
        </button>
        <button type="button" className={tab === 'plans' ? 'on' : ''} onClick={() => goTab('plans')} aria-current={tab === 'plans'}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="M8.500 12.500l2.500 2.500 4.500-5" />
          </svg>
          <span>{t.navPlans}</span>
        </button>
        <button type="button" className={tab === 'library' ? 'on' : ''} onClick={() => goTab('library')} aria-current={tab === 'library'}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 4h7v7H4zM13 13h7v7h-7zM4 13h7v7H4zM16.500 4l3.500 3.500-3.500 3.500-3.500-3.500z" />
          </svg>
          <span>{t.navLibrary}</span>
        </button>
        <button type="button" className={tab === 'agent' ? 'on' : ''} onClick={() => goTab('agent')} aria-current={tab === 'agent'}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" />
          </svg>
          <span>{t.navAgent}</span>
        </button>
      </nav>
      {tab === 'desktop' &&
        (browseMode === 'web' ? (
          <LiveBrowser agent={agent} onDesktop={() => chooseBrowseMode('desktop')} />
        ) : (
          <Desktop agent={agent} onWeb={() => chooseBrowseMode('web')} />
        ))}
      {tab === 'plans' && <Plans agent={agent} onAsk={askFromPane} initialTab={plansTab} />}
      {docsOpen && <Documents agent={agent} onClose={() => setDocsOpen(false)} onAsk={(text) => { setDocsOpen(false); askFromPane(text); }} />}
      {tab === 'library' && <Library agent={agent} onDocuments={() => setDocsOpen(true)} />}
      {tab === 'agent' && <AgentSheet key={sheetStart} start={sheetStart} agent={agent} avatar={avatar} online={status === 'online'} onAsk={askFromPane} onProfile={() => setProfile(true)} />}
      {viewing && <Viewer file={viewing} onClose={() => setViewing(null)} />}
      {drawer && <Conversations request={fileSource.request} activeKey={sessionKey.current} onPick={openConversation} onGone={() => openConversation('')} onRenamed={loadSession} onClose={() => setDrawer(false)} />}
      {companion && (
        <Companion
          agent={agent}
          call={(nativeCall
            ? (['listening', 'thinking', 'speaking'].includes(appCall) ? appCall : appCall === 'off' ? 'off' : 'thinking')
            : voice === 'off' ? 'off' : voice === 'waiting' ? 'thinking' : voice) as CarCall}
          muted={nativeCall ? appMuted : muted}
          working={!!chat.run}
          answer={withoutVoiceTags(chat.run?.text || lastSpokenAnswer(chat.messages))}
          result={companionResult}
          resultClosed={turnClosed}
          onResultClose={() => setTurnClosed(true)}
          onResultOpen={() => setTurnClosed(false)}
          onCall={() => (nativeCall ? toggleAppCall() : voice === 'off' ? startCall() : endVoice())}
          onMute={() => (nativeCall ? toggleAppMute() : toggleMute())}
          onSay={(text) => send(text)}
          onExit={() => {
            chosenAt.current = Date.now();
            setCompanion(false);
          }}
          onChat={() => {
            chosenAt.current = Date.now();
            setTab('chat');
            setCompanionChat(true);
          }}
          behind={companionChat}
          onChildHere={(child) => {
            // A child in front: the written conversation is not for them; the face comes back.
            if (child) setCompanionChat(false);
          }}
          onModes={() => setModesOpen(true)}
          request={engineRequest}
          modeIcon={mode?.icon}
          modeKey={mode ? modeSession(mode.id) : undefined}
          avatar={avatar}
          onProfile={() => setProfile(true)}
          onTasks={() => { setPlansTab(undefined); setPaneOver('tasks'); }}
          onLibrary={() => setPaneOver('library')}
          incoming={careCall}
          onIncomingDone={() => setCareCall(null)}
        />
      )}
      {/* The agent's identity and the rest of its sheet, over the animated screen. */}
      {sheetOver && companion && (
        <div ref={sheetBox} className="companion-over" role="dialog" aria-modal="true" aria-label={agent}>
          <button type="button" className="icon-button companion-over-close" onClick={() => setSheetOver(false)} aria-label={t.close} title={t.close}>
            ✕
          </button>
          <AgentSheet
            key={`over-${sheetStart}`}
            start={sheetStart}
            agent={agent}
            avatar={avatar}
            online={status === 'online'}
            onAsk={(prompt) => {
              setSheetOver(false);
              send(prompt);
            }}
            onProfile={() => {
              setSheetOver(false);
              setProfile(true);
            }}
          />
        </div>
      )}
      {paneOver && companion && (
        <div ref={paneBox} className="companion-over" role="dialog" aria-modal="true" aria-label={paneOver === 'tasks' ? t.navPlans : t.navLibrary}>
          <button type="button" className="icon-button companion-over-close" onClick={() => setPaneOver('')} aria-label={t.close} title={t.close}>
            ✕
          </button>
          {paneOver === 'tasks' ? (
            <Plans
              agent={agent}
              initialTab={plansTab}
              onAsk={(prompt) => {
                setPaneOver('');
                send(prompt);
              }}
            />
          ) : (
            <Library agent={agent} onDocuments={() => setDocsOpen(true)} />
          )}
        </div>
      )}
      {resultMessage && companion && !companionChat && <ModeResult message={resultMessage} agent={agent} onClose={() => setResultId(null)} />}
      {(car || (companion && !companionChat)) && (asks.length > 0 || approvals.length > 0) && (
        // The animated and car views cover the chat, where these cards live: they come over
        // everything there, or the agent waits for an answer nobody can see.
        <div className="requests-over" role="alertdialog" aria-modal="true" aria-label={fill(t.requestsOverTitle, { agent })}>
          <div className="requests-over-card">
            <h2>{fill(t.requestsOverTitle, { agent })}</h2>
            <Requests asks={asks} approvals={approvals} request={fileSource.request} onDone={loadRequests} />
          </div>
        </div>
      )}
      {car && (() => {
        const lastAnswer = [...chat.messages].reverse().find((m) => m.role === 'assistant');
        const lastAsk = [...chat.messages].reverse().find((m) => m.role === 'user');
        const carCall = nativeCall
          ? ((['listening', 'thinking', 'speaking'].includes(appCall) ? appCall : appCall === 'off' ? 'off' : 'thinking') as 'off' | 'listening' | 'thinking' | 'speaking')
          : voice === 'off' ? 'off' : voice === 'waiting' ? 'thinking' : voice;
        return (
          <CarMode
            agent={agent}
            avatar={avatar}
            call={carCall}
            muted={nativeCall ? appMuted : muted}
            heard={heard || (lastAsk?.text ?? '').slice(0, 160)}
            answer={withoutVoiceTags(chat.run?.text || lastAnswer?.text || '').replace(/^MEDIA:.*$/gm, '').replace(/\*\*|__|`+|^#+\s*|^>\s*/gm, '').trim().slice(0, 600)}
            working={!!chat.run}
            onCall={() => (nativeCall ? toggleAppCall() : voice === 'off' ? startCall() : endVoice())}
            onMute={() => (nativeCall ? toggleAppMute() : toggleMute())}
            onSay={(text) => send(text)}
            onExit={() => setCar(false)}
            modeLabel={mode ? `${mode.icon} ${mode.name[lang]}` : `🤖 ${t.modesAssistant}`}
            onModes={() => setModesOpen(true)}
          />
        );
      })()}
      {modesOpen && <ModePicker current={modeId} onPick={pickMode} onClose={() => setModesOpen(false)} glass={companion || car} />}
    </div>
    </ViewerContext.Provider>
    </OpenBrowserContext.Provider>
    </FileSourceContext.Provider>
  );
}
/**
 * The agent's last answer for the animated screen to show: not the reply to a command typed in the
 * chat (/model, /new…), which is a technical listing, not something it said.
 */
function lastSpokenAnswer(messages: ReadonlyArray<{ role: string; text?: string }>): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'assistant') continue;
    const asked = messages.slice(0, i).reverse().find((x) => x.role === 'user');
    if (asked && /^\s*\//.test(asked.text ?? '')) return '';
    return m.text ?? '';
  }
  return '';
}
