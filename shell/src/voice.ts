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

// ---- choosing a voice ------------------------------------------------------

type Request = <T>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;

export interface VoiceOption {
  /** '' = automatic, 'dev:<voiceURI>' = a voice of this device, 'ms:<name>' = a Microsoft neural voice synthesized by the server. */
  id: string;
  label: string;
  lang: string;
}

/** Microsoft neural voices, synthesized by the agent engine: the same on every browser. */
export const SERVER_VOICES: VoiceOption[] = [
  { id: 'ms:es-ES-AlvaroNeural', lang: 'es-ES', label: 'Álvaro · España · masculina' },
  { id: 'ms:es-ES-ElviraNeural', lang: 'es-ES', label: 'Elvira · España · femenina' },
  { id: 'ms:es-MX-JorgeNeural', lang: 'es-MX', label: 'Jorge · México · masculina' },
  { id: 'ms:es-MX-DaliaNeural', lang: 'es-MX', label: 'Dalia · México · femenina' },
  { id: 'ms:es-US-AlonsoNeural', lang: 'es-US', label: 'Alonso · EE. UU. · masculina' },
  { id: 'ms:es-US-PalomaNeural', lang: 'es-US', label: 'Paloma · EE. UU. · femenina' },
  { id: 'ms:en-US-GuyNeural', lang: 'en-US', label: 'Guy · US · male' },
  { id: 'ms:en-US-AriaNeural', lang: 'en-US', label: 'Aria · US · female' },
  { id: 'ms:en-GB-RyanNeural', lang: 'en-GB', label: 'Ryan · UK · male' },
  { id: 'ms:en-GB-SoniaNeural', lang: 'en-GB', label: 'Sonia · UK · female' },
];

// Android reports "es_US"; everything else "es-US".
const tag = (voice: SpeechSynthesisVoice) => voice.lang.replace('_', '-');

/** The voices this device offers for a language family ("es" or "en"). Empty until the browser has loaded them. */
export function deviceVoices(family: string): VoiceOption[] {
  if (!canSpeak) return [];
  return window.speechSynthesis
    .getVoices()
    .filter((v) => tag(v).startsWith(family))
    .map((v) => ({ id: `dev:${v.voiceURI}`, label: `${v.name} (${tag(v)})`, lang: tag(v) }));
}

const choiceKey = (family: string) => `faro.voice.${family}`;

export function voiceChoice(family: string): string {
  try {
    return localStorage.getItem(choiceKey(family)) ?? '';
  } catch {
    return '';
  }
}

export function setVoiceChoice(family: string, id: string): void {
  try {
    if (id) localStorage.setItem(choiceKey(family), id);
    else localStorage.removeItem(choiceKey(family));
  } catch {
    /* lasts for this page only */
  }
}

/**
 * The language to listen in: the accent of the chosen voice when it has one
 * (a Spain voice listens for Spain Spanish), else the toggle's language.
 */
export function listenLang(lang: VoiceLang): string {
  const choice = voiceChoice(lang.slice(0, 2));
  const option = SERVER_VOICES.find((v) => v.id === choice) ?? deviceVoices(lang.slice(0, 2)).find((v) => v.id === choice);
  return option?.lang ?? lang;
}

function pickDeviceVoice(lang: string, choice: string): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  if (choice.startsWith('dev:')) {
    const chosen = voices.find((v) => v.voiceURI === choice.slice(4));
    if (chosen) return chosen;
  }
  // Automatic: the first voice of the exact language, else the first of the same family, in the browser's own order.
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
  speechGeneration += 1;
  if (canSpeak) window.speechSynthesis.cancel();
  if (player) {
    player.onended = player.onerror = null;
    player.pause();
  }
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

let player: HTMLAudioElement | null = null;
/** Bumped whenever speech is stopped, so a server voice still being fetched does not start late. */
let speechGeneration = 0;
let triedConfigure = false;

/** Server voices: the engine synthesizes with Microsoft's keyless neural voices and returns the audio. */
async function synthesize(request: Request, text: string, voiceId: string, language: string): Promise<string> {
  const call = () => request<{ audioBase64?: string; mimeType?: string }>('talk.speak', { text, voiceId, language }, 30_000);
  let result;
  try {
    result = await call();
  } catch (cause) {
    if (triedConfigure || !/not configured/i.test(String(cause))) throw cause;
    // First use on this server: point the engine's speech at the Microsoft provider.
    triedConfigure = true;
    const { hash } = await request<{ hash?: string }>('config.get');
    await request('config.patch', {
      raw: JSON.stringify({
        talk: { provider: 'microsoft', providers: { microsoft: { voiceId } } },
        tts: { provider: 'microsoft', providers: { microsoft: { enabled: true } } },
      }),
      baseHash: hash,
      response: 'summary',
    });
    result = await call();
  }
  if (!result.audioBase64) throw new Error('No audio returned');
  const bytes = Uint8Array.from(atob(result.audioBase64), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: result.mimeType ?? 'audio/mpeg' }));
}

/**
 * Speaks `text` in the voice chosen for that language and always calls `done`
 * exactly once. A server voice that cannot be produced falls back to the device's.
 */
export function speak(text: string, lang: string, done: () => void, request?: Request): void {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(watchdog);
    done();
  };
  // Some browsers never fire "end" (no voice installed, tab in the background).
  const watchdog = setTimeout(finish, 15000 + text.length * 110);
  if (!text) return finish();
  stopSpeaking();
  const mine = speechGeneration;
  const choice = voiceChoice(lang.slice(0, 2));

  const server = SERVER_VOICES.find((v) => v.id === choice);
  const withDevice = () => {
    if (!canSpeak || mine !== speechGeneration) return finish();
    // If a server voice could not be produced, keep at least its accent.
    const deviceLang = server?.lang ?? lang;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = deviceLang;
    const voice = pickDeviceVoice(deviceLang, choice);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = tag(voice);
    }
    utterance.rate = 1.05;
    utterance.onend = utterance.onerror = finish;
    window.speechSynthesis.speak(utterance);
  };

  if (!server || !request) return withDevice();
  synthesize(request, text, server.id.slice(3), server.lang)
    .then((url) => {
      if (mine !== speechGeneration || !player) {
        URL.revokeObjectURL(url);
        return finish();
      }
      const el = player;
      const end = () => {
        el.onended = el.onerror = null;
        URL.revokeObjectURL(url);
        finish();
      };
      el.onended = el.onerror = end;
      el.src = url;
      el.playbackRate = 1.05;
      el.play().catch(() => {
        el.onended = el.onerror = null;
        withDevice();
      });
    })
    .catch(withDevice);
}

/** One sample of silence: playing it inside a tap lets the page play server voices later. */
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';

/** Call inside the tap that starts a conversation: browsers only let a page talk after a gesture. */
export function unlockSpeech(): void {
  player ??= new Audio();
  player.src = SILENCE;
  void player.play().catch(() => undefined);
  if (!canSpeak) return;
  const silent = new SpeechSynthesisUtterance(' ');
  silent.volume = 0;
  window.speechSynthesis.speak(silent);
}
