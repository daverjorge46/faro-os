/** A phone waiting to be paired with the engine, from one of its two lists. */
export interface Pending {
  /** Which of the engine's lists the request is in: phones pairing as devices or as nodes. */
  kind: 'device' | 'node';
  requestId?: string;
  nodeId: string;
  displayName?: string;
  platform?: string;
  modelIdentifier?: string;
}

/** Requests that come from the same phone: same id, or same name and model. */
export function groupPending(pending: Pending[]): Pending[][] {
  const groups: Pending[][] = [];
  const same = (a: Pending, b: Pending) =>
    a.nodeId === b.nodeId || (!!a.displayName && a.displayName === b.displayName && (a.modelIdentifier ?? '') === (b.modelIdentifier ?? '') && (a.platform ?? '') === (b.platform ?? ''));
  for (const request of pending) {
    const group = groups.find((g) => g.some((other) => same(other, request)));
    if (group) group.push(request);
    else groups.push([request]);
  }
  return groups;
}
