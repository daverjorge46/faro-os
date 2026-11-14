// Writes the Faro OS section into the agent's AGENTS.md, replacing an older one.
// Usage: node notes.mjs <AGENTS.md> <notes.md>
import fs from 'node:fs';

const [target, source] = process.argv.slice(2);
const START = '<!-- faro-os:system-notes -->';
const END = '<!-- /faro-os:system-notes -->';
const notes = fs.readFileSync(source, 'utf8').trim();
let text = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
const a = text.indexOf(START);
const b = text.indexOf(END);
text = a !== -1 && b > a ? text.slice(0, a) + notes + text.slice(b + END.length) : `${text.trimEnd()}\n\n${notes}\n`;
fs.writeFileSync(target, text);
