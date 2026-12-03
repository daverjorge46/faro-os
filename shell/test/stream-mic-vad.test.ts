import assert from 'node:assert/strict';
import { test } from 'node:test';

test('a phrase is sent soon after it ends, even with music or noise in the room', async () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  let posted = 0;
  globalThis.fetch = (async () => {
    posted++;
    return new Response(JSON.stringify({ text: 'hola Norton' }), { status: 200 });
  }) as typeof fetch;
  const { StreamRecognition } = await import('../src/stream-mic.ts');
  const rec = new StreamRecognition();
  const heard: string[] = [];
  let ended = false;
  rec.onresult = (e) => heard.push(e.results[0]![0]!.transcript);
  rec.onend = () => (ended = true);
  // Armed without a real microphone.
  (rec as unknown as { armed: boolean }).armed = true;
  const rate = 48_000;
  const frame = (amplitude: number, i: number) => Float32Array.from({ length: 1024 }, (_, k) => amplitude * Math.sin((i * 1024 + k) / 7) + amplitude * 0.3 * Math.sin((i * 1024 + k) / 3));
  const ms = (1024 / rate) * 1000;
  let i = 0;
  const feed = (amplitude: number, durationMs: number) => {
    for (let t = 0; t < durationMs; t += ms) rec.frame(frame(amplitude, i++), rate);
  };
  feed(0.01, 2000); // music / room noise, quiet compared with a voice close to the phone
  feed(0.12, 2000); // the person speaks
  let sentAfter = -1;
  for (let t = 0; t < 6000 && sentAfter < 0; t += ms) {
    rec.frame(frame(0.01, i++), rate); // the noise goes on
    if (posted) sentAfter = t;
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(sentAfter >= 0, 'the phrase was sent');
  assert.ok(sentAfter < 2500, `sent ${Math.round(sentAfter)} ms after the person stopped`);
  assert.deepEqual(heard, ['…', 'hola Norton']);
  assert.ok(ended);
});
