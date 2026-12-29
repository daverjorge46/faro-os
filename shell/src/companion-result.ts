import { mediaKind, nameOf, splitMedia } from './chat-files.ts';
import type { ChatMessage, Media } from './chat-state.ts';

/**
 * What the agent's last turn produced to look at (pictures, sound, film, documents), gathered for
 * the Companion. A turn is everything the agent said after the owner's last message: the engine
 * often delivers a picture in one message and its words in the next, so looking only at the last
 * message missed the picture (the Companion then showed the words and nothing else).
 */
export interface TurnResult {
  /** Stable while the same files are shown: the same result read again from the history is not news. */
  key: string;
  /** The last thing the agent wrote in that turn (without the file lines). */
  text: string;
  /** Paths in the agent's workspace named in the turn (MEDIA: lines, ticked paths). */
  files: string[];
  /** Files the engine itself attached to the turn's answers. */
  media: Media[];
  /** How many of them are pictures. */
  pictures: number;
}

/** No more of a turn is gathered than this many answers (a long call stays a few answers). */
const MAX_ANSWERS = 8;

export function turnResult(messages: ReadonlyArray<ChatMessage>): TurnResult | null {
  let start = messages.length;
  while (start > 0 && messages[start - 1]!.role !== 'user') start--;
  const asked = start > 0 ? messages[start - 1] : undefined;
  // A slash command's answer is the engine's, not something made to be seen here.
  if (asked && /^\s*\//.test(asked.text ?? '')) return null;
  const answers = messages.slice(start).filter((m) => m.role === 'assistant').slice(-MAX_ANSWERS);
  if (answers.length === 0) return null;
  const files: string[] = [];
  const media: Media[] = [];
  let text = '';
  for (const answer of answers) {
    const produced = splitMedia(answer.text ?? '');
    if (produced.text) text = produced.text;
    for (const m of answer.media ?? []) if (!media.some((x) => x.url === m.url)) media.push(m);
    for (const path of produced.files) if (!files.includes(path)) files.push(path);
  }
  // A path naming a file the engine already delivered is the same file: shown once (as the chat does).
  const rest = files.filter((path) => !media.some((m) => m.name === nameOf(path)));
  if (rest.length === 0 && media.length === 0) return null;
  const pictures = media.filter((m) => m.mime.startsWith('image/') || (!m.mime && mediaKind(m.name) === 'image')).length + rest.filter((path) => mediaKind(path) === 'image').length;
  const key = [...media.map((m) => `m:${m.url}`), ...rest.map((path) => `f:${path}`)].join('\n');
  return { key, text, files: rest, media, pictures };
}
