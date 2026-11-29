import { useCallback, useEffect, useRef, useState } from 'react';
import { getUpdate } from './api.ts';
import type { UpdateStatus } from './api.ts';

const IDLE_POLL_MS = 30 * 60 * 1000;
const BUSY_POLL_MS = 5000;

/**
 * Knows whether a newer Faro OS exists and follows an update in progress.
 * faro-core restarts during an update, so failed polls are expected; when the
 * installed commit changes from the one this page loaded with, the page reloads
 * to pick up the new interface.
 */
export function useUpdate(enabled = true) {
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const loadedCommit = useRef<string | null>(null);
  const busy = useRef(false);

  const accept = useCallback((next: UpdateStatus) => {
    const commit = next.installed?.commit ?? null;
    if (loadedCommit.current === null) loadedCommit.current = commit;
    else if (commit && commit !== loadedCommit.current) return location.reload();
    busy.current = next.updating;
    setUpdate(next);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let timer: number;
    const tick = () => {
      getUpdate()
        .then(accept)
        .catch(() => undefined)
        .finally(() => {
          timer = window.setTimeout(tick, busy.current ? BUSY_POLL_MS : IDLE_POLL_MS);
        });
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [accept, enabled]);

  /** After the owner starts an update: poll quickly until the new version answers. */
  const follow = useCallback(
    (next: UpdateStatus) => {
      accept(next);
      if (!next.updating) return;
      const poll = window.setInterval(() => {
        getUpdate()
          .then((status) => {
            accept(status);
            if (!status.updating) window.clearInterval(poll);
          })
          .catch(() => undefined);
      }, BUSY_POLL_MS);
    },
    [accept],
  );

  return { update, setUpdate: follow };
}
