/**
 * A short trail of what a spoken call did (left, came back, listened, spoke, which error),
 * sent to the owner's server so a call that hangs up on a phone can be understood from there.
 * Events only, never what was said.
 */
const queue: string[] = [];
let timer = 0;

function flush(): void {
  timer = 0;
  if (!queue.length) return;
  const body = JSON.stringify({ events: queue.splice(0) });
  if (document.visibilityState === 'hidden' && navigator.sendBeacon) {
    navigator.sendBeacon('/faro/api/voice/trace', new Blob([body], { type: 'application/json' }));
    return;
  }
  void fetch('/faro/api/voice/trace', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => undefined);
}

export function trace(event: string): void {
  const at = new Date();
  queue.push(`${at.toTimeString().slice(0, 8)}.${String(at.getMilliseconds()).padStart(3, '0')} ${event}`.slice(0, 160));
  if (queue.length > 50) queue.shift();
  if (!timer) timer = window.setTimeout(flush, 1500);
}

document.addEventListener('visibilitychange', () => {
  trace(`page ${document.visibilityState}`);
  if (document.visibilityState === 'hidden') flush();
});
trace(`page loaded${sessionStorage.getItem('faro.call') ? ' (a call was on before)' : ''}`);
