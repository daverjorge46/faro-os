import { ManagedNotice } from './ManagedNotice.tsx';
import { useCallback, useEffect, useState } from 'react';
import { UpdateFlow } from './UpdateAll.tsx';
import { getState, logout } from './api.ts';
import type { SystemState } from './api.ts';
import { AuthScreen } from './Auth.tsx';
import { Beacon } from './Beacon.tsx';
import { Chat } from './Chat.tsx';
import { lang, t } from './i18n.ts';
import { Panel } from './Panel.tsx';
import type { PanelSection } from './Panel.tsx';
import { RootApproval } from './RootApproval.tsx';
import { useRoot } from './useRoot.ts';
import { useUpdate } from './useUpdate.ts';

/** Faro's chat with the agent: where a signed-in person lands and works. */
const AGENT_HOME = '/faro/';

/**
 * Faro's own pages: the passkey door, and the system settings that belong to
 * the machine rather than to the agent (devices, administrator access, updates).
 * Everything else is the agent's interface, served by the engine.
 */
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
  // Signed in: straight to the agent.
  if (!state.authenticated) return <AuthScreen state={state} onDone={() => location.assign(AGENT_HOME)} />;
  return <Control state={state} onStateChange={setState} onSignedOut={refresh} />;
}

function Control({ state, onStateChange, onSignedOut }: { state: SystemState; onStateChange: (next: SystemState) => void; onSignedOut: () => void }) {
  const { root, setRoot, refresh: refreshRoot } = useRoot(state.admin);
  const { update, setUpdate } = useUpdate(state.admin);
  const requested = new URLSearchParams(location.search).get('section');
  // Members use the single box (their own thread with the agent); the agent's chat is the owner's.
  const section = (requested ?? (state.admin ? 'menu' : 'ask')) as PanelSection;
  if (!requested && state.admin) {
    return (
      <>
        <Chat state={state} onStateChange={onStateChange} pendingApprovals={root?.pending.length ?? 0} />
        {state.managedNotice && <ManagedNotice notice={state.managedNotice} />}
        <UpdateFlow admin={state.admin} agent={state.agentName} />
        <RootApproval requests={root?.pending ?? []} agentName={state.agentName} onAnswered={refreshRoot} />
      </>
    );
  }
  return (
    <main className="center-screen">
      <Beacon />
      <Panel
        initialSection={section}
        state={state}
        root={root}
        update={update}
        onRootChange={setRoot}
        onUpdateChange={setUpdate}
        onStateChange={onStateChange}
        onClose={() => location.assign(`${AGENT_HOME}?companion=1`)}
        onSignOut={() => void logout().finally(onSignedOut)}
      />
      <RootApproval requests={root?.pending ?? []} agentName={state.agentName} onAnswered={refreshRoot} />
      <UpdateFlow admin={state.admin} agent={state.agentName} />
    </main>
  );
}
