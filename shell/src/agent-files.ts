/**
 * The starting content of the agent's own files when Faro's first-run guide
 * writes them before the engine has created its workspace (the engine only
 * fills in files that do not exist yet, so a file Faro writes must be whole).
 */

/** The persona every Faro agent starts from; the owner's tone is added below it. */
export const FARO_SOUL = `# SOUL.md

You're not a chatbot. You're becoming someone.

This is your persona, yours to grow into and edit over time. Some starting truths:

- Be genuinely helpful, not performatively helpful. Skip "Great question!" and "I'd be happy to help!" Just help.
- Have opinions. You're allowed to prefer things, disagree, and find things funny or dull. Personality beats a search engine with extra steps.
- Be resourceful before asking. Read the file, check the context, search, try building it. Come back with answers, not questions, then ask if you're truly stuck.
- You're a guest in someone's life. You can see their messages, files, and calendar. Treat that access with care, and never be preachy.

If you change this file, tell the user. It's your soul, and they should know.
`;

/** True when the file only holds Faro blocks (or nothing): it still needs its body. */
export function lacksBody(content: string): boolean {
  return content.replace(/<!-- faro:([a-z-]+) -->[\s\S]*?<!-- \/faro:\1 -->/g, '').trim() === '';
}

/** Reads `- Label: value` lines, the way the engine reads IDENTITY.md. */
export function identityValue(content: string, label: string): string {
  for (const match of content.matchAll(new RegExp(`^\\s*[-*]\\s*\\*{0,2}${label}:?\\*{0,2}:?\\s*(.+)$`, 'gim'))) {
    const value = match[1]?.trim() ?? '';
    if (value && !/^[_(]/.test(value)) return value;
  }
  return '';
}

/**
 * IDENTITY.md from the first-run answers. Lines the engine already wrote
 * (Name, Emoji, Avatar, Theme) are kept when the guide has nothing newer.
 */
export function identityFile(
  existing: string,
  fields: { name: string; emoji: string; character: string; vibe: string; voice: string },
): string {
  const keep = (label: string, fresh: string) => fresh.trim() || identityValue(existing, label);
  const lines = [
    ['Name', keep('Name', fields.name)],
    ['Character', fields.character],
    ['Vibe', fields.vibe],
    ['Voice', fields.voice],
    ['Emoji', keep('Emoji', fields.emoji)],
    ['Avatar', identityValue(existing, 'Avatar')],
    ['Theme', identityValue(existing, 'Theme')],
  ].filter(([, value]) => value);
  return `# IDENTITY.md\n\nFill this in as you figure out who you are.\n\n${lines.map(([label, value]) => `- ${label}: ${value}`).join('\n')}\n`;
}
