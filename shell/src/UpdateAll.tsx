import { useCallback, useEffect, useRef, useState } from 'react';
import { applyUpdate, checkUpdate, getUpdate } from './api.ts';
import type { UpdateStatus } from './api.ts';
import { Beacon } from './Beacon.tsx';
import { newerVersion } from './FaroPhone.tsx';
import { fill, t } from './i18n.ts';

/**
 * One button updates everything: Faro on the server first (its installer also rebuilds Faro
 * Phone), then, inside Faro Phone, the new app is fetched and handed to Android's installer.
 * A full screen shows each step while it waits. The page reloads during the update (the new
 * interface) and the app restarts after installing, so where it is is kept in localStorage.
 */

interface PhoneBuild {
  state: string;
  apk: boolean;
  version?: string;
}

type Phase = 'server' | 'phone-build' | 'phone-install' | 'done' | 'failed';

interface Flow {
  phase: Phase;
  /** The server's commit when the update started: a different one means it is installed. */
  from?: string | null;
  /** When the current phase began. */
  since: number;
  /** Whether the server update is part of this run (for the steps shown). */
  server: boolean;
  /** Whether the phone step is part of this run. */
  phone: boolean;
  /** The Faro Phone version to install. */
  target?: string;
  sawBuilding?: boolean;
  problem?: string;
}

const KEY = 'faro-update-flow';
const START_EVENT = 'faro-update-start';
const SERVER_LIMIT_MS = 30 * 60_000;
const BUILD_LIMIT_MS = 30 * 60_000;

const phoneApp = () => (window as unknown as { FaroPhone?: { version?(): string } }).FaroPhone;
const appVersion = () => {
  try {
    return phoneApp()?.version?.() || null;
  } catch {
    return null;
  }
};

function readFlow(): Flow | null {
  try {
    const flow = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Flow | null;
    // A run left over for a day is stale: forget it.
    return flow && Date.now() - flow.since < 24 * 3600_000 ? flow : null;
  } catch {
    return null;
  }
}
function saveFlow(flow: Flow | null): void {
  try {
    if (flow) localStorage.setItem(KEY, JSON.stringify(flow));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: the run still goes on while this page is open */
  }
}

async function phoneBuild(): Promise<PhoneBuild | null> {
  try {
    const r = await fetch('/faro/api/phones/app', { cache: 'no-store' });
    if (!r.ok) return null;
    return ((await r.json()) as { build?: PhoneBuild }).build ?? null;
  } catch {
    return null;
  }
}

/** What there is to update now (for the banner and the panel). */
export function useUpdatesAvailable(admin: boolean) {
  const [server, setServer] = useState<UpdateStatus | null>(null);
  const [build, setBuild] = useState<PhoneBuild | null>(null);
  const refresh = useCallback((force = false) => {
    if (!admin) return;
    (force ? checkUpdate() : getUpdate()).then(setServer, () => undefined);
    if (appVersion()) void phoneBuild().then(setBuild);
  }, [admin]);
  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => refresh(), 15 * 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  const installed = appVersion();
  const serverUpdate = !!(server?.available && server.canUpdate && !server.managedBy);
  const phoneUpdate = !!(installed && build?.state === 'ready' && build.apk && build.version && newerVersion(build.version, installed));
  return { server, serverUpdate, phoneUpdate, any: serverUpdate || phoneUpdate, refresh };
}

/** Starts the whole update (from the banner or the panel). */
export function startUpdate(): void {
  window.dispatchEvent(new Event(START_EVENT));
}

/** A thin bar when something can be updated: one button. */
export function UpdateBanner({ admin }: { admin: boolean }) {
  const { any } = useUpdatesAvailable(admin);
  const [hidden, setHidden] = useState(false);
  if (!any || hidden || readFlow()) return null;
  return (
    <div className="update-banner" role="status">
      <span>{t.updateAllAvailable}</span>
      <button type="button" className="update-banner-go" onClick={startUpdate}>
        {t.updateAllButton}
      </button>
      <button type="button" className="update-banner-later" onClick={() => setHidden(true)} aria-label={t.close}>
        ×
      </button>
    </div>
  );
}

/** The full-screen update: mounted once, it follows a run across reloads. */
export function UpdateFlow({ admin, agent }: { admin: boolean; agent: string }) {
  const [flow, setFlowState] = useState<Flow | null>(() => (admin ? readFlow() : null));
  const flowRef = useRef(flow);
  const setFlow = useCallback((next: Flow | null) => {
    flowRef.current = next;
    saveFlow(next);
    setFlowState(next);
  }, []);
  const fail = useCallback((problem: string) => {
    const now = flowRef.current;
    if (now) setFlow({ ...now, phase: 'failed', problem });
  }, [setFlow]);

  // Start: the server first when it has an update, then the phone.
  useEffect(() => {
    if (!admin) return;
    const start = async () => {
      if (flowRef.current && flowRef.current.phase !== 'done' && flowRef.current.phase !== 'failed') return;
      const inApp = !!appVersion();
      const [server, build] = await Promise.all([getUpdate().catch(() => null), inApp ? phoneBuild() : Promise.resolve(null)]);
      // The phone step only where this server makes (or publishes) the app.
      const phoneStep = inApp && !!build && !['none', 'needs-licence', 'unavailable'].includes(build.state);
      if (server?.available && server.canUpdate && !server.managedBy) {
        if (!confirm(fill(t.updateAllConfirm, { agent }))) return;
        setFlow({ phase: 'server', from: server.installed?.commit ?? null, since: Date.now(), server: true, phone: phoneStep });
        try {
          await applyUpdate();
        } catch (e) {
          fail(e instanceof Error ? e.message : String(e));
        }
        return;
      }
      if (phoneStep && build?.version && newerVersion(build.version, appVersion() ?? '0')) {
        setFlow({ phase: 'phone-install', since: Date.now(), server: false, phone: true, target: build.version });
        return;
      }
      setFlow({ phase: 'done', since: Date.now(), server: false, phone: false });
    };
    const onStart = () => void start();
    window.addEventListener(START_EVENT, onStart);
    return () => window.removeEventListener(START_EVENT, onStart);
  }, [admin, agent, fail, setFlow]);

  // Follow the run.
  useEffect(() => {
    if (!flow) return;
    let stop = false;
    let timer = 0;
    const later = (ms: number) => {
      if (!stop) timer = window.setTimeout(tick, ms);
    };
    const tick = async () => {
      const now = flowRef.current;
      if (!now || stop) return;
      const waited = Date.now() - now.since;
      if (now.phase === 'server') {
        // faro-core restarts on the way: failed polls are expected.
        const status = await getUpdate().catch(() => null);
        const moved = status?.installed?.commit && status.installed.commit !== now.from && !status.updating;
        if (moved) {
          setFlow({ ...now, phase: now.phone ? 'phone-build' : 'done', since: Date.now() });
          return later(1000);
        }
        if (waited > SERVER_LIMIT_MS) return fail(t.updateAllServerSlow);
        return later(4000);
      }
      if (now.phase === 'phone-build') {
        const build = await phoneBuild();
        const installed = appVersion();
        if (build?.state === 'building') {
          if (!now.sawBuilding) setFlow({ ...now, sawBuilding: true });
          return later(5000);
        }
        if (build?.state === 'failed' || build?.state === 'stuck') return fail(t.updateAllPhoneFailed);
        if (build?.state === 'ready' && build.version && installed && newerVersion(build.version, installed)) {
          setFlow({ ...now, phase: 'phone-install', since: Date.now(), target: build.version });
          return later(500);
        }
        // Nothing new for the phone (the app did not change): it is already up to date.
        if (build?.state === 'ready' && !now.sawBuilding && waited > 4 * 60_000) {
          setFlow({ ...now, phase: 'done', since: Date.now() });
          return;
        }
        if (waited > BUILD_LIMIT_MS) return fail(t.updateAllPhoneFailed);
        return later(5000);
      }
      if (now.phase === 'phone-install') {
        // Back after installing (the app restarts): the new version is the one running.
        const installed = appVersion();
        if (now.target && installed && !newerVersion(now.target, installed)) {
          setFlow({ ...now, phase: 'done', since: Date.now() });
          return;
        }
        return later(3000);
      }
    };
    void tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [flow?.phase, fail, setFlow]); // eslint-disable-line react-hooks/exhaustive-deps

  // The new app is fetched once, by itself, when that step begins: Android then asks to install.
  const fetched = useRef(false);
  useEffect(() => {
    if (flow?.phase !== 'phone-install' || fetched.current) return;
    fetched.current = true;
    window.setTimeout(() => location.assign('/faro/api/phones/app/apk'), 800);
  }, [flow?.phase]);

  // All done: it closes by itself shortly after.
  useEffect(() => {
    if (flow?.phase !== 'done') return;
    const timer = window.setTimeout(() => setFlow(null), 5000);
    return () => window.clearTimeout(timer);
  }, [flow?.phase, setFlow]);

  if (!flow) return null;
  const order: Phase[] = ['server', 'phone-build', 'phone-install', 'done'];
  const at = flow.phase === 'failed' ? -1 : order.indexOf(flow.phase);
  const steps: Array<{ phase: Phase; label: string }> = [
    ...(flow.server ? [{ phase: 'server' as Phase, label: t.updateAllStepServer }] : []),
    ...(flow.phone ? [
      { phase: 'phone-build' as Phase, label: t.updateAllStepBuild },
      { phase: 'phone-install' as Phase, label: t.updateAllStepInstall },
    ] : []),
  ];
  const title =
    flow.phase === 'done' ? t.updateAllDone : flow.phase === 'failed' ? t.updateAllFailed : flow.phase === 'phone-install' ? t.updateAllInstallTitle : t.updateAllWorking;
  return (
    <div className="update-flow" role="dialog" aria-modal="true" aria-live="polite" aria-label={title}>
      <div className="update-flow-card">
        {flow.phase === 'done' ? <div className="update-flow-ok" aria-hidden="true">✓</div> : <Beacon phase={flow.phase === 'failed' ? 'idle' : 'preparing'} />}
        <h2>{title}</h2>
        {flow.phase !== 'done' && flow.phase !== 'failed' && <p className="muted">{flow.phase === 'phone-install' ? t.updateAllInstallHint : t.updateAllWait}</p>}
        {flow.phase === 'failed' && <p className="warning">{flow.problem}</p>}
        {steps.length > 0 && (
          <ol className="update-flow-steps">
            {steps.map((step) => {
              const i = order.indexOf(step.phase);
              const state = flow.phase === 'done' || (at >= 0 && i < at) ? 'done' : i === at ? 'now' : 'next';
              return (
                <li key={step.phase} className={state}>
                  <span aria-hidden="true">{state === 'done' ? '✓' : state === 'now' ? '•' : ''}</span>
                  {step.label}
                </li>
              );
            })}
          </ol>
        )}
        {flow.phase === 'phone-install' && (
          <a className="button primary" href="/faro/api/phones/app/apk" download="faro-phone.apk">
            {fill(t.updateAllInstallButton, { version: flow.target ?? '' })}
          </a>
        )}
        {(flow.phase === 'done' || flow.phase === 'failed' || flow.phase === 'phone-install') && (
          <button type="button" className="button quiet" onClick={() => setFlow(null)}>
            {t.close}
          </button>
        )}
      </div>
    </div>
  );
}
