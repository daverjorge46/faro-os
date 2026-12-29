import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { answerRoot, formatCommand } from './api.ts';
import type { RootRequest } from './api.ts';
import { fill, t } from './i18n.ts';
import { trapTab } from './edit-guard.ts';
import { useLayer } from './layers.ts';

/** Blocks the screen until the owner answers: a root command is never approved by accident or in passing. */
export function RootApproval({ requests, agentName, onAnswered }: { requests: RootRequest[]; agentName: string; onAnswered: () => void }) {
  const request = requests[0];
  if (!request) return null;
  // Keyed by request, so each command gets a fresh dialog with its own guard.
  return <Dialog key={request.id} request={request} waiting={requests.length - 1} agentName={agentName} onAnswered={onAnswered} />;
}

const ARM_DELAY_MS = 700;

function Dialog({ request, waiting, agentName, onAnswered }: { request: RootRequest; waiting: number; agentName: string; onAnswered: () => void }) {
  const [busy, setBusy] = useState(false);
  // When one request replaces another, a second tap meant for the first must not
  // approve a command the owner has not read yet: buttons arm after a short pause.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  const locked = busy || !armed;

  // The keyboard comes to the dialog, never stays in the chat behind it: the title takes focus (so
  // Enter approves nothing), the screen behind is inert, Tab wraps inside and Escape is ignored.
  const box = useRef<HTMLElement>(null);
  // The top layer while it waits: Escape reaches nothing under it (no menu closes, nothing is approved).
  useLayer(true, null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const app = document.getElementById('root');
    const wasInert = app?.inert ?? false;
    if (app) app.inert = true;
    title.current?.focus();
    return () => {
      if (app) app.inert = wasInert;
      before?.focus?.();
    };
  }, []);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      return;
    }
    if (e.key !== 'Tab' || !box.current) return;
    const items = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex="-1"]')];
    const next = trapTab(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
    if (next >= 0) {
      e.preventDefault();
      items[next]?.focus();
    }
  };

  const answer = (approve: boolean, remember = false) => {
    setBusy(true);
    answerRoot(request.id, approve, remember)
      .catch(() => undefined) // already answered elsewhere or expired: the refresh clears it
      .finally(() => {
        setBusy(false);
        onAnswered();
      });
  };

  return createPortal(
    <div className="scrim approval-scrim" onKeyDown={onKeyDown}>
      <section ref={box} className="card approval" role="alertdialog" aria-modal="true" aria-labelledby="approval-title">
        <div className="approval-mark" aria-hidden="true">#</div>
        <h2 id="approval-title" ref={title} tabIndex={-1}>{fill(t.rootTitle, { agent: agentName })}</h2>
        <pre className="command">{formatCommand(request.argv)}</pre>
        <p className="muted small">
          {t.rootFolder} <code>{request.cwd}</code>
        </p>
        <div className="approval-actions">
          <button className="button" disabled={locked} onClick={() => answer(false)}>
            {t.deny}
          </button>
          <button className="button primary" disabled={locked} onClick={() => answer(true)}>
            {t.approve}
          </button>
        </div>
        <button className="link" disabled={locked} onClick={() => answer(true, true)}>
          {t.approveAlways}
        </button>
        {waiting > 0 && <p className="muted small">{fill(t.rootMore, { count: waiting })}</p>}
      </section>
    </div>,
    document.body,
  );
}
