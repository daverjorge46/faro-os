import type { KeyboardEvent } from 'react';

/** The rendered grid, including its short last row, defines vertical keyboard travel. */
function move(event: KeyboardEvent<HTMLDivElement>) {
  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')];
  const index = tabs.findIndex((tab) => tab === event.target);
  const current = tabs[index];
  if (!current || event.altKey || event.metaKey || event.ctrlKey) return;
  let next: HTMLButtonElement | undefined;
  switch (event.key) {
    case 'Home': next = tabs[0]; break;
    case 'End': next = tabs.at(-1); break;
    case 'ArrowRight': next = tabs[(index + 1) % tabs.length]; break;
    case 'ArrowLeft': next = tabs[(index + tabs.length - 1) % tabs.length]; break;
    case 'ArrowUp':
    case 'ArrowDown': {
      const rows = [...new Set(tabs.map((tab) => tab.offsetTop))];
      if (rows.length === 1) return;
      const step = event.key === 'ArrowUp' ? -1 : 1;
      const y = rows[(rows.indexOf(current.offsetTop) + rows.length + step) % rows.length];
      const distance = (tab: HTMLElement) => Math.abs(tab.offsetLeft + tab.offsetWidth / 2 - current.offsetLeft - current.offsetWidth / 2);
      next = tabs.filter((tab) => tab.offsetTop === y).sort((a, b) => distance(a) - distance(b))[0];
      break;
    }
    default: return;
  }
  event.preventDefault();
  next?.focus();
  next?.click();
}

export function PaneTabs<T extends string>({ panel, kind, label, tabs, active, onSelect }: {
  panel: string;
  kind: 'plans' | 'library' | 'agent';
  label: string;
  tabs: { id: T; text: string }[];
  active: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div className={`pane-tabs ${kind}-tabs`} role="tablist" aria-label={label} onKeyDown={move}>
      {tabs.map(({ id, text }) => (
        <button key={id} type="button" role="tab" id={`${panel}-${id}`} aria-controls={panel}
          tabIndex={active === id ? 0 : -1} aria-selected={active === id}
          className={active === id ? 'on' : ''} onClick={() => onSelect(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}
