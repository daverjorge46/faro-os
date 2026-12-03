import { useCallback, useEffect, useRef, useState } from 'react';
import { ask } from './api.ts';
import type { TaskRecord } from './api.ts';
import { fill, lang, t } from './i18n.ts';
import { serverSpeech, StreamRecognition } from './stream-mic.ts';

/**
 * A spoken conversation with the agent, by turns: the browser turns speech into
 * text, the text goes to the agent the same way a written task does (same
 * session, brain, memory and skills), and the browser reads the answer aloud.
 * Nothing here needs a provider key; recognition and speech are the browser's.
 */

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
}

export function recognitionClass(): (new () => Recognition) | undefined {
  // This server turns speech into text itself: one open microphone, no chimes, music keeps playing.
  if (serverSpeech()) return StreamRecognition;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/** What is left of an answer once the things that only make sense on a screen are gone. */
export function forSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`>|#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function VoiceMode({ agentName, onTask, onError }: { agentName: string; onTask: (task: TaskRecord) => void; onError: (cause: unknown) => void }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [heard, setHeard] = useState('');
  const active = useRef(false);
  const recognition = useRef<Recognition | null>(null);
  /** Rounds in a row with nothing said. Phones chime each time listening restarts, so it must not go on forever. */
  const silences = useRef(0);
  const supported = !!recognitionClass() && 'speechSynthesis' in window;

  const stop = useCallback(() => {
    active.current = false;
    recognition.current?.abort();
    recognition.current = null;
    window.speechSynthesis?.cancel();
    setPhase('idle');
    setHeard('');
  }, []);
  useEffect(() => stop, [stop]);

  const listen = useCallback(() => {
    const Recognizer = recognitionClass();
    if (!Recognizer || !active.current) return;
    const rec = new Recognizer();
    recognition.current = rec;
    rec.lang = lang === 'es' ? 'es-US' : 'en-US';
    rec.continuous = false;
    rec.interimResults = true;
    let final = '';
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        if (result.isFinal) final += result[0]!.transcript;
        else interim += result[0]!.transcript;
      }
      setHeard((final + interim).trim());
    };
    rec.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        onError(t.voiceDenied);
        stop();
      }
    };
    rec.onend = () => {
      if (!active.current || recognition.current !== rec) return;
      const said = final.trim();
      // Silence: keep listening. The browser ends a session after a pause.
      if (!said) return ++silences.current >= 4 ? stop() : listen();
      silences.current = 0;
      setPhase('thinking');
      ask(said, 'agent', true)
        .then((task) => {
          onTask(task);
          if (!active.current) return;
          const words = forSpeech(task.answer ?? task.error ?? '');
          if (!words) return void (setHeard(''), setPhase('listening'), listen());
          const utterance = new SpeechSynthesisUtterance(words);
          utterance.lang = rec.lang;
          utterance.onend = utterance.onerror = () => {
            if (!active.current) return;
            setHeard('');
            setPhase('listening');
            listen();
          };
          setPhase('speaking');
          window.speechSynthesis.speak(utterance);
        })
        .catch((cause) => {
          onError(cause);
          stop();
        });
    };
    try {
      rec.start();
    } catch {
      // Already started by a quick double tap; the running session carries on.
    }
  }, [onError, onTask, stop]);

  const start = () => {
    onError('');
    active.current = true;
    silences.current = 0;
    setPhase('listening');
    // Speech has to be unlocked by a tap on phones; an empty utterance does it.
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(''));
    listen();
  };
  const interrupt = () => {
    window.speechSynthesis.cancel(); // fires onend, which goes back to listening
  };

  if (!supported) return <p className="muted small">{t.voiceUnsupported}</p>;
  if (phase === 'idle') {
    return (
      <div className="voice">
        <button className="button primary" type="button" onClick={start}>
          {fill(t.voiceStart, { agent: agentName })}
        </button>
        <p className="muted small">{fill(t.voiceHint, { agent: agentName })}</p>
      </div>
    );
  }
  return (
    <div className="voice voice-live" aria-live="polite">
      <button className={`voice-orb ${phase}`} type="button" onClick={phase === 'speaking' ? interrupt : undefined} aria-label={phase === 'speaking' ? t.voiceSpeaking : t.voiceListening} />
      <p className="voice-status">{phase === 'listening' ? t.voiceListening : phase === 'thinking' ? fill(t.voiceThinking, { agent: agentName }) : t.voiceSpeaking}</p>
      {heard && <p className="voice-heard">{heard}</p>}
      <button className="button" type="button" onClick={stop}>
        {t.voiceStop}
      </button>
    </div>
  );
}
