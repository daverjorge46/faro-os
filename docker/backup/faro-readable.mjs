#!/usr/bin/env node
/**
 * faro-readable: the readable side of the Google Drive copy. From the agent's state it writes a
 * folder the owner can open and search in Drive without Faro:
 *
 *   Conversaciones/   one Markdown file per conversation (date and its first words as the name)
 *   Planes/           goals, ideas, notes, expenses and the 100 days, as Markdown
 *   Archivos/         the agent's workspace as it is (its memory, AGENTS.md, what it made)
 *
 * Never the private documents (they stay only in the encrypted copy), never caches or
 * dependencies, and no single file over 100 MB (those too are only in the encrypted copy).
 *
 *   faro-readable.mjs <agent state dir> <out dir> [es|en]
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_FILE = 100 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git', '.cache', 'Cache', 'Code Cache', 'GPUCache', '__pycache__', '.venv']);
const WORDS = {
  es: { chats: 'Conversaciones', plans: 'Planes', files: 'Archivos', you: 'Tú', done: 'hecho', untitled: 'Sin título', lists: { goals: 'Objetivos', ideas: 'Ideas', notes: 'Notas', expenses: 'Gastos', 'hundred-days': '100 días', tasks: 'Tareas' } },
  en: { chats: 'Conversations', plans: 'Plans', files: 'Files', you: 'You', done: 'done', untitled: 'Untitled', lists: { goals: 'Goals', ideas: 'Ideas', notes: 'Notes', expenses: 'Expenses', 'hundred-days': '100 days', tasks: 'Tasks' } },
};

/** A name that every system and Drive accept. */
export function safeName(text, fallback = 'file') {
  const name = String(text ?? '')
    .replace(/[\u0000-\u001f<>:"/\\|?*\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '');
  return name || fallback;
}

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => part && (part.type === 'text' || part.type === 'output_text') && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
};

const timeOf = (value) => {
  const n = typeof value === 'number' ? value : Date.parse(String(value ?? ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** One conversation (the engine's JSON lines) as Markdown; null when there is nothing to read. */
export function conversationMarkdown(lines, agent, words = WORDS.es) {
  const turns = [];
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const message = entry?.message && typeof entry.message === 'object' ? entry.message : entry;
    const role = message?.role;
    if (role !== 'user' && role !== 'assistant') continue;
    const text = textOf(message.content).trim();
    if (!text) continue;
    turns.push({ role, text, at: timeOf(message.timestamp ?? entry.timestamp) });
  }
  if (!turns.length) return null;
  const first = turns.find((t) => t.role === 'user') ?? turns[0];
  const started = turns.find((t) => t.at)?.at ?? 0;
  const day = started ? new Date(started).toISOString().slice(0, 10) : '';
  const title = first.text.split('\n')[0].slice(0, 60);
  const body = turns.map((t) => `**${t.role === 'user' ? words.you : agent}**${t.at ? ` · ${new Date(t.at).toISOString().slice(0, 16).replace('T', ' ')}` : ''}\n\n${t.text}`).join('\n\n---\n\n');
  return { name: safeName(`${day} ${title}`, 'conversation'), markdown: `# ${title}\n\n${body}\n` };
}

/** A list from Plans (goals, notes…) as Markdown. */
export function listMarkdown(title, items, words = WORDS.es) {
  const out = [`# ${title}`, ''];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue;
    const heading = item.title || item.name || item.text || item.what || words.untitled;
    out.push(`## ${String(heading).split('\n')[0]}${item.done ? ` (${words.done})` : ''}`, '');
    for (const [key, value] of Object.entries(item)) {
      if (['id', 'title', 'name', 'done'].includes(key) || value === null || value === '' || typeof value === 'object') continue;
      if (key === 'body' || key === 'details' || key === 'text') out.push(String(value), '');
      else if (/At$/.test(key) && typeof value === 'number') out.push(`- ${key}: ${new Date(value).toISOString().slice(0, 10)}`);
      else out.push(`- ${key}: ${value}`);
    }
    out.push('');
  }
  return out.join('\n');
}

function copyTree(from, to) {
  let entries;
  try {
    entries = fs.readdirSync(from, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const src = path.join(from, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      copyTree(src, path.join(to, e.name));
    } else if (e.isFile()) {
      const size = fs.statSync(src).size;
      if (size > MAX_FILE) continue;
      fs.mkdirSync(to, { recursive: true });
      fs.copyFileSync(src, path.join(to, e.name));
    }
  }
}

export function writeReadable(stateDir, outDir, lang = 'es', agent = 'Faro') {
  const words = WORDS[lang] ?? WORDS.es;
  fs.mkdirSync(outDir, { recursive: true });
  const workspace = path.join(stateDir, 'workspace');
  // Conversations: every session file of every agent.
  const agentsDir = path.join(stateDir, 'agents');
  const used = new Set();
  for (const id of fs.existsSync(agentsDir) ? fs.readdirSync(agentsDir) : []) {
    const sessions = path.join(agentsDir, id, 'sessions');
    if (!fs.existsSync(sessions)) continue;
    for (const file of fs.readdirSync(sessions).filter((f) => f.endsWith('.jsonl'))) {
      const lines = fs.readFileSync(path.join(sessions, file), 'utf8').split('\n').filter(Boolean);
      const chat = conversationMarkdown(lines, agent, words);
      if (!chat) continue;
      let name = chat.name;
      for (let i = 2; used.has(name); i++) name = `${chat.name} (${i})`;
      used.add(name);
      fs.mkdirSync(path.join(outDir, words.chats), { recursive: true });
      fs.writeFileSync(path.join(outDir, words.chats, `${name}.md`), chat.markdown);
    }
  }
  // Plans: Faro's lists in the workspace.
  const plans = path.join(workspace, 'faro');
  for (const [file, title] of Object.entries(words.lists)) {
    const src = path.join(plans, `${file}.json`);
    if (!fs.existsSync(src)) continue;
    try {
      const items = JSON.parse(fs.readFileSync(src, 'utf8'));
      if (!Array.isArray(items) || !items.length) continue;
      fs.mkdirSync(path.join(outDir, words.plans), { recursive: true });
      fs.writeFileSync(path.join(outDir, words.plans, `${title}.md`), listMarkdown(title, items, words));
    } catch {
      /* a list being written right now: next night */
    }
  }
  // The agent's files as they are.
  copyTree(workspace, path.join(outDir, words.files));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [stateDir, outDir, lang, agent] = process.argv.slice(2);
  if (!stateDir || !outDir) {
    process.stderr.write('usage: faro-readable.mjs <agent state dir> <out dir> [es|en] [agent name]\n');
    process.exit(2);
  }
  writeReadable(stateDir, outDir, lang, agent || 'Faro');
}
