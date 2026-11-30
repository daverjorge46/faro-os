import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { kindOf, nameOf } from './chat-files.ts';
import type { Media } from './chat-state.ts';
import { t } from './i18n.ts';

/** How a file card reaches the engine: the chat's own live channel and conversation. */
export interface FileSource {
  request<T>(method: string, params?: unknown, timeoutMs?: number): Promise<T>;
  sessionKey(): string;
}

export const FileSourceContext = createContext<FileSource | null>(null);

interface Download {
  url: string;
  filename?: string;
}

/**
 * One file the agent made, shown where it is mentioned: pictures, sound and
 * film play in place; documents open in a tab. The engine hands out a link
 * that lasts a few minutes, so a fresh one is asked for when one is needed.
 * A path that is not a file in the agent's workspace shows nothing.
 */
function FileCard({ path }: { path: string }) {
  const source = useContext(FileSourceContext);
  const [url, setUrl] = useState('');
  const [missing, setMissing] = useState(false);
  const retried = useRef(false);
  const kind = kindOf(path);
  const name = nameOf(path);

  const fetchUrl = useCallback(async (): Promise<string> => {
    if (!source) throw new Error('offline');
    const file = await source.request<Download>('sessions.files.download', { sessionKey: source.sessionKey(), path });
    if (!file.url) throw new Error('no link');
    return file.url;
  }, [source, path]);

  useEffect(() => {
    let live = true;
    fetchUrl()
      .then((next) => live && setUrl(next))
      .catch(() => live && setMissing(true));
    return () => {
      live = false;
    };
  }, [fetchUrl]);

  // A link that ran out while the page stayed open: ask once more.
  const renew = () => {
    if (retried.current) return;
    retried.current = true;
    fetchUrl()
      .then(setUrl)
      .catch(() => setMissing(true));
  };
  // The engine serves every file as a download; a fresh link is asked for, since the first may have run out.
  const open = () => {
    fetchUrl()
      .then((fresh) => {
        const link = document.createElement('a');
        link.href = fresh;
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
      })
      .catch(() => setMissing(true));
  };

  if (missing || !url) return null;
  if (kind === 'image') {
    return (
      <button type="button" className="chat-media image" onClick={open} aria-label={name}>
        <img src={url} alt={name} loading="lazy" onError={renew} />
      </button>
    );
  }
  if (kind === 'audio') return <audio className="chat-media" controls preload="metadata" src={url} onError={renew} aria-label={name} />;
  if (kind === 'video') return <video className="chat-media" controls playsInline preload="metadata" src={url} onError={renew} aria-label={name} />;
  return (
    <button type="button" className="chat-doc" onClick={open}>
      <span className="chat-doc-kind">{(/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? 'file').toUpperCase()}</span>
      <span className="chat-doc-name">{name}</span>
      <span className="chat-doc-open">{t.chatOpenFile}</span>
    </button>
  );
}

/** A file the engine already keeps for this answer: its link lasts, so it is used as it is. */
function MediaCard({ media }: { media: Media }) {
  const kind = media.mime.startsWith('image/') ? 'image' : media.mime.startsWith('audio/') ? 'audio' : media.mime.startsWith('video/') ? 'video' : kindOf(media.name);
  if (kind === 'image') {
    return (
      <a className="chat-media image" href={media.url} target="_blank" rel="noreferrer">
        <img src={media.url} alt={media.name} loading="lazy" />
      </a>
    );
  }
  if (kind === 'audio') return <audio className="chat-media" controls preload="metadata" src={media.url} aria-label={media.name} />;
  if (kind === 'video') return <video className="chat-media" controls playsInline preload="metadata" src={media.url} aria-label={media.name} />;
  return (
    <a className="chat-doc" href={media.url} target="_blank" rel="noreferrer">
      <span className="chat-doc-kind">{(/\.([a-z0-9]+)$/i.exec(media.name)?.[1] ?? 'file').toUpperCase()}</span>
      <span className="chat-doc-name">{media.name}</span>
      <span className="chat-doc-open">{t.chatViewFile}</span>
    </a>
  );
}

export function FileCards({ paths, media = [] }: { paths: string[]; media?: Media[] }) {
  // What the engine delivered is shown from its own link; a path naming the same file is not shown twice.
  const rest = paths.filter((path) => !media.some((m) => m.name === nameOf(path)));
  if (rest.length === 0 && media.length === 0) return null;
  return (
    <div className="chat-produced">
      {media.map((m) => (
        <MediaCard key={m.url} media={m} />
      ))}
      {rest.map((path) => (
        <FileCard key={path} path={path} />
      ))}
    </div>
  );
}
