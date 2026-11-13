import { useCallback, useEffect, useRef, useState } from 'react';
import { lang, t } from './i18n.ts';
import { clip, speakable } from './speech.ts';
import type { ChatMessage, RunPhase } from './useAgent.ts';
import * as Voice from './voice.ts';
import type { VoiceLang } from './voice.ts';

/**
 * Voice on top of the ordinary chat, in two modes:
 *
 *  - dictation: one utterance fills the message box; the owner reviews and sends;
 *  - conversation: hands-free loop of listen → send → wait → speak → listen.
 *
 * Voice is not a separate system. A spoken message is a normal message flagged
 * as voice, which asks the agent for a short spoken answer; when the run ends,
 * the last answer is read aloud as plain text and listening resumes.
 */

export type VoiceState = 'off' | 'listening' | 'thinking' | 'speaking';

export function useVoice(input: {
  messages: ChatMessage[];
  phase: RunPhase;
  send: (text: string, options?: { voice?: boolean }) => void;
  stop: () => void;
  setDraft: (text: string) => void;
  request: <T>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;
}) {
  const [state, setState] = useState<VoiceState>('off');
  const [dictating, setDictating] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const [language, setLanguage] = useState<VoiceLang>(() => Voice.voiceLang(lang));

  const latest = useRef(input);
  latest.current = input;
  const languageRef = useRef(language);
  languageRef.current = language;
  /** True for the whole hands-free conversation, across its listen and speak turns. */
  const talk = useRef(false);
  const awaiting = useRef(false);
  const sawBusy = useRef(false);

  const explain = (code: string) => {
    if (code === 'not-allowed' || code === 'service-not-allowed') return t.voiceMicDenied;
    if (code === 'network') return t.voiceNetwork;
    if (code === 'unsupported') return t.voiceUnsupported;
    return '';
  };

  const end = useCallback(() => {
    talk.current = false;
    awaiting.current = false;
    Voice.cancelListening();
    Voice.stopSpeaking();
    setInterim('');
    setState('off');
  }, []);

  const listenLoop = useCallback(() => {
    if (!talk.current) return;
    setInterim('');
    setState('listening');
    Voice.listen(
      Voice.listenLang(languageRef.current),
      setInterim,
      (finalText) => {
        if (!talk.current) return;
        // Silence: keep listening for as long as the conversation is on.
        if (!finalText) return void setTimeout(listenLoop, 300);
        setInterim('');
        setState('thinking');
        sawBusy.current = false;
        awaiting.current = true;
        latest.current.send(finalText, { voice: true });
      },
      (code) => {
        const message = explain(code);
        if (message) {
          setError(message);
          return end();
        }
        if (talk.current) setTimeout(listenLoop, 600); // a passing failure: try again
      },
    );
  }, [end]);

  const say = useCallback(
    (text: string) => {
      const spoken = clip(speakable(text), t.voiceRest);
      setState('speaking');
      // Listening resumes only when speaking has finished, never before.
      Voice.speak(
        spoken,
        languageRef.current,
        () => {
          if (talk.current) listenLoop();
        },
        latest.current.request,
      );
    },
    [listenLoop],
  );

  const start = useCallback(() => {
    if (!Voice.canListen) return setError(t.voiceUnsupported);
    setError('');
    setDictating(false);
    talk.current = true;
    Voice.unlockSpeech(); // must happen inside this tap
    listenLoop();
  }, [listenLoop]);

  /** Tap while the agent is thinking or speaking: stop it and listen again. */
  const interrupt = useCallback(() => {
    if (!talk.current) return;
    Voice.stopSpeaking();
    if (latest.current.phase !== 'idle') latest.current.stop();
    awaiting.current = false;
    listenLoop();
  }, [listenLoop]);

  /** Dictation: one utterance into the message box. Nothing is sent. */
  const dictate = useCallback(() => {
    if (!Voice.canListen) return setError(t.voiceUnsupported);
    // Second tap: stop and keep what was heard; the listener's end handler clears the state.
    if (dictating) return Voice.stopListening();
    setError('');
    setDictating(true);
    Voice.listen(
      Voice.listenLang(languageRef.current),
      (text) => latest.current.setDraft(text),
      () => setDictating(false),
      (code) => {
        setDictating(false);
        setError(explain(code));
      },
    );
  }, [dictating]);

  const toggleLanguage = useCallback(() => {
    const next: VoiceLang = languageRef.current === 'es-US' ? 'en-US' : 'es-US';
    Voice.setVoiceLang(next);
    setLanguage(next);
  }, []);

  // When the run started by a spoken message ends, read its last answer aloud.
  useEffect(() => {
    if (!talk.current || !awaiting.current) return;
    const { messages, phase } = latest.current;
    if (phase !== 'idle') return void (sawBusy.current = true);
    if (!sawBusy.current) return;
    awaiting.current = false;
    // The answer is the last thing said after the owner's last message, never an older one.
    const lastUser = messages.map((m) => m.role).lastIndexOf('user');
    const reply = messages.slice(lastUser + 1).reverse().find((m) => m.role !== 'user');
    say(reply?.text || t.voiceNoAnswer);
  }, [input.messages, input.phase, say]);

  useEffect(() => end, [end]);

  return {
    canListen: Voice.canListen,
    state,
    dictating,
    interim,
    error,
    language,
    start,
    end,
    interrupt,
    dictate,
    toggleLanguage,
  };
}
