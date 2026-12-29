import { useFocusTrap, useLayer } from './layers.ts';
import { useBack } from './back.ts';
import { createContext, useEffect, useRef, useState } from 'react';
import { isText, kindOf } from './chat-files.ts';
import { isModel, ModelView } from './ModelView.tsx';
import { Markdown } from './markdown.tsx';
import { fill, t, errorText } from './i18n.ts';

/** A file to look at without leaving the chat. `url` gives a link that works right now. */
export interface Viewable {
  name: string;
  mime: string;
  url(): Promise<string>;
  /** Present when the file can be deleted from here (the Library). */
  remove?: () => Promise<void>;
  /** Present when the text can be edited and saved from here (the Library). */
  save?: (content: string) => Promise<void>;
}

export const ViewerContext = createContext<(file: Viewable) => void>(() => undefined);

/**
 * Every page of a PDF, drawn here. Phones cannot show a PDF inside a page, and
 * sending the person to the file's address takes them out of the app, so the
 * pages are drawn by a renderer loaded only when a PDF is opened.
 */
function PdfPages({ data }: { data: ArrayBuffer }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        const pdf = await pdfjs.getDocument({ data: data.slice(0), isEvalSupported: false }).promise;
        const width = Math.min(host.current?.clientWidth ?? 800, 1000);
        for (let n = 1; n <= Math.min(pdf.numPages, 60) && live; n++) {
          const page = await pdf.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const scale = (width / base.width) * Math.min(window.devicePixelRatio || 1, 2);
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('no canvas');
          await page.render({ canvasContext: context, viewport }).promise;
          if (live) host.current?.append(canvas);
        }
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [data]);
  return (
    <div className="viewer-pdf" ref={host}>
      {failed && <p className="muted">{t.viewerNoPreview}</p>}
    </div>
  );
}

export function Viewer({ file, onClose }: { file: Viewable; onClose: () => void }) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [link, setLink] = useState('');
  const [data, setData] = useState<ArrayBuffer | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saveDraft = () => {
    if (!file.save || draft === null) return;
    setSaving(true);
    file
      .save(draft)
      .then(() => {
        setText(draft);
        setDraft(null);
      })
      .catch((e: unknown) => alert(errorText(e)))
      .finally(() => setSaving(false));
  };
  const readable = isText(file.name) || file.mime.startsWith('text/');
  const isPdf = file.mime === 'application/pdf' || /\.pdf$/i.test(file.name);
  const kind = file.mime.startsWith('image/') ? 'image' : file.mime.startsWith('audio/') ? 'audio' : file.mime.startsWith('video/') ? 'video' : kindOf(file.name);

  // Sound and film play while they arrive (a long film is not downloaded first).
  const streamed = !isPdf && !readable && (kind === 'audio' || kind === 'video');
  const [replays, setReplays] = useState(0);
  useEffect(() => {
    if (!streamed) return;
    let live = true;
    file
      .url()
      .then((url) => live && setLink(url))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [file, streamed, replays]);

  useEffect(() => {
    if (streamed) return;
    let live = true;
    let made = '';
    file
      .url()
      .then((url) => fetch(url))
      .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(String(response.status)))))
      .then(async (body) => {
        if (!live) return;
        // The type the chat was told wins: servers often answer with a generic one.
        const typed = file.mime && body.type !== file.mime ? new Blob([body], { type: file.mime }) : body;
        made = URL.createObjectURL(typed);
        if (isPdf) setData(await typed.arrayBuffer());
        // Up to a size worth reading on a screen; more than that is for downloading.
        if (readable && typed.size < 400_000) setText(await typed.text());
        setBlob(typed);
        setLink(made);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [file, isPdf, readable, streamed]);

  // Escape closes this only when it is the layer on top (never the one under an approval).
  const box = useRef<HTMLDivElement>(null);
  const close = () => {
    if (!saving && (draft === null || draft === text || confirm(t.viewerDiscard))) onClose();
  };
  useFocusTrap(box, true);
  useLayer(true, close);
  useBack(true, close);

  const shareable = !!blob && typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([blob], file.name, { type: blob.type })] });
  const share = () => {
    if (blob) void navigator.share({ files: [new File([blob], file.name, { type: blob.type })] }).catch(() => undefined);
  };

  return (
    <div ref={box} className="viewer" role="dialog" aria-modal="true" aria-label={file.name}>
      <header className="viewer-head">
        <strong>{file.name}</strong>
        {shareable && (
          <button type="button" className="viewer-action" onClick={share}>
            {t.viewerShare}
          </button>
        )}
        {link && (
          <a className="viewer-action" href={link} download={file.name}>
            {t.chatOpenFile}
          </a>
        )}
        {file.save && text !== null && draft === null && (
          <button type="button" className="viewer-action" onClick={() => setDraft(text)}>
            {t.viewerEdit}
          </button>
        )}
        {draft !== null && (
          <>
            <button type="button" className="viewer-action" onClick={() => setDraft(null)} disabled={saving}>
              {t.viewerCancel}
            </button>
            <button type="button" className="viewer-action" onClick={saveDraft} disabled={saving || draft === text}>
              {saving ? t.profileSaving : t.save}
            </button>
          </>
        )}
        {file.remove && draft === null && (
          <button
            type="button"
            className="viewer-action danger"
            disabled={removing}
            onClick={() => {
              if (!file.remove || !confirm(fill(t.libDeleteConfirm, { name: file.name }))) return;
              setRemoving(true);
              file
                .remove()
                .then(onClose)
                .catch((e: unknown) => alert(errorText(e)))
                .finally(() => setRemoving(false));
            }}
          >
            {t.libDelete}
          </button>
        )}
        <button
          type="button"
          className="viewer-action close"
          onClick={close} disabled={saving}
          aria-label={t.viewerClose}
        >
          ×
        </button>
      </header>
      <div className="viewer-body" onClick={(event) => event.target === event.currentTarget && close()}>
        {failed && <p className="muted">{t.viewerFailed}</p>}
        {!failed && !link && <p className="muted">{t.loading}</p>}
        {link && isPdf && data && <PdfPages data={data} />}
        {link && !isPdf && kind === 'image' && <img src={link} alt={file.name} />}
        {link && kind === 'audio' && <audio controls autoPlay src={link} onError={() => (replays < 1 ? setReplays(1) : setFailed(true))} />}
        {link && kind === 'video' && <video controls autoPlay playsInline src={link} onError={() => (replays < 1 ? setReplays(1) : setFailed(true))} />}
        {draft !== null && <textarea className="agent-editor viewer-editor" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />}
        {link && text !== null && draft === null && <div className="viewer-text">{/\.md$/i.test(file.name) ? <Markdown text={text} /> : <pre>{text}</pre>}</div>}
        {link && isModel(file.name) && <ModelView src={link} name={file.name} />}
        {link && !isPdf && text === null && kind === 'document' && !isModel(file.name) && <p className="muted">{t.viewerNoPreview}</p>}
      </div>
    </div>
  );
}
