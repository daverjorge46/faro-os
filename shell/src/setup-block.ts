/**
 * A block Faro owns inside one of the agent's files, replaced as a whole when the owner answers
 * again. Each kind of block has its own name; an empty block takes it away.
 */
export function withBlock(content: string, block: string, name = 'setup'): string {
  const start = `<!-- faro:${name} -->`;
  const end = `<!-- /faro:${name} -->`;
  const fresh = block.trim() ? `${start}\n${block.trim()}\n${end}` : '';
  const from = content.indexOf(start);
  const to = content.indexOf(end);
  if (from >= 0 && to > from) return `${content.slice(0, from)}${fresh}${content.slice(to + end.length)}`.replace(/\n{3,}/g, '\n\n');
  if (!fresh) return content;
  return `${content.trimEnd()}${content.trim() ? '\n\n' : ''}${fresh}\n`;
}

/** What a block holds now ('' when the file has none). */
export function blockText(content: string, name = 'setup'): string {
  const start = `<!-- faro:${name} -->`;
  const end = `<!-- /faro:${name} -->`;
  const from = content.indexOf(start);
  const to = content.indexOf(end);
  return from >= 0 && to > from ? content.slice(from + start.length, to).trim() : '';
}

/**
 * The answers given the last time the guide ran, read back from the agent's files, so running it
 * again starts from them (to correct them) and not from blank. `tones` holds each language's tone
 * texts, since the guide may have run in the other language.
 */
export function previousAnswers<T extends string>(
  files: { soul: string; user: string },
  tones: Array<Record<T, string>>,
): { tone: T | null; callMe: string; about: string } {
  const soul = blockText(files.soul);
  let tone: T | null = null;
  for (const table of tones) {
    for (const [key, text] of Object.entries(table) as Array<[T, string]>) if (soul.includes(text)) tone = key;
  }
  const user = blockText(files.user);
  const line = (label: string) => new RegExp(`^- ${label}: (.+)$`, 'm').exec(user)?.[1]?.trim() ?? '';
  return { tone, callMe: line('Call them'), about: line('In their words') };
}
