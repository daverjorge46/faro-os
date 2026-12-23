import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { listAgentSkills, readAgentSkill } from '../src/agent-skills.ts';

test('the skills Faro gives the agent are listed and read, nothing outside them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  fs.mkdirSync(path.join(dir, 'web-research'));
  fs.writeFileSync(path.join(dir, 'web-research', 'SKILL.md'), '---\nname: web-research\ndescription: Search like a pro.\n---\n# Body');
  fs.mkdirSync(path.join(dir, 'empty'));
  assert.deepEqual(listAgentSkills(dir), [{ name: 'web-research', description: 'Search like a pro.' }]);
  assert.match(readAgentSkill(dir, 'web-research') ?? '', /# Body/);
  assert.equal(readAgentSkill(dir, '../etc'), null);
  assert.deepEqual(listAgentSkills(''), []);
});
