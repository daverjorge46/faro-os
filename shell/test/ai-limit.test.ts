import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiLimit, providerOf } from '../src/ai-limit.ts';

test('the engine refusing for limits or overload is told apart from normal answers', () => {
  assert.equal(aiLimit('⚠️ The AI service needs a short break. Please try again in a few minutes.'), 'limit');
  assert.equal(aiLimit('⚠️ The AI service needs a short break. Please try again in ~16 min.'), 'limit');
  assert.equal(aiLimit('⚠️ Rate limit exceeded for model gemini-3.8-flash (limit: 20 requests per day on Free Tier).'), 'limit');
  assert.equal(aiLimit('⚠️ The AI services are busy. Please try again in a few minutes.'), 'busy');
  assert.equal(aiLimit('⚠️ The AI service is busy. Please try again in a moment, or choose another model.'), 'busy');
  assert.equal(aiLimit('I need a short break too, haha'), null);
  assert.equal(aiLimit(undefined), null);
  assert.equal(providerOf('google/gemini-3.8-flash'), 'google');
});
