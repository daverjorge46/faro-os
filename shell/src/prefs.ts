/**
 * How Faro looks and behaves on this device: kept in the browser, applied
 * before anything is drawn.
 */

export type Theme = 'auto' | 'light' | 'dark';
export type TextSize = 'small' | 'normal' | 'large' | 'larger';
export type EnterSends = 'auto' | 'always' | 'never';
export type StartView = 'normal' | 'car' | 'companion';

export interface Prefs {
  theme: Theme;
  textSize: TextSize;
  enterSends: EnterSends;
  /** What Faro opens in on this device: the usual chat, the animated screen, or the car view. */
  startView: StartView;
}

const KEY = 'faro.prefs';
/** Inside Faro Phone (the Android app): its bridge is on the page from the start. */
const inPhoneApp = () => typeof window !== 'undefined' && 'FaroPhone' in window;
const carHome = () => {
  try {
    return !!(window as unknown as { FaroPhone?: { isHome?(): boolean } }).FaroPhone?.isHome?.();
  } catch {
    return false;
  }
};
// Faro Phone opens in the Companion (the agent's animated face) until the owner chooses otherwise; a computer opens the chat.
const DEFAULTS: Prefs = { theme: 'auto', textSize: 'normal', enterSends: 'auto', startView: inPhoneApp() ? 'companion' : 'normal' };
const SIZES: Record<TextSize, string> = { small: '15px', normal: '16px', large: '18px', larger: '20px' };

export function prefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Omit<Partial<Prefs>, 'startView'> & { startView?: string };
    // The simple view (big buttons) is gone: whoever had it opens in the animated screen.
    if (saved.startView === 'simple') saved.startView = 'companion';
    // On a phone the car is Android Auto's own screen: the car view stays only on a tablet that has
    // Faro as its home screen; a phone that had it opens in the animated screen.
    if (saved.startView === 'car' && inPhoneApp() && !carHome()) saved.startView = 'companion';
    return { ...DEFAULTS, ...(saved as Partial<Prefs>) };
  } catch {
    return DEFAULTS;
  }
}

export function applyPrefs(current: Prefs = prefs()): void {
  const root = document.documentElement;
  if (current.theme === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', current.theme);
  root.style.fontSize = SIZES[current.textSize] ?? SIZES.normal;
  // The phone's own bars take the app's colour.
  const dark = current.theme === 'dark' || (current.theme === 'auto' && !matchMedia('(prefers-color-scheme: light)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b0f1a' : '#f7f5f0');
}

export function setPrefs(change: Partial<Prefs>): Prefs {
  const next = { ...prefs(), ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // kept for this visit only
  }
  applyPrefs(next);
  return next;
}

/** Whether Enter sends a message here: by default on a computer's keyboard and not on a phone's. */
export function enterSends(): boolean {
  const choice = prefs().enterSends;
  return choice === 'always' || (choice === 'auto' && matchMedia('(pointer: fine)').matches);
}
