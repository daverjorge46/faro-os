import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mediaOrder, syncMediaModels } from '../src/media-models.ts';

test('media order: what is paid for first, then free Gemini, then Grok', () => {
  assert.deepEqual(mediaOrder({ openai: true, gemini: true, xai: true })?.image, { primary: 'openai/gpt-image-2', fallbacks: ['google/gemini-3.1-flash-image', 'xai/grok-imagine-image'], timeoutMs: 180_000 });
  assert.equal(mediaOrder({ openai: true, gemini: true, xai: true })?.video?.primary, 'xai/grok-imagine-video');
  assert.equal(mediaOrder({ openai: false, gemini: false, xai: true })?.image.primary, 'xai/grok-imagine-image');
  assert.equal(mediaOrder({ openai: true, gemini: false, xai: false })?.video, undefined);
  assert.equal(mediaOrder({ openai: false, gemini: false, xai: false }), null);
});

test('media sync: hands keys to the engine, extends a plain setup, keeps a hand-made one', async () => {
  const calls: Array<[string, unknown]> = [];
  let media: unknown = { image: { primary: 'openai/gpt-image-2' } };
  const request = async (method: string, params: unknown) => {
    calls.push([method, params]);
    if (method === 'config.get') return { hash: 'h1', config: { agents: { defaults: { model: { primary: 'openai/gpt-6' }, mediaModels: media } } } };
    if (method === 'models.list') return { models: [] };
    return {};
  };
  const first = await syncMediaModels(request, { xai: 'k-x' }, undefined);
  assert.ok(first.written?.includes('xai/grok-imagine-image'));
  assert.deepEqual(calls.find(([m]) => m === 'models.authSetApiKey')?.[1], { provider: 'xai', apiKey: 'k-x' });
  assert.ok(calls.some(([m]) => m === 'config.patch'));
  media = { image: { primary: 'fal/flux', fallbacks: ['openai/gpt-image-2'] } };
  calls.length = 0;
  const second = await syncMediaModels(request, { xai: 'k-x' }, first.written);
  assert.equal(second.note, 'kept the order set by hand');
  assert.ok(!calls.some(([m]) => m === 'config.patch'));
});
