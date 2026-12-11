import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { applyPrefs } from './prefs.ts';
import { syncAppLanguage, t } from './i18n.ts';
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

// After Faro is updated on the server, an app left open still runs the old version. When it comes
// back to the screen (or every few minutes), it compares its own script with the server's page and
// offers the new version with one tap.
const SCRIPT = /src="([^"]*\/assets\/index-[^"]+\.js)"/;
const running = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? '';
let offered = false;
const checkVersion = () => {
  if (!running || offered || document.visibilityState !== 'visible') return;
  fetch('/faro/', { cache: 'no-store', credentials: 'same-origin' })
    .then((response) => (response.ok ? response.text() : ''))
    .then((page) => {
      const served = SCRIPT.exec(page)?.[1];
      if (!served || served === running || offered) return;
      offered = true;
      const bar = document.createElement('button');
      bar.type = 'button';
      bar.className = 'new-version';
      bar.textContent = t.newVersion;
      bar.onclick = () => location.reload();
      document.body.append(bar);
    })
    .catch(() => undefined);
};
document.addEventListener('visibilitychange', checkVersion);
window.setInterval(checkVersion, 5 * 60_000);
window.setTimeout(checkVersion, 20_000);
