/** A block Faro owns inside one of the agent's files, replaced as a whole when the owner answers again. */
export function withBlock(content: string, block: string): string {
  const start = '<!-- faro:setup -->';
  const end = '<!-- /faro:setup -->';
  const fresh = `${start}\n${block.trim()}\n${end}`;
  const from = content.indexOf(start);
  const to = content.indexOf(end);
  if (from >= 0 && to > from) return `${content.slice(0, from)}${fresh}${content.slice(to + end.length)}`;
  return `${content.trimEnd()}${content.trim() ? '\n\n' : ''}${fresh}\n`;
}
