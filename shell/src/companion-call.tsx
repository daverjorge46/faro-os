import { useEffect, useRef } from 'react';
import { fill, t } from './i18n.ts';

/** The agent calling the owner by itself (Care): sent by the server, shown on the animated screen. */
export interface CareCall {
  kind: 'call';
  id: string;
  part: string;
  /** The line on the screen as it rings ("Good morning! How did you sleep?"). */
  line: string;
  /** Ring and wait, or start talking straight away (an intercom). */
  how: 'ring' | 'auto';
  /** What the voice is told as the call opens: why it called and how to be. */
  ask: string;
}

export type CareReply = 'talk' | 'auto' | 'fine' | 'written' | 'later';

export function asCareCall(raw: unknown): CareCall | null {
  const c = raw as Partial<CareCall> | null;
  if (!c || c.kind !== 'call' || typeof c.id !== 'string' || typeof c.ask !== 'string') return null;
  return { kind: 'call', id: c.id.slice(0, 40), part: String(c.part ?? ''), line: String(c.line ?? '').slice(0, 160), how: c.how === 'auto' ? 'auto' : 'ring', ask: c.ask.slice(0, 800) };
}

/** Tells the server what the owner chose (it keeps it, and comes back later when asked). */
export function answerCare(id: string, answer: CareReply): void {
  void fetch('/faro/api/care/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, answer }) }).catch(() => undefined);
}

/** A soft two-note ring, every couple of seconds, while it waits for an answer. */
function useRing(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    let ctx: AudioContext;
    try {
      ctx = new Ctx();
    } catch {
      return;
    }
    const chime = () => {
      const now = ctx.currentTime;
      [659.25, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, now + i * 0.22);
        gain.gain.linearRampToValueAtTime(0.18, now + i * 0.22 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.22 + 0.5);
        osc.connect(gain).connect(ctx.destination);
        osc.start(now + i * 0.22);
        osc.stop(now + i * 0.22 + 0.55);
      });
    };
    chime();
    const timer = window.setInterval(chime, 2400);
    return () => {
      window.clearInterval(timer);
      void ctx.close().catch(() => undefined);
    };
  }, [on]);
}

/**
 * The call on the animated screen: the agent's face stays (it is the one calling), its line, and
 * quick answers. With "starts by itself" it simply begins to talk.
 */
export function CareCallScreen({ call, agent, onTalk, onWritten, onDone }: { call: CareCall; agent: string; onTalk: (ask: string) => void; onWritten: () => void; onDone: () => void }) {
  const answered = useRef(false);
  const reply = (answer: CareReply) => {
    if (answered.current) return;
    answered.current = true;
    answerCare(call.id, answer);
    if (answer === 'talk' || answer === 'auto') onTalk(call.ask);
    if (answer === 'written') onWritten();
    onDone();
  };
  // An intercom: it starts talking by itself after a moment.
  useEffect(() => {
    if (call.how !== 'auto') return;
    const timer = window.setTimeout(() => reply('auto'), 1500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.id]);
  // Not answered: it stops ringing (the server tries again later).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!answered.current) onDone();
    }, 72_000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call.id]);
  useRing(call.how === 'ring');
  return (
    <div className="care-call" role="alertdialog" aria-label={fill(t.careCalling, { agent })}>
      <p className="care-call-who">{fill(t.careCalling, { agent })}</p>
      <p className="care-call-line">{call.line}</p>
      {call.how === 'ring' ? (
        <div className="care-call-answers">
          <button type="button" className="care-call-talk" onClick={() => reply('talk')}>
            <span aria-hidden="true">📞</span>
            {t.careTalk}
          </button>
          <button type="button" onClick={() => reply('fine')}>
            <span aria-hidden="true">👍</span>
            {t.careFine}
          </button>
          <button type="button" onClick={() => reply('written')}>
            <span aria-hidden="true">💬</span>
            {t.careWritten}
          </button>
          <button type="button" onClick={() => reply('later')}>
            <span aria-hidden="true">⏰</span>
            {t.careLater}
          </button>
        </div>
      ) : (
        <div className="care-call-answers">
          <button type="button" onClick={() => reply('fine')}>
            <span aria-hidden="true">👍</span>
            {t.careFine}
          </button>
        </div>
      )}
    </div>
  );
}
