import { useState } from 'react';
import type { SystemState } from './api.ts';
import { t } from './i18n.ts';

/**
 * The host's notice (YoYoClaw: "your trial ends in 2 days"), on top of every view, with its
 * button. It can be put away for this visit; it comes back next time until the host clears it.
 */
export function ManagedNotice({ notice }: { notice: NonNullable<SystemState['managedNotice']> }) {
  const key = `faro.notice.${notice.title}`;
  const [hidden, setHidden] = useState(() => {
    try {
      return sessionStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  const hide = () => {
    setHidden(true);
    try {
      sessionStorage.setItem(key, '1');
    } catch {
      // Private mode: it just shows again next time.
    }
  };
  return (
    <div className={`managed-notice ${notice.level}`} role="status">
      <div className="managed-notice-text">
        <strong>{notice.title}</strong>
        {notice.body && <span>{notice.body}</span>}
      </div>
      {notice.actionUrl && (
        <a className="managed-notice-action" href={notice.actionUrl} target="_blank" rel="noopener noreferrer">
          {notice.actionLabel}
        </a>
      )}
      <button type="button" className="managed-notice-close" onClick={hide} aria-label={t.close}>
        ×
      </button>
    </div>
  );
}
