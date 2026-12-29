import { useEffect, useRef, type RefObject } from 'react';
import { trapTab } from './edit-guard.ts';

/**
 * Layers on top of each other (a sheet, a viewer, the menu, an approval): a key acts on the top one
 * only. Escape closes the newest layer and nothing under it; a layer that must be answered (an
 * administrator approval) takes Escape and does nothing with it.
 */
type Layer = { escape: (() => void) | null; at: number };

const layers: Layer[] = [];
let order = 0;
let listening = false;

/** Which layer Escape is for: the newest one. Exposed for tests. */
export function topLayer<T extends { at: number }>(list: T[]): T | undefined {
  return list.reduce<T | undefined>((top, layer) => (!top || layer.at > top.at ? layer : top), undefined);
}

function listen(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const top = topLayer(layers);
    if (!top) return;
    event.preventDefault();
    top.escape?.();
  });
}

/** While `active`, this is a layer: Escape closes it if it is on top. `close` null: Escape is held, not used. */
export function useLayer(active: boolean, close: (() => void) | null): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!active) return;
    listen();
    const layer: Layer = { escape: () => latest.current?.(), at: ++order };
    if (latest.current === null) layer.escape = null;
    layers.push(layer);
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [active]);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps the keyboard inside an open layer: focus goes in when it opens, Tab and Shift+Tab wrap
 * inside, and focus goes back where it was (if that is still on screen) when it closes.
 */
export function useFocusTrap(box: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const root = box.current;
    if (!active || !root) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!root.contains(document.activeElement)) (root.querySelector<HTMLElement>(FOCUSABLE) ?? root).focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
      const next = trapTab(items.length, items.indexOf(document.activeElement as HTMLElement), event.shiftKey);
      if (next >= 0) {
        event.preventDefault();
        items[next]?.focus();
      }
    };
    root.addEventListener('keydown', onKey);
    return () => {
      root.removeEventListener('keydown', onKey);
      if (before && before.isConnected && before.offsetParent !== null) before.focus();
    };
  }, [box, active]);
}
