import { useEffect, useRef } from 'react';

/**
 * The phone's back gesture (and the browser's back button) inside Faro: it closes what is open on
 * top, one thing at a time (a file, a menu, a sheet), and when nothing is open it goes to the
 * animated screen. It never leaves the app: only the owner closes it.
 *
 * How: one history entry of our own sits on top. Back takes it away (a `popstate` in this same
 * page), we act, and put it back. Faro Phone's back key goes back in the page's history when it
 * can, so this works there with no change to the app.
 */
type Closer = { close: () => void };

const open: Closer[] = [];
let home: (() => void) | null = null;
let started = false;

function guard(): void {
  try {
    history.pushState({ faroBack: true }, '');
  } catch {
    /* some embedded views refuse it: back then works as the view decides */
  }
}

function start(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  guard();
  window.addEventListener('popstate', () => {
    // The newest thing opened closes first.
    // Keep the handler until its layer unmounts. A cancelled discard still owns Back.
    const top = open.at(-1);
    if (top) top.close();
    else home?.();
    guard();
  });
}

/** While `active`, back closes this (newest first). */
export function useBack(active: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!active) return;
    start();
    const entry: Closer = { close: () => latest.current() };
    open.push(entry);
    return () => {
      const i = open.indexOf(entry);
      if (i >= 0) open.splice(i, 1);
    };
  }, [active]);
}

/** What back does when nothing is open: the app's main screen (the animated one). */
export function useBackHome(go: () => void): void {
  const latest = useRef(go);
  latest.current = go;
  useEffect(() => {
    start();
    home = () => latest.current();
    return () => {
      home = null;
    };
  }, []);
}
