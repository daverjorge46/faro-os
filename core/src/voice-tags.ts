/**
 * The engine's voice directives (`[[tts:text]]…[[/tts:text]]`, `[[tts]]`) taken out of an
 * answer: Faro speaks answers itself, so they are neither shown nor read aloud. A block meant
 * only for the voice repeats the answer, so it goes whole; one still being written (no end
 * yet) goes too. Shared by the server and the shell.
 */
export function withoutVoiceTags(text: string): string {
  if (!text.includes('[[')) return text;
  return text
    .replace(/\[\[tts:text\]\][\s\S]*?(\[\[\/tts:text\]\]|$)/g, '')
    .replace(/\[\[\/?tts[^\]]*\]\]/g, '')
    .trim();
}
