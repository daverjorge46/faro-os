// Writes SKILLS.md in the agent's workspace: the list of its skills, read from each
// skill's SKILL.md. The list sits between Faro markers and is rebuilt every time;
// anything written outside the markers (by the owner or the agent) is kept.
// Usage: node skills-index.mjs <workspace> [<more skill folders>…]
import fs from 'node:fs';
import path from 'node:path';

const [workspace, ...extra] = process.argv.slice(2);
const target = path.join(workspace, 'SKILLS.md');
const START = '<!-- faro:skills -->';
const END = '<!-- /faro:skills -->';

/** name and description from a SKILL.md's front matter (or its first heading). */
function describe(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8').slice(0, 8000);
  } catch {
    return null;
  }
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const field = (key) => {
    const m = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(front);
    return (m?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
  };
  const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? '';
  return { name: field('name') || heading, description: field('description').replace(/\s+/g, ' ') };
}

function list(dir, shown) {
  let names = [];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).sort();
  } catch {
    return [];
  }
  const lines = [];
  for (const name of names) {
    const info = describe(path.join(dir, name, 'SKILL.md'));
    if (!info) continue;
    const where = shown ? `\`${shown}/${name}/SKILL.md\`` : `\`${path.join(dir, name, 'SKILL.md')}\``;
    lines.push(`- **${info.name || name}** — ${info.description || '(no description yet)'} · ${where}`);
  }
  return lines;
}

const own = list(path.join(workspace, 'skills'), 'skills');
// The same skill in two folders (Faro's handed-over copy and the defaults it comes from): listed once.
const seen = new Set();
const builtIn = extra.flatMap((dir) => list(dir)).filter((line) => {
  const name = /^- \*\*(.+?)\*\*/.exec(line)?.[1] ?? line;
  if (seen.has(name)) return false;
  seen.add(name);
  return true;
});
const block = [
  START,
  '## My skills',
  '',
  own.length ? own.join('\n') : '_None yet. A skill is a folder in `skills/` with a `SKILL.md` that says when to use it and how._',
  '',
  ...(builtIn.length ? ['## Skills that come with Faro', '', builtIn.join('\n'), ''] : []),
  `_This list is rebuilt from the skill folders when Faro starts. Updated ${new Date().toISOString().slice(0, 10)}._`,
  END,
].join('\n');

const intro = `# SKILLS.md

The skills I know: what each one is for and where its instructions are. When a task
matches a skill, I read its SKILL.md first and follow it.
`;
let text = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : intro;
const a = text.indexOf(START);
const b = text.indexOf(END);
text = a !== -1 && b > a ? text.slice(0, a) + block + text.slice(b + END.length) : `${text.trimEnd()}\n\n${block}\n`;
fs.writeFileSync(target, text);
