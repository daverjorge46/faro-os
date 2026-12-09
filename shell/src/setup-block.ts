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
