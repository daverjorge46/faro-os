// Inter, the one typeface of YoYoClaw and Faro, served by this server (no requests to Google).
import '@fontsource-variable/inter';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { applyPrefs } from './prefs.ts';
import { syncAppLanguage } from './i18n.ts';
import './styles.css';

applyPrefs();
// Faro Phone's own screens follow the language chosen here (or the phone's, when automatic).
syncAppLanguage();

// The screen's real height. Android's web view can keep 100dvh at the size it had while the keyboard
// was open, leaving an empty band under the app: the height is measured instead, on every change.
const fitHeight = () => document.documentElement.style.setProperty('--app-height', `${Math.round(window.visualViewport?.height ?? window.innerHeight)}px`);
fitHeight();
window.addEventListener('resize', fitHeight);
window.visualViewport?.addEventListener('resize', fitHeight);
window.addEventListener('orientationchange', () => window.setTimeout(fitHeight, 250));
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && fitHeight());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register('/faro/sw.js', { scope: '/faro/' });
}

// After Faro is updated on the server, an app left open still runs the old version. It loads the
// new one by itself, without a bar over the screen: at once when the owner comes back to it (they
// were away, nothing is half typed), otherwise the next time they come back.
const SCRIPT = /src="([^"]*\/assets\/index-[^"]+\.js)"/;
const running = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? '';
let pending = false;
const checkVersion = (returning: boolean) => {
  if (!running || document.visibilityState !== 'visible') return;
  if (pending && returning) return location.reload();
  fetch('/faro/', { cache: 'no-store', credentials: 'same-origin' })
    .then((response) => (response.ok ? response.text() : ''))
    .then((page) => {
      const served = SCRIPT.exec(page)?.[1];
      if (!served || served === running) return;
      if (returning) location.reload();
      else pending = true;
    })
    .catch(() => undefined);
};
document.addEventListener('visibilitychange', () => checkVersion(true));
window.setInterval(() => checkVersion(false), 5 * 60_000);
window.setTimeout(() => checkVersion(false), 20_000);
