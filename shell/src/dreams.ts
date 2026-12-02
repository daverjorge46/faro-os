export interface Dream {
  when: string;
  body: string;
}

/** The diary the engine keeps in DREAMS.md: entries between its markers, each opened by a date in italics. */
export function dreamsOf(content: string): Dream[] {
  const start = content.indexOf('<!-- openclaw:dreaming:diary:start -->');
  const end = content.indexOf('<!-- openclaw:dreaming:diary:end -->');
  const diary = content.slice(start >= 0 ? start + 39 : 0, end > start ? end : undefined);
  return diary
    .split(/^-{3,}[ \t]*$/m)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const dated = /^\*([^*\n]+)\*\s*\n/.exec(part);
      return { when: dated ? dated[1]!.trim() : '', body: (dated ? part.slice(dated[0].length) : part).trim() };
    })
    .filter((dream) => dream.body)
    .reverse();
}
