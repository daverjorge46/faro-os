import { useCallback, useEffect, useRef, useState } from 'react';
import { getRoot } from './api.ts';
import type { RootState } from './api.ts';

/** Live view of the agent's requests for root. The server pushes "changed"; we re-read. */
/** `enabled` is false for a member: root requests are the administrator's. */
export function useRoot(enabled = true) {
  const [root, setRoot] = useState<RootState | null>(null);
  const latest = useRef(0);
  const refresh = useCallback(() => {
    // Reads can overlap and finish out of order; only the most recently started one may win,
    // or an older answer would hide a request that arrived in between.
    const ticket = ++latest.current;
    getRoot()
      .then((next) => {
        if (ticket === latest.current) setRoot(next);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    refresh();
    const stream = new EventSource('/faro/api/root/stream');
    stream.onmessage = refresh;
    // EventSource reconnects by itself; a returning tab may have missed events while suspended.
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stream.close();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh, enabled]);

  return { root, setRoot, refresh };
}
