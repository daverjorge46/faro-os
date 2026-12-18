import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AvatarError, makeAvatar } from '../src/avatar-image.ts';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('avatar: Gemini models it does not know are skipped, the picture comes back as a data URL', async () => {
  const asked: string[] = [];
  const fake = (async (url: string) => {
    asked.push(url);
    if (!url.includes('2.5')) return reply(404, {});
    return reply(200, { candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: 'QUJD' } }] } }] });
  }) as unknown as typeof fetch;
  assert.equal(await makeAvatar('a zen sloth', { gemini: 'k' }, fake), 'data:image/png;base64,QUJD');
  assert.equal(asked.length, 3);
});

test('avatar: no image key says where to add one; a failing Gemini falls back to Grok', async () => {
  await assert.rejects(makeAvatar('a fox', {}), (e: unknown) => e instanceof AvatarError && e.status === 409 && /Key vault/.test(e.message));
  const fake = (async (url: string) => (url.includes('x.ai') ? reply(200, { data: [{ b64_json: 'WFla' }] }) : reply(429, { error: 'quota' }))) as unknown as typeof fetch;
  assert.equal(await makeAvatar('a fox', { gemini: 'k', xai: 'x' }, fake), 'data:image/jpeg;base64,WFla');
});
