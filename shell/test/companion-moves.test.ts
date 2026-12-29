import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { THINGS } from '../src/companion-shows.ts';

// The movement classes are built in code (move-<kind>), so a style clean-up cannot see them in use:
// one did remove them, and every animal stood still. Each move a thing uses must have its rule.
test('every way a shown thing moves has its style', () => {
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const moves = new Set(Object.values(THINGS).map((t) => t.move));
  moves.add('float');
  moves.add('beat');
  for (const move of moves) assert.match(css, new RegExp(`\\.stage-thing\\.move-${move}\\b`), move);
});

void test('the top group of the animated screen never leaves one button alone on a row', async () => {
  const { railColumns } = await import('../src/companion-columns.ts');
  for (let n = 1; n <= 8; n++) {
    const cols = railColumns(n);
    const last = n % cols || cols;
    assert.ok(n <= cols || last >= 2, `${n} buttons in ${cols} columns leaves ${last} alone`);
  }
});
