import { lang } from './i18n.ts';

/** The language spoken to the agent. The browser cannot tell languages apart by ear, so the person chooses. */
export type VoiceLang = 'es-US' | 'en-US';
export const VOICE_KEY = 'faro.voice-language';
export function storedVoiceLang(): VoiceLang {
  try {
    const stored = localStorage.getItem(VOICE_KEY);
    if (stored === 'es-US' || stored === 'en-US') return stored;
  } catch {
    // no storage: fall through to the browser's languages
  }
  return lang === 'es' || navigator.languages.some((l) => l.toLowerCase().startsWith('es')) ? 'es-US' : 'en-US';
}
