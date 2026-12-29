// What is being written belongs to its conversation: text, quote and attachments are kept per
// conversation, in memory only (nothing private is stored on the device), and come back with it.

export type Draft<Q, F> = { text: string; quote: Q | null; files: F[] };

/** One name per conversation: "main", "agent:main:main" and "" are the same conversation. */
export function draftKey(sessionKey: string): string {
  const key = sessionKey || 'main';
  return /^agent:[^:]+:(.+)$/.exec(key)?.[1] ?? key;
}

export class DraftBook<Q, F> {
  private drafts = new Map<string, Draft<Q, F>>();

  /** Keeps what is on screen for the conversation being left; an empty draft leaves nothing behind. */
  keep(sessionKey: string, draft: Draft<Q, F>): void {
    const key = draftKey(sessionKey);
    if (!draft.text.trim() && !draft.quote && draft.files.length === 0) this.drafts.delete(key);
    else this.drafts.set(key, { text: draft.text, quote: draft.quote, files: [...draft.files] });
  }

  /** What was being written in the conversation being opened (empty if nothing). */
  take(sessionKey: string): Draft<Q, F> {
    const key = draftKey(sessionKey);
    const found = this.drafts.get(key);
    this.drafts.delete(key);
    return found ?? { text: '', quote: null, files: [] };
  }

  clear(): void {
    this.drafts.clear();
  }
}
