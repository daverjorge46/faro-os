/**
 * A notice from the host that runs this Faro (YoYoClaw): "your trial ends in 2 days", with a
 * button to its own page. Set and cleared by the host with `faro notice`, shown on top of every
 * view to the owner. Plain text only; the button only opens an https page.
 */
export interface ManagedNotice {
  level: 'info' | 'warning';
  title: string;
  body: string;
  actionLabel?: string;
  actionUrl?: string;
}

const META = 'managed_notice';

export function parseManagedNotice(raw: string): ManagedNotice {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const text = (key: string, max: number) => (typeof data[key] === 'string' ? (data[key] as string).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
  const title = text('title', 120);
  if (!title) throw new Error('A notice needs a title');
  const notice: ManagedNotice = { level: data.level === 'warning' ? 'warning' : 'info', title, body: text('body', 400) };
  const url = text('actionUrl', 300);
  if (url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') throw new Error('The button opens https pages only');
    notice.actionUrl = parsed.toString();
    notice.actionLabel = text('actionLabel', 40) || 'Open';
  }
  return notice;
}

interface MetaStore {
  getMeta(key: string): string | undefined;
  setMeta(key: string, value: string): void;
  deleteMeta(key: string): void;
}

export function readManagedNotice(store: MetaStore): ManagedNotice | null {
  const raw = store.getMeta(META);
  if (!raw) return null;
  try {
    return parseManagedNotice(raw);
  } catch {
    return null;
  }
}

export function writeManagedNotice(store: MetaStore, notice: ManagedNotice | null): void {
  if (notice) store.setMeta(META, JSON.stringify(notice));
  else store.deleteMeta(META);
}
