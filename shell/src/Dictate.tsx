import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';
import { probeServerSpeech, releaseMicrophone } from './stream-mic.ts';
import { recognitionClass } from './Voice.tsx';
import type { Recognition } from './Voice.tsx';
import { storedVoiceLang } from './voice-lang.ts';

/**
 * A microphone button that writes what the person says into a text field:
 * `onText` gets the field's text from before dictating plus what was heard.
 */
export function DictateButton({ value, onText, onNotice }: { value: string; onText: (text: string) => void; onNotice?: (text: string) => void }) {
  const [on, setOn] = useState(false);
  const rec = useRef<Recognition | null>(null);
  useEffect(() => () => rec.current?.abort(), []);

  const toggle = () => {
    if (rec.current) return rec.current.stop();
    const Recognizer = recognitionClass();
    if (!Recognizer) {
      void probeServerSpeech(true).then((ready) => (ready ? toggle() : onNotice?.(t.voiceUnsupported)));
      return;
    }
    const r = new Recognizer();
    const before = value.trimEnd();
    r.lang = storedVoiceLang();
    r.continuous = true;
    r.interimResults = true;
    let final = '';
    r.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        if (result.isFinal) final += result[0]!.transcript;
        else interim += result[0]!.transcript;
      }
      const heard = (final + interim).trim();
      onText(heard ? `${before}${before ? (before.endsWith('\n') ? '' : ' ') : ''}${heard}` : before);
    };
    r.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') onNotice?.(t.voiceDenied);
    };
    r.onend = () => {
      if (rec.current === r) rec.current = null;
      setOn(false);
      releaseMicrophone();
    };
    rec.current = r;
    setOn(true);
    try {
      r.start();
    } catch {
      rec.current = null;
      setOn(false);
    }
  };

  return (
    <button type="button" className={`chat-icon dictate${on ? ' active' : ''}`} onClick={toggle} aria-label={on ? t.dictateStop : t.dictateStart} title={on ? t.dictateStop : t.dictateStart} aria-pressed={on}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {on ? <rect x="7" y="7" width="10" height="10" rx="2" /> : <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>}
      </svg>
    </button>
  );
}
