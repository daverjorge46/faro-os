/**
 * Turning the agent's written answer into something worth saying aloud.
 * Pure functions with no browser APIs, so they can be tested directly.
 */

/** Plain spoken text: keep the words, drop tables, code, links and notation. */
export function speakable(markdown: string): string {
  return (
    markdown
      // Code and tables are things to look at, not listen to.
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/^\s*\|.*\|\s*$/gm, '')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
      // Emphasis only where the marks hug a word, so snake_case and "2 * 3" survive.
      .replace(/(?<!\w)(\*\*|__|\*|_|~~)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, '$2')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * A long answer is not read to the end: cut at the last sentence that fits and
 * say that the rest is on screen.
 */
export function clip(text: string, restNotice: string, max = 700): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '));
  const cut = end > max * 0.4 ? head.slice(0, end + 1) : head.slice(0, head.lastIndexOf(' ')) + '…';
  return `${cut} ${restNotice}`;
}

/**
 * Sent with a spoken message, and only then, so the agent answers the way a
 * person talks. It rides at the end of the message and is hidden in the
 * conversation; `stripVoiceNote` removes it when history is shown.
 */
export const VOICE_NOTE_MARK = '[Faro voice mode]';
export const VOICE_NOTE = `${VOICE_NOTE_MARK} The person is talking to you by voice and your answer will be read aloud. Answer in 1 to 3 short, natural spoken sentences in the language they used. No tables, lists, Markdown, emojis, ids or URLs. Say amounts and dates the way a person says them. If the full detail matters, give the key point and say the rest is on screen. If you need to ask something, ask one short question. If you request administrator access, say briefly what you prepared and that it is waiting for approval on screen.`;

export function withVoiceNote(message: string): string {
  return `${message}\n\n${VOICE_NOTE}`;
}

export function stripVoiceNote(message: string): string {
  const at = message.indexOf(VOICE_NOTE_MARK);
  return at === -1 ? message : message.slice(0, at).trimEnd();
}
