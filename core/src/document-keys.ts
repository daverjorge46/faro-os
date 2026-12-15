import type { Store } from './store.ts';

/**
 * The fingerprint key that opens the documents on a phone signed in with Google.
 *
 * A passkey device already proves who it is; a Google sign-in does not reach the documents by
 * itself. Inside Faro Phone (and only there: the key's origin is the app's signing key) the owner
 * can turn on a key for the documents. It opens the documents and nothing else: it cannot sign
 * in, and it is not one of the devices in Settings. One phone holds it; a new one replaces it.
 */
export interface DocumentKey {
  id: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  addedAt: number;
}

const META = 'document_key';

export class DocumentKeys {
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  get(): DocumentKey | undefined {
    try {
      const raw = JSON.parse(this.store.getMeta(META) ?? 'null') as Record<string, unknown> | null;
      if (!raw || typeof raw.id !== 'string' || typeof raw.publicKey !== 'string') return undefined;
      return {
        id: raw.id,
        publicKey: new Uint8Array(Buffer.from(raw.publicKey, 'base64url')),
        counter: Number(raw.counter) || 0,
        transports: Array.isArray(raw.transports) ? raw.transports.filter((t): t is string => typeof t === 'string') : [],
        addedAt: Number(raw.addedAt) || 0,
      };
    } catch {
      return undefined;
    }
  }

  find(id: string): DocumentKey | undefined {
    const key = this.get();
    return key && key.id === id ? key : undefined;
  }

  set(key: Omit<DocumentKey, 'addedAt'>): void {
    this.store.setMeta(
      META,
      JSON.stringify({ id: key.id, publicKey: Buffer.from(key.publicKey).toString('base64url'), counter: key.counter, transports: key.transports, addedAt: Date.now() }),
    );
  }

  touch(id: string, counter: number): void {
    const key = this.find(id);
    if (key) this.set({ ...key, counter });
  }

  remove(): void {
    this.store.deleteMeta(META);
  }
}
