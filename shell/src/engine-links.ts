import { t } from './i18n.ts';

/**
 * The engine adds links to its own interface ("Inspect: https://…/automations?job=…") to what
 * it delivers. Faro keeps the owner in Faro: a scheduled task's link becomes a link to Faro's
 * Tasks, and other links into the engine's interface are dropped.
 */
const INSPECT = /^[ \t]*Inspect:[ \t]*(https?:\/\/\S+)[ \t]*$/gim;

export function withoutEngineLinks(text: string): string {
  if (!text.includes('Inspect:')) return text;
  return text.replace(INSPECT, (line, url: string) => {
    let path = '';
    try {
      path = new URL(url).pathname;
    } catch {
      return line;
    }
    if (path.endsWith('/automations')) return `[${t.engineLinkTasks}](#plans=tasks)`;
    return /\/(chat|sessions|settings|agents|logs|channels|instances|nodes|skills|config)\b/.test(path) ? '' : line;
  });
}
