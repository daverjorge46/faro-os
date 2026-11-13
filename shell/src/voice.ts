/**
 * Listening and speaking with the browser's own speech services: the Web
 * Speech API to listen, speechSynthesis to talk. Nothing to install and no
 * server round trip for audio.
 *
 * Two rules keep a hands-free conversation from breaking:
 *  - never listen and speak at the same time, or the agent hears itself;
 *  - `speak` always calls `done`, even on error, or the loop hangs on "speaking".
 */

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: { resultIndex?: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;

export const canListen = !!Ctor;
export const canSpeak = typeof window.speechSynthesis !== 'undefined';

export type VoiceLang = 'es-US' | 'en-US';
const LANG_KEY = 'faro.voiceLang';

export function voiceLang(uiLanguage: 'es' | 'en'): VoiceLang {
  try {
    const stored = localStorage.getItem(LANG_KEY);
    if (stored === 'es-US' || stored === 'en-US') return stored;
  } catch {
    /* storage blocked */
  }
  return uiLanguage === 'es' ? 'es-US' : 'en-US';
}

export function setVoiceLang(value: VoiceLang): void {
  try {
    localStorage.setItem(LANG_KEY, value);
  } catch {
    /* lasts for this page only */
  }
}

// getVoices() is empty until the browser has loaded its list; asking early starts that.
if (canSpeak) {
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
}

function pickVoice(lang: string): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  // Android reports "es_US"; everything else "es-US".
  const tag = (voice: SpeechSynthesisVoice) => voice.lang.replace('_', '-');
  // The first voice of the exact language, else the first of the same family, in the browser's own order.
  return voices.find((v) => tag(v) === lang) ?? voices.find((v) => tag(v).startsWith(lang.slice(0, 2)));
}

let current: Recognition | null = null;

/** Stop listening and keep what was heard: the listener's `onEnd` still runs with the text so far. */
export function stopListening(): void {
  try {
    current?.stop();
  } catch {
    /* not started yet */
  }
}

/** Drop the listener without reporting anything. */
export function cancelListening(): void {
  const rec = current;
  current = null;
  try {
    rec?.abort();
  } catch {
    /* not started yet */
  }
}

export function stopSpeaking(): void {
  if (canSpeak) window.speechSynthesis.cancel();
}

/**
 * Listens for one utterance. `onText` receives what is understood as it is
 * understood; `onEnd` receives the final text, or '' after silence.
 */
export function listen(lang: string, onText: (text: string) => void, onEnd: (finalText: string) => void, onError: (error: string) => void): void {
  if (!Ctor) return onError('unsupported');
  stopSpeaking(); // the microphone must not pick up our own voice
  cancelListening();
  const rec = new Ctor();
  current = rec;
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '';
  let failed = false;
  rec.onresult = (event) => {
    // Finished pieces accumulate; the piece still being heard is shown but not kept,
    // so an utterance that ends mid-word is not lost.
    let interim = '';
    for (let i = event.resultIndex ?? 0; i < event.results.length; i++) {
      const piece = event.results[i]!;
      if (piece.isFinal) finalText += piece[0]!.transcript;
      else interim += piece[0]!.transcript;
    }
    onText(`${finalText} ${interim}`.trim());
  };
  rec.onerror = (event) => {
    // "no-speech" and "aborted" are ordinary endings, reported through onEnd.
    if (event.error === 'no-speech' || event.error === 'aborted') return;
    failed = true;
    if (current === rec) current = null;
    onError(event.error);
  };
  rec.onend = () => {
    if (current !== rec) return; // stopped on purpose, or already reported as an error
    current = null;
    if (!failed) onEnd(finalText.trim());
  };
  try {
    rec.start();
  } catch {
    current = null;
    onError('start-failed');
  }
}

/** Speaks `text` and always calls `done` exactly once. */
export function speak(text: string, lang: string, done: () => void): void {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(watchdog);
    done();
  };
  // Some browsers never fire "end" (no voice installed, tab in the background).
  const watchdog = setTimeout(finish, 6000 + text.length * 110);
  if (!canSpeak || !text) return finish();
  stopSpeaking();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang;
  const voice = pickVoice(lang);
  if (voice) utterance.voice = voice;
  utterance.rate = 1.05;
  utterance.onend = utterance.onerror = finish;
  window.speechSynthesis.speak(utterance);
}

/** Call inside the tap that starts a conversation: browsers only let a page talk after a gesture. */
export function unlockSpeech(): void {
  if (!canSpeak) return;
  const silent = new SpeechSynthesisUtterance(' ');
  silent.volume = 0;
  window.speechSynthesis.speak(silent);
}
