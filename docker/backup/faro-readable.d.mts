// Types for faro-readable.mjs (used by core's tests).
export function safeName(text: unknown, fallback?: string): string;
export function conversationMarkdown(lines: string[], agent: string, words?: unknown): { name: string; markdown: string } | null;
export function listMarkdown(title: string, items: unknown, words?: unknown): string;
export function writeReadable(stateDir: string, outDir: string, lang?: string, agent?: string): void;
