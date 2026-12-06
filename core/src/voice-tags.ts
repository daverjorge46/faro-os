/**
 * The engine's voice directives (`[[tts:text]]…[[/tts:text]]`, `[[tts]]`) taken out of an
 * answer: Faro speaks answers itself, so they are neither shown nor read aloud. When the answer
 * also says it outside the voice block, the block repeats it and goes whole; when the block is
 * all there is, its words stay and only the tags go. Shared by the server and the shell.
 */
export function withoutVoiceTags(text: string): string {
  if (!text.includes('[[')) return text;
  const markers = /\[\[\/?tts[^\]]*\]\]/g;
  const outside = text.replace(/\[\[tts:text\]\][\s\S]*?(\[\[\/tts:text\]\]|$)/g, '').replace(markers, '').trim();
  return outside || text.replace(markers, '').trim();
}

/** The agent chose not to answer (a phrase not said to it): nothing is shown or said. */
export function isSilentReply(text: string): boolean {
  return /^\s*NO_REPLY\s*$/.test(text);
}
