import { useState } from 'react';
import type { FormEvent } from 'react';
import { enroll, guessDeviceName, signIn } from './api.ts';
import type { SystemState } from './api.ts';
import { Beacon } from './Beacon.tsx';
import { fill, t } from './i18n.ts';

/** An invite link carries its code in the fragment, which is never sent to any server. */
function codeFromLocation(): string {
  const match = /^#enroll=([0-9A-Za-z-]+)$/.exec(location.hash);
  return match?.[1] ?? '';
}

function describe(error: unknown): string {
  if (error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError')) return t.passkeyCancelled;
  return error instanceof Error ? error.message : String(error);
}

/** The browser's answer when this device already has a key for this Faro. */
function alreadyRegistered(cause: unknown): boolean {
  const e = cause as { name?: string; code?: string; message?: string } | null;
  return e?.name === 'InvalidStateError' || e?.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' || /previously registered/i.test(e?.message ?? '');
}

export function AuthScreen({ state, onDone }: { state: SystemState; onDone: () => void }) {
  const linkCode = codeFromLocation();
  const [mode, setMode] = useState<'signin' | 'enroll'>(!state.claimed || linkCode ? 'enroll' : 'signin');
  const [code, setCode] = useState(linkCode);
  const [deviceName, setDeviceName] = useState(guessDeviceName);
  const [systemName, setSystemName] = useState(state.systemName);
  const [agentName, setAgentName] = useState(state.agentName);
  const [busy, setBusy] = useState(false);
  // The Google callback sends the browser back here with the outcome in the fragment.
  const [error, setError] = useState(location.hash === '#google=denied' ? t.googleDenied : location.hash === '#google=failed' ? t.googleFailed : '');
  const supported = typeof window.PublicKeyCredential !== 'undefined';

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      history.replaceState(null, '', location.pathname);
      onDone();
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setBusy(false);
    }
  };

  const submitEnroll = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      try {
        await enroll({ code, deviceName, ...(state.claimed ? {} : { systemName, agentName }) });
      } catch (cause) {
        // This device already has its key for this Faro (it was added before, or the Faro was
        // recreated with the same data): no new key is needed, it signs in with the one it has.
        if (!alreadyRegistered(cause)) throw cause;
        setMode('signin');
        await signIn();
      }
    });
  };

  return (
    <main className="center-screen">
      <Beacon phase={busy ? 'model' : 'idle'} />
      {mode === 'signin' ? (
        <section className="card auth-card">
          <h1>{t.signInTitle}</h1>
          <p className="muted">{t.signInBody}</p>
          <button className="button primary" disabled={busy || !supported} onClick={() => void run(signIn)}>
            {t.signIn}
          </button>
          {state.google && (
            <a className="button" href="/faro/api/google/start">
              {t.googleSignIn}
            </a>
          )}
          <button className="link" onClick={() => setMode('enroll')}>
            {t.haveCode}
          </button>
        </section>
      ) : (
        <form className="card auth-card" onSubmit={submitEnroll}>
          <h1>{state.claimed ? t.joinTitle : fill(t.welcomeTitle, { system: state.systemName })}</h1>
          <p className="muted">{state.managedBy ? fill(t.managedAccess, { name: state.managedBy }) : state.claimed ? t.joinBody : t.welcomeBody}</p>
          {state.managedBy && state.managedUrl && (
            <a className="button" href={state.managedUrl}>
              {fill(t.managedOpen, { name: state.managedBy })}
            </a>
          )}
          <label>
            <span>{t.code}</span>
            <input
              className="code-input"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              required
            />
          </label>
          {!state.claimed && (
            <>
              <label>
                <span>{t.systemName}</span>
                <input value={systemName} onChange={(e) => setSystemName(e.target.value)} maxLength={40} required />
              </label>
              <label>
                <span>{t.agentName}</span>
                <input value={agentName} onChange={(e) => setAgentName(e.target.value)} maxLength={40} required />
              </label>
            </>
          )}
          <label>
            <span>{t.deviceName}</span>
            <input value={deviceName} onChange={(e) => setDeviceName(e.target.value)} maxLength={40} required />
          </label>
          <button className="button primary" type="submit" disabled={busy || !supported}>
            {t.createPasskey}
          </button>
          {state.claimed && (
            <button className="link" type="button" onClick={() => setMode('signin')}>
              {t.backToSignIn}
            </button>
          )}
        </form>
      )}
      <p className="form-error" role="alert">
        {supported ? error : t.noPasskeySupport}
      </p>
    </main>
  );
}
