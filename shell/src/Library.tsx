import { useContext, useEffect, useRef, useState } from 'react';
import { fileLink } from './file-link.ts';
import { isText, kindOf, mediaKind, nameOf } from './chat-files.ts';
import { FileSourceContext } from './ChatFiles.tsx';
import { fill, t, lang, errorText } from './i18n.ts';
import { ViewerContext } from './Viewer.tsx';

interface Entry {
  path: string;
  name: string;
  kind: 'file' | 'directory';
  size?: number;
  updatedAtMs?: number;
}

interface Listing {
  browser?: { path?: string; parentPath?: string; entries?: Entry[] };
}

function sizeOf(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function dayOf(at?: number): string {
  return at ? new Date(at).toLocaleDateString(lang, { day: 'numeric', month: 'short' }) : '';
}

/**
 * The agent's core files, at the top of its workspace: who it is, how it works, what it
 * remembers and knows how to do. They are read and edited here, never deleted.
 */
const CORE_FILES = ['SOUL.md', 'IDENTITY.md', 'USER.md', 'AGENTS.md', 'MEMORY.md', 'SKILLS.md', 'TOOLS.md', 'HEARTBEAT.md', 'DREAMS.md', 'BOOTSTRAP.md'];
const isCore = (entry: Entry) => entry.kind === 'file' && !entry.path.includes('/') && CORE_FILES.includes(entry.name);
const coreRank = (entry: Entry) => (isCore(entry) ? CORE_FILES.indexOf(entry.name) : CORE_FILES.length);

/** The engine's own folders and version control: nothing the owner made or asked for. */
const hidden = (entry: Entry) => entry.name.startsWith('.');

/** One picture in the grid. Its link is asked for when the tile is drawn, and lasts long enough to load it. */
function Thumb({ entry, onOpen, selecting, selected, onHold }: { entry: Entry; onOpen: () => void; selecting: boolean; selected: boolean; onHold: () => void }) {
  const source = useContext(FileSourceContext);
  const [url, setUrl] = useState('');
  const [tries, setTries] = useState(0);
  const [seen, setSeen] = useState(false);
  const tile = useRef<HTMLButtonElement | null>(null);
  const kind = mediaKind(entry.path);
  // Only the tiles on screen ask for their file (a link lasts a few minutes: one asked too early
  // would have expired by the time the tile is scrolled to).
  useEffect(() => {
    const node = tile.current;
    if (!node || seen) return;
    if (typeof IntersectionObserver === 'undefined') return setSeen(true);
    const watch = new IntersectionObserver((seenNow) => seenNow.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '300px' });
    watch.observe(node);
    return () => watch.disconnect();
  }, [seen]);
  useEffect(() => {
    if ((kind !== 'image' && kind !== 'video') || !source || !seen || tries > 2) return;
    let live = true;
    fileLink(source, entry.path)
      .then((link) => live && setUrl(link))
      .catch(() => live && window.setTimeout(() => live && setTries((n) => n + 1), 1500));
    return () => {
      live = false;
    };
  }, [source, entry.path, kind, seen, tries]);
  // A picture that did not load (an expired link, a dropped connection): asked again, twice at most.
  const retry = () => {
    setUrl('');
    setTries((n) => n + 1);
  };
  // Holding a tile starts choosing several, as in a phone's gallery.
  const hold = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const press = () => {
    held.current = false;
    hold.current = window.setTimeout(() => {
      held.current = true;
      navigator.vibrate?.(30);
      onHold();
    }, 500);
  };
  const release = () => window.clearTimeout(hold.current);
  return (
    <button
      ref={tile}
      type="button"
      className={`lib-tile ${kind ?? ''}${selecting ? ' choosing' : ''}${selected ? ' chosen' : ''}`}
      onClick={() => (held.current ? (held.current = false) : onOpen())}
      onPointerDown={press}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={entry.name}
      aria-pressed={selecting ? selected : undefined}
      title={entry.name}
    >
      {selecting && <span className="lib-check" aria-hidden="true">{selected ? '✓' : ''}</span>}
      {kind === 'image' && url && <img src={url} alt="" decoding="async" onError={retry} />}
      {/* A film shows its first moment, as in a phone's gallery. */}
      {kind === 'video' && url && <video src={`${url}#t=0.5`} muted playsInline preload="metadata" onError={retry} />}
      {kind === 'video' && <span className="lib-play" aria-hidden="true" />}
      {kind === 'audio' && <span className="lib-note" aria-hidden="true">♪</span>}
      {kind === 'audio' && <span className="lib-tile-name">{entry.name}</span>}
    </button>
  );
}

/**
 * What the agent has made and been given: its workspace, as files to walk
 * through and as a wall of pictures, sound and film.
 */
export function Library({ agent }: { agent: string }) {
  const source = useContext(FileSourceContext);
  const view = useContext(ViewerContext);
  const [tab, setTab] = useState<'files' | 'media' | 'skills'>('files');
  // The skills Faro gives the agent (read here; the owner's own are in Files → skills).
  const [skills, setSkills] = useState<Array<{ name: string; description: string }> | null>(null);
  useEffect(() => {
    if (tab !== 'skills' || skills) return;
    fetch('/faro/api/agent-skills')
      .then((r) => (r.ok ? (r.json() as Promise<{ skills?: Array<{ name: string; description: string }> }>) : Promise.reject(new Error(String(r.status)))))
      .then((r) => setSkills(r.skills ?? []))
      .catch((e: unknown) => setError(errorText(e)));
  }, [tab, skills]);
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [media, setMedia] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');

  const list = (at: string) => {
    if (!source) return Promise.reject(new Error('offline'));
    return source.request<Listing>('sessions.files.list', { sessionKey: source.sessionKey(), path: at }).then((result) => (result.browser?.entries ?? []).filter((e) => !hidden(e)));
  };

  useEffect(() => {
    if (tab !== 'files') return;
    let live = true;
    setEntries(null);
    setError('');
    list(path)
      .then(
        (found) =>
          live &&
          setEntries(
            found.sort(
              (a, b) =>
                coreRank(a) - coreRank(b) ||
                Number(b.name === 'skills') - Number(a.name === 'skills') ||
                Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
                (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0),
            ),
          ),
      )
      .catch((e: unknown) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [tab, path]);

  // Pictures, sound and film, wherever in the workspace they are. A walk with a limit: a workspace can be large.
  useEffect(() => {
    if (tab !== 'media' || media) return;
    let live = true;
    void (async () => {
      const found: Entry[] = [];
      const queue: Array<{ at: string; depth: number }> = [{ at: '', depth: 0 }];
      let calls = 0;
      while (queue.length > 0 && calls < 40 && found.length < 200) {
        const { at, depth } = queue.shift()!;
        calls += 1;
        let here: Entry[] = [];
        try {
          here = await list(at);
        } catch {
          continue;
        }
        for (const entry of here) {
          if (entry.kind === 'directory') {
            if (depth < 3 && entry.name !== 'node_modules') queue.push({ at: entry.path, depth: depth + 1 });
          } else if (mediaKind(entry.path)) found.push(entry);
        }
      }
      if (live) setMedia(found.sort((a, b) => (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0)).slice(0, 120));
    })();
    return () => {
      live = false;
    };
  }, [tab, media]);

  // Moved to a trash on the server that keeps 30 days, not erased.
  const remove = async (entry: Entry) => {
    const response = await fetch('/faro/api/files/trash', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: entry.path }) });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(body.error ?? String(response.status));
    setEntries((list) => list?.filter((e) => e.path !== entry.path) ?? null);
    setMedia((list) => list?.filter((e) => e.path !== entry.path) ?? null);
  };
  const removeRow = (entry: Entry) => {
    if (!confirm(fill(t.libDeleteConfirm, { name: entry.name }))) return;
    remove(entry).catch((e: unknown) => setError(errorText(e)));
  };
  const open = (entry: Entry) => {
    if (!source) return;
    view({
      remove: isCore(entry) ? undefined : () => remove(entry),
      save: isText(entry.path)
        ? async (content: string) => {
            // The engine saves over a version it names by its hash.
            const sessionKey = source.sessionKey();
            const now = await source.request<{ file?: { hash?: string } }>('sessions.files.get', { sessionKey, path: entry.path });
            if (!now.file?.hash) throw new Error(t.viewerSaveFailed);
            await source.request('sessions.files.set', { sessionKey, path: entry.path, content, expectedHash: now.file.hash });
            setEntries((list) => list?.map((e) => (e.path === entry.path ? { ...e, size: new Blob([content]).size, updatedAtMs: Date.now() } : e)) ?? null);
          }
        : undefined,
      name: entry.name,
      mime: isText(entry.path) ? 'text/plain' : '',
      url: () => fileLink(source, entry.path),
    });
  };
  const crumbs = path ? path.split('/') : [];

  // Choosing several pictures, songs or films, to move them to the trash at once.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const toggle = (entry: Entry) =>
    setSelected((now) => {
      const next = new Set(now);
      if (next.has(entry.path)) next.delete(entry.path);
      else next.add(entry.path);
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };
  const allChosen = !!media?.length && media.every((e) => selected.has(e.path));
  const removeChosen = async () => {
    const chosen = (media ?? []).filter((e) => selected.has(e.path));
    if (!chosen.length || !confirm(fill(t.libDeleteMany, { count: String(chosen.length) }))) return;
    setDeleting(true);
    setError('');
    // All at once: one request to the server, which moves them all to the trash in one go.
    let failed = chosen.length;
    try {
      const response = await fetch('/faro/api/files/trash', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: chosen.map((e) => e.path) }) });
      const body = (await response.json().catch(() => ({}))) as { failed?: Array<{ path: string }>; error?: string };
      if (!response.ok) throw new Error(body.error ?? String(response.status));
      const left = new Set((body.failed ?? []).map((f) => f.path));
      failed = left.size;
      setEntries((list) => list?.filter((e) => !selected.has(e.path) || left.has(e.path)) ?? null);
      setMedia((list) => list?.filter((e) => !selected.has(e.path) || left.has(e.path)) ?? null);
    } catch (e: unknown) {
      setError(errorText(e));
    }
    setDeleting(false);
    if (failed) setError(fill(t.libDeleteFailed, { count: String(failed) }));
    stopSelecting();
  };

  return (
    <section className="pane">
      <header className="pane-head">
        <h2>{t.libTitle}</h2>
        <p className="muted small">{fill(t.libIntro, { agent })}</p>
        <div className="pane-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'files'} className={tab === 'files' ? 'on' : ''} onClick={() => setTab('files')}>
            {t.libFiles}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'media'} className={tab === 'media' ? 'on' : ''} onClick={() => setTab('media')}>
            {t.libMedia}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'skills'} className={tab === 'skills' ? 'on' : ''} onClick={() => setTab('skills')}>
            {t.libSkills}
          </button>
          {/* The owner's sealed documents open over everything, after the fingerprint. */}
          <button type="button" role="tab" aria-selected={false} onClick={() => (location.hash = '#documents')}>
            🔒 {t.docsTitle}
          </button>
        </div>
      </header>
      <div className="pane-body">
        {error && <p className="conv-error">{error}</p>}
        {tab === 'files' && (
          <>
            <nav className="lib-crumbs" aria-label={t.libFiles}>
              <button type="button" onClick={() => setPath('')}>
                {t.libRoot}
              </button>
              {crumbs.map((part, index) => (
                <button key={index} type="button" onClick={() => setPath(crumbs.slice(0, index + 1).join('/'))}>
                  / {part}
                </button>
              ))}
            </nav>
            {entries === null && !error && <p className="muted">{t.loading}</p>}
            {entries?.length === 0 && <p className="muted">{t.libEmpty}</p>}
            <ul className="lib-list">
              {entries?.map((entry) => (
                <li key={entry.path}>
                  <button type="button" onClick={() => (entry.kind === 'directory' ? setPath(entry.path) : open(entry))}>
                    <span className={`lib-kind ${entry.kind === 'directory' ? 'folder' : kindOf(entry.path)}`}>{entry.kind === 'directory' ? '▸' : (/\.([a-z0-9]+)$/i.exec(entry.name)?.[1] ?? '·').slice(0, 4).toUpperCase()}</span>
                    <span className="lib-name">
                      <strong>{nameOf(entry.path)}</strong>
                      <span className="muted small">{[entry.kind === 'directory' ? t.libFolder : sizeOf(entry.size), dayOf(entry.updatedAtMs)].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                  {isCore(entry) && (
                    <span className="lib-core" title={t.libCore} aria-label={t.libCore}>
                      {t.libCoreTag}
                    </span>
                  )}
                  {entry.kind !== 'directory' && !isCore(entry) && (
                    <button type="button" className="lib-delete" onClick={() => removeRow(entry)} aria-label={fill(t.libDeleteNamed, { name: entry.name })} title={t.libDelete}>
                      🗑
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === 'skills' && (
          <>
            <p className="muted small">{fill(t.libSkillsIntro, { agent })}</p>
            {skills === null && !error && <p className="muted">{t.loading}</p>}
            {skills?.length === 0 && <p className="muted">{t.libEmpty}</p>}
            <ul className="lib-list">
              {skills?.map((skill) => (
                <li key={skill.name}>
                  <button type="button" onClick={() => view({ name: `${skill.name}.md`, mime: 'text/markdown', url: () => Promise.resolve(`/faro/api/agent-skills/${encodeURIComponent(skill.name)}`) })}>
                    <span className="lib-kind doc">SKILL</span>
                    <span className="lib-name">
                      <strong>{skill.name}</strong>
                      <span className="muted small">{skill.description}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === 'media' && (
          <>
            {media === null && <p className="muted">{t.loading}</p>}
            {media?.length === 0 && <p className="muted">{t.libNoMedia}</p>}
            {!!media?.length && (
              <div className={`lib-select-bar${selecting ? ' on' : ''}`}>
                {selecting ? (
                  <>
                    <strong>{fill(t.libChosen, { count: String(selected.size) })}</strong>
                    <button type="button" className="link" onClick={() => setSelected(allChosen ? new Set() : new Set(media.map((e) => e.path)))}>
                      {allChosen ? t.libChooseNone : t.libChooseAll}
                    </button>
                    <button type="button" className="button danger" disabled={!selected.size || deleting} onClick={() => void removeChosen()}>
                      {deleting ? t.libDeleting : `🗑 ${t.libDelete}`}
                    </button>
                    <button type="button" className="link" onClick={stopSelecting} disabled={deleting}>
                      {t.libChooseCancel}
                    </button>
                  </>
                ) : (
                  <button type="button" className="button quiet" onClick={() => setSelecting(true)}>
                    {t.libChoose}
                  </button>
                )}
              </div>
            )}
            <div className="lib-grid">
              {media?.map((entry) => (
                <Thumb
                  key={entry.path}
                  entry={entry}
                  selecting={selecting}
                  selected={selected.has(entry.path)}
                  onOpen={() => (selecting ? toggle(entry) : open(entry))}
                  onHold={() => {
                    setSelecting(true);
                    toggle(entry);
                  }}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
