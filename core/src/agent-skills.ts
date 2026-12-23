/**
 * The skills Faro hands the agent (its own, the default ones and the brain's), listed for the
 * owner to read in the Library. Faro writes them; the owner's own skills are in the workspace.
 */
import fs from 'node:fs';
import path from 'node:path';

const NAME = /^[a-z0-9][a-z0-9-]{0,60}$/;
const MAX_CHARS = 200_000;

export interface AgentSkill {
  name: string;
  description: string;
}

function frontField(text: string, key: string): string {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
  const match = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(front);
  return (match?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
}

export function listAgentSkills(dir: string): AgentSkill[] {
  if (!dir) return [];
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => NAME.test(n)).sort();
  } catch {
    return [];
  }
  const out: AgentSkill[] = [];
  for (const name of names) {
    try {
      const text = fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8').slice(0, 8000);
      out.push({ name: frontField(text, 'name') || name, description: frontField(text, 'description').replace(/\s+/g, ' ').slice(0, 400) });
    } catch {
      // a folder without its SKILL.md is not a skill
    }
  }
  return out;
}

export function readAgentSkill(dir: string, name: string): string | null {
  if (!dir || !NAME.test(name)) return null;
  try {
    return fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8').slice(0, MAX_CHARS);
  } catch {
    return null;
  }
}
