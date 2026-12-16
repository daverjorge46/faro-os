/**
 * A link to one file in the agent's workspace that works right now.
 *
 * Older engines hand out a download link (sessions.files.download). The engine in current
 * installations (2026.11.x) no longer has it, so the file is read through sessions.files.get
 * instead (text, and pictures up to 256 KB) and shown from memory. Larger files of other kinds
 * cannot be opened from the app on those engines.
 */

interface Source {
  request<T>(method: string, params?: unknown, timeoutMs?: number): Promise<T>;
  sessionKey(): string;
}

interface Got {
  file?: { content?: string; contentEncoding?: string; mimeType?: string; previewKind?: string; missing?: boolean };
}

let noDownload = false;

export function bytesOf(content: string, encoding: string): Uint8Array {
  if (encoding === 'base64') return Uint8Array.from(atob(content), (c) => c.charCodeAt(0));
  return new TextEncoder().encode(content);
}

export async function fileLink(source: Source, path: string): Promise<string> {
  const sessionKey = source.sessionKey();
  if (!noDownload) {
    try {
      const file = await source.request<{ url?: string }>('sessions.files.download', { sessionKey, path });
      if (file.url) return file.url;
    } catch (e) {
      // An engine without the method says so; any other failure is tried the other way too.
      if (/unknown method|not found|unsupported|invalid/i.test(String((e as Error)?.message ?? e))) noDownload = true;
    }
  }
  const got = await source.request<Got>('sessions.files.get', { sessionKey, path });
  const file = got.file;
  if (!file || file.missing || file.content === undefined || !file.contentEncoding) throw new Error('This file cannot be opened here');
  const body = bytesOf(file.content, file.contentEncoding);
  const type = file.mimeType || (file.contentEncoding === 'utf8' ? 'text/plain' : 'application/octet-stream');
  return URL.createObjectURL(new Blob([body as BlobPart], { type }));
}
