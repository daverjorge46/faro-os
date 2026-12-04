/**
 * A JSON array kept in the agent's workspace, which both the owner (here) and
 * the agent (with its file tools) change. The engine only takes a change made
 * to the file as it was read, so a change that crosses one from the agent is
 * read again and applied again.
 */

type Request = <T>(method: string, params?: unknown, timeoutMs?: number) => Promise<T>;

interface FileResult {
  file?: { content?: string; hash?: string; missing?: boolean };
}

export async function readList<T>(request: Request, sessionKey: string, path: string): Promise<{ items: T[]; hash: string }> {
  let result: FileResult;
  try {
    result = await request<FileResult>('sessions.files.get', { sessionKey, path });
  } catch (error) {
    // Not written yet (nothing added so far): an empty list, created on the first change.
    if (error instanceof Error && /not found|missing|ENOENT/i.test(error.message)) return { items: [], hash: '' };
    throw error;
  }
  if (result.file?.missing) return { items: [], hash: '' };
  const content = result.file?.content ?? '[]';
  let items: unknown = [];
  try {
    items = JSON.parse(content);
  } catch {
    throw new Error(`${path} is not valid JSON`);
  }
  return { items: Array.isArray(items) ? (items as T[]) : [], hash: result.file?.hash ?? '' };
}

export async function changeList<T>(request: Request, sessionKey: string, path: string, change: (items: T[]) => T[]): Promise<T[]> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { items, hash } = await readList<T>(request, sessionKey, path);
    const next = change(items);
    try {
      await request('sessions.files.set', { sessionKey, path, content: `${JSON.stringify(next, null, 2)}\n`, ...(hash ? { expectedHash: hash } : {}) });
      return next;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
  return [];
}

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
