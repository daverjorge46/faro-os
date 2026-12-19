import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAUSES, StreamRecognition, pauseMs, setPauseMs } from '../src/stream-mic.ts';

const prefs = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => prefs.get(k) ?? null,
  setItem: (k: string, v: string) => prefs.set(k, v),
} });
function fixture() {
  const rec = new StreamRecognition();
  Object.assign(rec, { armed: true });
  const events: string[] = [];
  rec.onresult = e => events.push(e.results[0]![0]!.transcript);
  rec.onend = () => events.push('end');
  rec.onerror = () => events.push('error');
  const feed = (value: number, ms: number) => {
    for (let i=0;i<ms;i+=20) rec.frame(new Float32Array(320).fill(value),16000);
  };
  return {rec,events,feed};
}
test('600 ms is opt-in and a shorter pause keeps the same turn', async t => {
  prefs.clear();
  assert.deepEqual(PAUSES,[600,800,1200,2000,3000]);
  assert.equal(pauseMs(),1200);
  setPauseMs(600);
  assert.equal(pauseMs(),600);
  const post=t.mock.method(globalThis,'fetch',async()=>Response.json({text:'sí, mañana'}));
  const {feed,events}=fixture();
  feed(.1,300); feed(0,560); feed(.1,300); feed(0,580);
  assert.equal(post.mock.callCount(),0);
  feed(0,20);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(post.mock.callCount(),1);
  assert.deepEqual(events,['…','sí, mañana','end']);
});
test('abort suppresses a late transcription even if transport ignores abort', async t=>{
  let done!: (r:Response)=>void;
  let signal: AbortSignal | undefined;
  t.mock.method(globalThis,'fetch', (_url:string,init:RequestInit)=>{
    signal=init.signal ?? undefined;
    return new Promise<Response>(resolve=>{ done=resolve; });
  });
  const {rec,feed,events}=fixture();
  feed(.12,400); rec.stop(); rec.abort();
  done(Response.json({text:'stale'}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(events,['…']);
  assert.ok(signal?.aborted);
});
test('abort suppresses queued completion for an empty turn',async()=>{
  const {rec,events}=fixture();
  rec.stop();rec.abort();
  await Promise.resolve();
  assert.deepEqual(events,[]);
});
