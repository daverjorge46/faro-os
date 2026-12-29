import type { ReactNode } from 'react';

/**
 * A small Markdown renderer for chat answers: paragraphs, headings, lists,
 * quotes, fenced code, and inline code, emphasis and links. It builds React
 * elements and never injects HTML, so nothing an answer contains can run.
 */

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\((?:https?:\/\/[^\s)]+|#[\w=-]+)\))|(https?:\/\/[^\s<>)\]]+)|(\*[^*\s][^*\n]*\*)/g;

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(INLINE)) {
    const at = match.index;
    if (at > last) out.push(text.slice(last, at));
    const token = match[0];
    const k = `${key}-${n++}`;
    if (match[1]) out.push(<code key={k}>{token.slice(1, -1)}</code>);
    else if (match[2]) out.push(<strong key={k}>{token.slice(2, -2)}</strong>);
    else if (match[3]) {
      const split = token.lastIndexOf('](');
      const href = token.slice(split + 2, -1);
      out.push(
        href.startsWith('#') ? (
          <a key={k} href={href}>
            {token.slice(1, split)}
          </a>
        ) : (
          <a key={k} href={href} target="_blank" rel="noreferrer noopener">
            {token.slice(1, split)}
          </a>
        ),
      );
    } else if (match[4]) {
      out.push(
        <a key={k} href={token} target="_blank" rel="noreferrer noopener">
          {token}
        </a>,
      );
    } else out.push(<em key={k}>{token.slice(1, -1)}</em>);
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const isRule = (line: string) => /^\s{0,3}(?:-\s*){3,}$|^\s{0,3}(?:\*\s*){3,}$|^\s{0,3}(?:_\s*){3,}$/.test(line);

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  const key = () => `b${blocks.length}`;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s*```(\S*)/.exec(line);
    if (fence) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) code.push(lines[i++]!);
      i++;
      blocks.push(
        <pre key={key()} className="md-code">
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    // A line of three or more - * or _ alone (outside code): a separator, not text.
    if (isRule(line)) {
      blocks.push(<hr key={key()} className="md-hr" />);
      i++;
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      const k = key();
      blocks.push(
        <p key={k} className={`md-h md-h${heading[1]!.length}`}>
          {inline(heading[2]!, k)}
        </p>,
      );
      i++;
      continue;
    }
    const isBullet = (s: string) => /^\s*[-*+]\s+/.test(s);
    const isNumber = (s: string) => /^\s*\d+[.)]\s+/.test(s);
    if (isBullet(line) || isNumber(line)) {
      const ordered = isNumber(line);
      const test = ordered ? isNumber : isBullet;
      const items: string[] = [];
      while (i < lines.length && (test(lines[i]!) || (/^\s{2,}\S/.test(lines[i]!) && items.length > 0))) {
        if (test(lines[i]!)) items.push(lines[i]!.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''));
        else items[items.length - 1] += ` ${lines[i]!.trim()}`;
        i++;
      }
      const k = key();
      const children = items.map((item, n) => <li key={n}>{inline(item, `${k}-${n}`)}</li>);
      blocks.push(ordered ? <ol key={k}>{children}</ol> : <ul key={k}>{children}</ul>);
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) quote.push(lines[i++]!.replace(/^\s*>\s?/, ''));
      const k = key();
      blocks.push(<blockquote key={k}>{inline(quote.join(' '), k)}</blockquote>);
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !isRule(lines[i]!) && !/^\s*```/.test(lines[i]!) && !/^#{1,4}\s/.test(lines[i]!) && !isBullet(lines[i]!) && !isNumber(lines[i]!) && !/^\s*>\s?/.test(lines[i]!)) {
      paragraph.push(lines[i++]!);
    }
    const k = key();
    blocks.push(
      <p key={k}>
        {paragraph.flatMap((part, n) => (n === 0 ? inline(part, `${k}-${n}`) : [<br key={`br${n}`} />, ...inline(part, `${k}-${n}`)]))}
      </p>,
    );
  }
  return <div className="md">{blocks}</div>;
}
