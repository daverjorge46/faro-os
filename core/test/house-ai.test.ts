import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyHouseAi, applyHouseGemini, houseAiFrom, houseGeminiFrom } from '../src/house-ai.ts';

const file = 'FARO_HOUSE_AI_PROVIDER=deepseek\nFARO_HOUSE_AI_MODEL=deepseek/deepseek-v4-flash\nFARO_HOUSE_AI_KEY=sk-test-123456\n';

test('the host AI is read only when provider, model and key fit together', () => {
  assert.deepEqual(houseAiFrom('/x', () => file), { provider: 'deepseek', model: 'deepseek/deepseek-v4-flash', key: 'sk-test-123456' });
  assert.equal(houseAiFrom('/x', () => file.replace('deepseek/deepseek', 'openai/gpt')), null);
  assert.equal(houseAiFrom('/x', () => { throw new Error('none'); }), null);
});

function fakeMeta() {
  const m = new Map<string, string>();
  return { get: (k: string) => m.get(k), set: (k: string, v: string) => void m.set(k, v), delete: (k: string) => void m.delete(k), m };
}

test('the key goes to the engine every start, the model only the first time, and the key leaves when the host stops', async () => {
  const calls: string[] = [];
  const request = async (method: string, params: unknown) => {
    calls.push(method);
    if (method === 'agents.list') return { defaultId: 'main', agents: [{ id: 'main' }] };
    if (method === 'config.get') return { hash: 'h' };
    void params;
    return {};
  };
  const meta = fakeMeta();
  const house = houseAiFrom('/x', () => file);
  assert.match(await applyHouseAi(request, house, meta), /thinks with deepseek/);
  assert.ok(calls.includes('agents.update'));
  calls.length = 0;
  assert.match(await applyHouseAi(request, house, meta), /up to date/);
  assert.deepEqual(calls, ['models.authSetApiKey']);
  calls.length = 0;
  assert.match(await applyHouseAi(request, null, meta), /removed/);
  assert.deepEqual(calls, ['models.authLogout']);
  assert.equal(await applyHouseAi(request, null, meta), 'none');
});

test('the host Gemini key fills the vault only where the owner has none, and leaves with the host', () => {
  assert.equal(houseGeminiFrom('/x', () => 'FARO_HOUSE_GEMINI_KEY=AIzaSyTEST1234567890abcdef\n'), 'AIzaSyTEST1234567890abcdef');
  assert.equal(houseGeminiFrom('/x', () => 'nothing'), null);
  const keys = new Map<string, string>();
  const vault = { has: (n: string) => keys.has(n), set: (n: string, v: string) => keys.set(n, v), delete: (n: string) => keys.delete(n) };
  const meta = fakeMeta();
  assert.match(applyHouseGemini('AIzaHOST', vault, meta), /in the vault/);
  assert.equal(keys.get('gemini'), 'AIzaHOST');
  assert.match(applyHouseGemini(null, vault, meta), /removed/);
  assert.equal(keys.has('gemini'), false);
  keys.set('gemini', 'OWNER');
  const meta2 = fakeMeta();
  assert.match(applyHouseGemini('AIzaHOST', vault, meta2), /kept/);
  assert.equal(keys.get('gemini'), 'OWNER');
  assert.equal(applyHouseGemini(null, vault, meta2), 'none');
});
