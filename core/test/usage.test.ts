import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.ts';
import { Usage } from '../src/usage.ts';

test('usage: counted by day, with limits that stop voice and hands for the rest of the day', () => {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'faro-usage-')));
  const usage = new Usage(store);
  const noon = Date.UTC(2026, 11, 9, 17);
  usage.add('liveSeconds', 90.4, noon);
  usage.add('liveSeconds', 30, noon);
  usage.add('handsTasks', 1, noon);
  usage.add('handsSteps', 7, noon);
  assert.deepEqual(usage.today(noon), { liveSeconds: 120.4, handsTasks: 1, handsSteps: 7, agentAsks: 0 });
  assert.equal(usage.liveAllowed(noon), true, 'no limit by default');
  usage.setLimits({ liveMinutesPerDay: 2, handsTasksPerDay: 1 });
  assert.equal(usage.liveAllowed(noon), false);
  assert.equal(usage.handsAllowed(noon), false);
  assert.equal(usage.liveAllowed(noon + 86_400_000), true, 'a new day starts again');
  usage.setLimits({ liveMinutesPerDay: -5 });
  assert.equal(usage.limits().liveMinutesPerDay, 2, 'a wrong limit is ignored');
  assert.equal(usage.view(30, noon).days[0]?.day, '2026-12-09');
  store.close();
});
