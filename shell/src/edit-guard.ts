// Guards for editors and dialogs: nothing written is lost when a save fails, and focus stays where it belongs.

/**
 * Runs a save and reports whether it worked. On success the result is applied; on failure the error
 * is shown and the editor must stay open with what was written, so the same Save can try again.
 */
export function settle<T>(work: Promise<T>, apply: (value: T) => void, fail: (error: unknown) => void): Promise<boolean> {
  return work.then(
    (value) => {
      apply(value);
      return true;
    },
    (error: unknown) => {
      fail(error);
      return false;
    },
  );
}

type NoteLike = { title: string; body?: string };

/** Whether closing this note would throw away something the person wrote. */
export function noteChanged(before: NoteLike | undefined, now: NoteLike): boolean {
  if (!before) return now.title.trim() !== '' || (now.body ?? '').trim() !== '';
  return before.title !== now.title || (before.body ?? '') !== (now.body ?? '');
}

/**
 * Where Tab goes inside a dialog: from the last element back to the first (Shift+Tab the other way),
 * so focus never slips to the screen behind. Returns the index to focus, or -1 to let the browser move.
 */
export function trapTab(count: number, current: number, back: boolean): number {
  if (count === 0) return -1;
  if (current < 0) return back ? count - 1 : 0;
  if (back && current === 0) return count - 1;
  if (!back && current === count - 1) return 0;
  return -1;
}
