/**
 * Turning the agent's written answer into something worth saying aloud.
 * Pure functions with no browser APIs, so they can be tested directly.
 */

/** Markdown reads badly aloud; keep the words, drop the notation. */
export function speakable(markdown: string, codeNotice: string): string {
  return (
    markdown
      // A fenced block is something to look at, not listen to.
      .replace(/```[\s\S]*?(```|$)/g, ` ${codeNotice} `)
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
      // Emphasis only where the marks hug a word, so snake_case and "2 * 3" survive.
      .replace(/(?<!\w)(\*\*|__|\*|_|~~)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, '$2')
      .replace(/^\s*\|?[-:| ]{3,}\|?\s*$/gm, '')
      .replace(/\|/g, ', ')
      .replace(/[ \t]+/g, ' ')
      .trim()
  );
}

const SENTENCE_END = /([.!?…]+["')\]]*|\n+)(\s+|$)/g;
/** Very short fragments sound choppy and waste a synthesis call, so they wait for company. */
const MIN_CHARS = 24;

/**
 * Cuts a stream of text into sentences as it arrives, so speech can start
 * while the model is still writing.
 */
export class SentenceStream {
  private buffer = '';

  /** Add newly streamed text; returns the sentences that are now complete. */
  push(delta: string): string[] {
    this.buffer += delta;
    // An unterminated code fence would be cut mid-block; wait until it closes.
    if ((this.buffer.match(/```/g)?.length ?? 0) % 2 === 1) return [];
    const out: string[] = [];
    let start = 0;
    let match: RegExpExecArray | null;
    SENTENCE_END.lastIndex = 0;
    while ((match = SENTENCE_END.exec(this.buffer))) {
      const end = match.index + match[1]!.length;
      // "3." in a list or "v2.1" is not the end of a sentence: a boundary at the very
      // end of the buffer may still grow, so only cut where whitespace already follows.
      if (match[2] === '') break;
      if (end - start < MIN_CHARS) continue;
      out.push(this.buffer.slice(start, end));
      start = match.index + match[0].length;
    }
    this.buffer = this.buffer.slice(start);
    return out.map((s) => s.trim()).filter(Boolean);
  }

  /** The answer is complete: whatever is left is the last sentence. */
  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = '';
    return rest ? [rest] : [];
  }
}

export interface Voice {
  id: string;
  /** BCP 47 tag used for both speech recognition and synthesis. */
  locale: string;
  label: string;
}

/** Microsoft neural voices, available without a key through the engine's Microsoft speech provider. */
export const VOICES: Voice[] = [
  { id: 'es-ES-ElviraNeural', locale: 'es-ES', label: 'Español (España) · Elvira' },
  { id: 'es-ES-AlvaroNeural', locale: 'es-ES', label: 'Español (España) · Álvaro' },
  { id: 'es-MX-DaliaNeural', locale: 'es-MX', label: 'Español (México) · Dalia' },
  { id: 'es-MX-JorgeNeural', locale: 'es-MX', label: 'Español (México) · Jorge' },
  { id: 'es-US-PalomaNeural', locale: 'es-US', label: 'Español (EE. UU.) · Paloma' },
  { id: 'en-US-AriaNeural', locale: 'en-US', label: 'English (US) · Aria' },
  { id: 'en-US-GuyNeural', locale: 'en-US', label: 'English (US) · Guy' },
  { id: 'en-GB-SoniaNeural', locale: 'en-GB', label: 'English (UK) · Sonia' },
];

export function defaultVoice(language: 'es' | 'en'): Voice {
  return VOICES.find((v) => v.locale.startsWith(language))!;
}
