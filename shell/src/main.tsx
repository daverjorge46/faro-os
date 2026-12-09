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
