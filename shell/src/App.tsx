import { useCallback, useEffect, useState } from 'react';
import { getState } from './api.ts';
import type { SystemState } from './api.ts';
import { AuthScreen } from './Auth.tsx';
import { Beacon } from './Beacon.tsx';
import { Home } from './Home.tsx';
import { lang, t } from './i18n.ts';

export function App() {
  const [state, setState] = useState<SystemState | null>(null);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(() => {
    setFailed(false);
    getState()
      .then(setState)
      .catch(() => setFailed(true));
  }, []);

  useEffect(refresh, [refresh]);
  useEffect(() => {
    document.documentElement.lang = lang;
    if (state) document.title = state.systemName;
  }, [state]);

  if (!state) {
    return (
      <main className="center-screen">
        <Beacon phase={failed ? 'idle' : 'preparing'} />
        {failed ? (
          <button className="button" onClick={refresh}>
            {t.retry}
          </button>
        ) : (
          <p className="muted">{t.loading}</p>
        )}
      </main>
    );
  }
  if (!state.authenticated) return <AuthScreen state={state} onDone={refresh} />;
  return <Home state={state} onStateChange={setState} onSignedOut={refresh} />;
}
