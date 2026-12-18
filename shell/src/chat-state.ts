import { MODE_MARK } from './modes.ts';
import { isSilentReply, withoutVoiceTags } from './voice-tags.ts';
/**
 * What the chat shows, worked out from the engine's history and live events.
 * Pure functions, so the rules can be tested without a browser or an engine.
 */

export interface ToolStep {
  id: string;
  title: string;
  detail: string;
  status: 'running' | 'done' | 'failed';
}

/** Something the agent delivered with an answer: the engine keeps it and gives a lasting link to it. */
export interface Media {
  url: string;
  name: string;
  mime: string;
}

export interface ChatMessage {
  id: string;
  /** Set when another AI answered (or was asked) through Faro instead of the agent: its name. */
  via?: string;
  /** Pictures, sound, film and documents that came with the message. */
  media?: Media[];
  role: 'user' | 'assistant';
  text: string;
  at: number;
  tools: ToolStep[];
  /** Sent from here and not yet confirmed by the engine. */
  pending?: boolean;
  /** Why the turn did not finish, if it did not. */
  failed?: string;
}

export interface Run {
  runId: string;
  text: string;
  tools: ToolStep[];
}

export interface ChatState {
  messages: ChatMessage[];
  /** The answer being written right now, if any. */
  run: Run | null;
  /** The last run that ended, so its ending is not shown twice. */
  settled: string | null;
  /** Something changed in the conversation from elsewhere; the history should be read again. */
  stale: boolean;
}

export const emptyChat: ChatState = { messages: [], run: null, settled: null, stale: false };

type Raw = Record<string, unknown>;

function textOf(content: unknown): string {
  if (typeof content === 'string') return withoutVoiceTags(content);
  if (!Array.isArray(content)) return '';
  return withoutVoiceTags(
    content
      .map((part) => (part && typeof part === 'object' && (part as Raw).type === 'text' && typeof (part as Raw).text === 'string' ? ((part as Raw).text as string) : ''))
      .join(''),
  );
}

/** What an answer carries besides words. Only the engine's own links are taken: a path on this site. */
export function mediaOf(content: unknown): Media[] {
  if (!Array.isArray(content)) return [];
  const found: Media[] = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const raw = part as Raw;
    const item = (raw.type === 'attachment' && raw.attachment && typeof raw.attachment === 'object' ? raw.attachment : raw.type === 'image' || raw.type === 'audio' || raw.type === 'video' ? raw : null) as Raw | null;
    if (!item || typeof item.url !== 'string' || !/^\/(?!\/)/.test(item.url)) continue;
    const name = [item.label, item.alt, item.filename, item.name].find((value): value is string => typeof value === 'string' && !!value) ?? 'file';
    found.push({ url: item.url, name, mime: typeof item.mimeType === 'string' ? item.mimeType : '' });
  }
  return found;
}

/** Channels stamp what the person wrote with a time; that is the engine's bookkeeping, not their words. */
/** Faro's own words around what was said in a call (see core/src/phone-voice.ts). */
const CALL_TRANSCRIPT = '📞 Voice call (transcript';
const CALL_ASK_NOTE = /\(Request from the owner in a live voice call\.[\s\S]*?(?:never passwords or codes\.\)|as your notes explain\.\)|\)(?=\s*\n))/;

function withoutEnvelope(text: string): string {
  return text.replace(/^\[[A-Za-z]{3} \d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})? [A-Z]{2,5}\]\s*/, '');
}

export function fromHistory(raw: unknown): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const messages: ChatMessage[] = [];
  // Someone else wrote in (a family member on the WhatsApp the agent shares with the owner): not
  // the owner's words, and the agent's answers to it went to that person, not here.
  let someoneElse = false;
  raw.forEach((entry, index) => {
    const item = entry as Raw;
    if (item.role !== 'user' && item.role !== 'assistant') return;
    if (item.role === 'user') someoneElse = ((item.__openclaw ?? {}) as Raw).senderIsOwner === false;
    if (someoneElse) return;
    const body = textOf(item.content).trim();
    const text = item.role === 'user' ? withoutEnvelope(body).replace(CALL_ASK_NOTE, '').replace(/^📞\s*\n+/, '📞 ') : body;
    // A call's transcript, kept so the agent remembers it: what was said is already in the call.
    if (item.role === 'user' && text.startsWith(CALL_TRANSCRIPT)) return;
    // The agent reaching out in writing (Care, "in writing"): Faro's note, not the owner's words.
    if (item.role === 'user' && text.startsWith('[care]')) return;
    // A mode's opening instructions: Faro's, not the owner's words.
    if (item.role === 'user' && text.startsWith(MODE_MARK)) return;
    // The engine's summary of the older part of the conversation (kept in the history so the
    // agent remembers it): not something the owner wrote.
    if (item.role === 'user' && text.startsWith('This session is being continued from a previous conversation')) return;
    if (item.role === 'assistant' && isSilentReply(text)) return;
    const media = mediaOf(item.content);
    if (!text && media.length === 0) return;
    messages.push({ id: `h${index}`, role: item.role, text, at: typeof item.timestamp === 'number' ? item.timestamp : 0, tools: [], ...(media.length ? { media } : {}) });
  });
  return messages;
}

export function withSent(state: ChatState, id: string, text: string, at: number): ChatState {
  return { ...state, messages: [...state.messages, { id, role: 'user', text, at, tools: [], pending: true }] };
}

export function withSendFailure(state: ChatState, id: string, reason: string): ChatState {
  return { ...state, messages: state.messages.map((m) => (m.id === id ? { ...m, pending: false, failed: reason } : m)) };
}

function settle(state: ChatState, runId: string, text: string, at: number, failed?: string, media: Media[] = []): ChatState {
  if (state.settled === runId) return state;
  const run = state.run?.runId === runId ? state.run : null;
  const said = text.trim() || withoutVoiceTags(run?.text ?? '').trim();
  // The agent chose not to answer (something it heard was not said to it).
  const body = isSilentReply(said) ? '' : said;
  const messages = state.messages.map((m) => (m.pending ? { ...m, pending: false } : m));
  if (body || failed || run?.tools.length || media.length) {
    messages.push({ id: `r${runId}`, role: 'assistant', text: body, at, tools: run?.tools ?? [], ...(failed ? { failed } : {}), ...(media.length ? { media } : {}) });
  }
  return { ...state, messages, run: state.run?.runId === runId ? null : state.run, settled: runId };
}

/**
 * The engine names one conversation two ways: in full (`agent:norton:main`) and
 * by its short name (`main`), and it does not always answer with the one it was
 * asked with. Both are the same conversation.
 */
export function sameSession(a: unknown, b: string): boolean {
  if (typeof a !== 'string' || !a || !b) return false;
  return a === b || a.endsWith(`:${b}`) || b.endsWith(`:${a}`);
}

/** One live event from the engine, for the conversation `sessionKey`. Others are ignored. */
export function reduce(state: ChatState, event: { event: string; payload: Raw }, sessionKey: string, now: number): ChatState {
  const p = event.payload;
  if (!sameSession(p.sessionKey, sessionKey)) return state;
  const runId = typeof p.runId === 'string' ? p.runId : '';
  const data = (p.data ?? {}) as Raw;

  if (event.event === 'agent' && runId && runId !== state.settled) {
    const run: Run = state.run?.runId === runId ? state.run : { runId, text: '', tools: [] };
    if (p.stream === 'assistant') {
      const text = typeof data.text === 'string' && data.text ? data.text : run.text + (typeof data.delta === 'string' ? data.delta : '');
      return { ...state, run: { ...run, text } };
    }
    if (p.stream === 'item' && data.kind === 'tool' && typeof data.itemId === 'string') {
      const status: ToolStep['status'] = data.status === 'running' ? 'running' : data.status === 'completed' ? 'done' : data.phase === 'end' ? 'failed' : 'running';
      const step: ToolStep = {
        id: data.itemId,
        title: typeof data.title === 'string' && data.title ? data.title : String(data.name ?? 'tool'),
        detail: typeof data.meta === 'string' ? data.meta : '',
        status,
      };
      const tools = run.tools.some((t) => t.id === step.id) ? run.tools.map((t) => (t.id === step.id ? step : t)) : [...run.tools, step];
      return { ...state, run: { ...run, tools } };
    }
    if (p.stream === 'lifecycle') {
      if (data.phase === 'start') return { ...state, run };
      if (data.phase === 'error') return settle({ ...state, run }, runId, '', now, typeof data.error === 'string' ? data.error : 'error');
    }
    return state.run ? state : { ...state, run };
  }

  if (event.event === 'chat' && runId) {
    if (p.state === 'final') {
      const content = (p.message as Raw | undefined)?.content;
      return settle(state, runId, textOf(content), now, undefined, mediaOf(content));
    }
    if (p.state === 'error' || p.state === 'aborted') {
      const reason = typeof p.errorMessage === 'string' && p.errorMessage ? p.errorMessage : String(p.state);
      return settle(state, runId, '', now, reason);
    }
    return state;
  }

  // A message that did not come from this screen (another device, WhatsApp, an automation).
  if (event.event === 'session.message' && !state.run && !state.messages.some((m) => m.pending)) return { ...state, stale: true };
  return state;
}
