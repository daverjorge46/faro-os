/**
 * Faro's line icons: one stroke weight, rounded ends, drawn on a 24-unit grid. Simple, clear
 * shapes that read at a glance (the menus, the animated screen's buttons, the documents).
 */
const PATHS: Record<string, string> = {
  briefcase: 'M4 8h16a1 1 0 0 1 1 1v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a1 1 0 0 1 1-1Z M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2 M3 13h18',
  flame: 'M12 21c4 0 7-2.8 7-6.8 0-3.7-2.6-6.2-4.3-8.2-.3 2.2-1.4 3.5-2.7 4 .4-3.3-1.2-6.2-4-8 0 4-4 6.5-4 12.2C4 18.2 8 21 12 21Z',
  rocket: 'M12 15l-3-3c1.5-5 5-8 10-9-1 5-4 8.5-9 10Z M9 12l-4 1 2-4h3 M12 15l-1 4 4-2v-3 M5 19c0-1.5 1-2.5 2.5-2.5',
  ufo: 'M3 13c0-2 4-3.5 9-3.5s9 1.5 9 3.5-4 3.5-9 3.5-9-1.5-9-3.5Z M8 10a4 4 0 0 1 8 0 M8 19l-1 2 M16 19l1 2 M12 17v3',
  scale: 'M12 4v16 M8 20h8 M5 7h14 M5 7l-3 6a3 3 0 0 0 6 0Z M19 7l-3 6a3 3 0 0 0 6 0Z',
  lotus: 'M12 20c-4 0-8-2-9-6 3 0 5.5 1 7 3 M12 20c4 0 8-2 9-6-3 0-5.5 1-7 3 M12 20c-2.5-2-3.5-5-3.5-8S10 6 12 4c2 2 3.5 5 3.5 8s-1 6-3.5 8Z',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0Z M8 6H5a3 3 0 0 0 3 4 M16 6h3a3 3 0 0 1-3 4 M12 13v4 M8 21h8 M9 17h6v4H9Z',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M8 14c1 1.6 2.4 2.4 4 2.4s3-.8 4-2.4 M9 9.5h.01 M15 9.5h.01',
  teddy: 'M7.5 4.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z M16.5 4.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z M12 6a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13Z M10 11h.01 M14 11h.01 M10.5 14.5c.9.7 2.1.7 3 0',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M3 12h18 M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3Z',
  // The animated screen's menus (drawn soft: see .icon-soft).
  dice: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M8.5 8.5h.01 M15.5 8.5h.01 M12 12h.01 M8.5 15.5h.01 M15.5 15.5h.01',
  headphones: 'M4 15v-3a8 8 0 0 1 16 0v3 M4 15a2 2 0 0 1 2-2h1v7H6a2 2 0 0 1-2-2Z M20 15a2 2 0 0 0-2-2h-1v7h1a2 2 0 0 0 2-2Z',
  palette: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.5-1.9-.4-1.2.4-2.1 1.6-2.1H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10Z M7.5 11h.01 M10 7h.01 M15 7h.01 M17.5 11h.01',
  paw: 'M12 13c-3 0-5 2.6-5 4.8 0 1.4 1.1 2.2 2.4 2.2 1.1 0 1.6-.6 2.6-.6s1.5.6 2.6.6c1.3 0 2.4-.8 2.4-2.2C17 15.6 15 13 12 13Z M3.9 10a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0Z M7.3 6.5a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0Z M13.3 6.5a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0Z M16.9 10a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0Z',
  question: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6 M12 17h.01',
  mail: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M3 7l9 6 9-6',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4Z M10 20a2 2 0 0 0 4 0',
  plans: 'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z M8.5 12.5l2.5 2.5 4.5-5',
  library: 'M4 4h7v7H4z M13 13h7v7h-7z M4 13h7v7H4z M16.5 4l3.5 3.5-3.5 3.5-3.5-3.5z',
  checklist: 'M10 6h10 M10 12h10 M10 18h10 M3.5 6l1.5 1.5L7.5 5 M3.5 12l1.5 1.5L7.5 11 M3.5 18l1.5 1.5L7.5 17',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7Z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 7v5l3 2',
  pencil: 'M4 20l1-4L16 5l3 3L8 19Z M14 7l3 3',
  playful: 'M3.5 7a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0Z M17 3l4 7h-8Z M13.5 14h7v7h-7Z M7 14l3.5 6.5h-7Z',
  apps: 'M5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z M15 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z M5 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z M15 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8Z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6Z',
  robot: 'M6 7h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3Z M12 3v4 M9 12v1.5 M15 12v1.5 M9.5 16.5c1.5 1 3.5 1 5 0',
  sparkles: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8Z M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z',
  sliders: 'M4 6h10 M18 6h2 M16 4v4 M4 12h4 M12 12h8 M10 10v4 M4 18h12 M20 18h0 M18 16v4',
  power: 'M12 3v9 M7.1 6.3a7.5 7.5 0 1 0 9.8 0',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z M19 11a7 7 0 0 1-14 0 M12 18v3 M8 21h8',
  hangup: 'M3 15.5c5-4.7 13-4.7 18 0l-2.3 2.4a1.4 1.4 0 0 1-1.8.2l-2.2-1.5a1.4 1.4 0 0 1-.6-1.2v-1.6a12 12 0 0 0-4.2 0v1.6c0 .5-.2.9-.6 1.2l-2.2 1.5a1.4 1.4 0 0 1-1.8-.2Z',
  micOff: 'M3 3l18 18 M9 9v3a3 3 0 0 0 5.1 2.1 M15 9.3V6a3 3 0 0 0-5.9-.8 M19 11a7 7 0 0 1-1.2 3.9 M5 11a7 7 0 0 0 10.4 6.1 M12 18v3',
  music: 'M9 18V5l11-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  speaker: 'M4 9h4l5-4v14l-5-4H4Z M16.5 8.5a5 5 0 0 1 0 7 M19 6a8.5 8.5 0 0 1 0 12',
  pause: 'M8 5v14 M16 5v14',
  calendar: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z M4 10h16 M8 2v4 M16 2v4 M8 14h3 M8 17h6',
  messages: 'M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z M8.5 12h.01 M12 12h.01 M15.5 12h.01',
  whatsapp: 'M3.5 20.5l1.4-4.2A8.5 8.5 0 1 1 8 19.3Z M9 8.5c0 3.6 2.9 6.5 6.5 6.5l1-1.6-2-1.2-1 .9a5 5 0 0 1-2.6-2.6l.9-1-1.2-2-1.6 1Z',
  phone: 'M5 3h3l2 5-2.5 1.5a11 11 0 0 0 7 7L16 14l5 2v3a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2Z',
  play: 'M3 7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z M10 9v6l5-3Z',
  coffee: 'M4 9h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6Z M17 10h1.5a2.5 2.5 0 0 1 0 5H17 M8 2.5c-.6 1 .6 2 0 3 M12 2.5c-.6 1 .6 2 0 3',
  book: 'M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5Z M4 19.5A1.5 1.5 0 0 0 5.5 21H20v-3 M8 7h8 M8 11h6',
  news: 'M4 5h13v14a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2Z M17 9h3v10a2 2 0 0 1-2 2 M7 9h7 M7 13h7 M7 17h4',
  weather: 'M7 18a4 4 0 1 1 .8-7.9A5.5 5.5 0 0 1 18.5 12 3 3 0 0 1 18 18Z M12 2v2 M4.9 4.9l1.4 1.4 M19.1 4.9l-1.4 1.4',
  photos: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M3 16l5-5 4 4 3-3 6 6 M15.5 8.5h.01',
  camera: 'M3 8a2 2 0 0 1 2-2h2.5L9 4h6l1.5 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
  cameraOff: 'M3 3l18 18 M7.5 6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h13 M10 4h5l1.5 2H19a2 2 0 0 1 2 2v9 M9.5 10.5a3.5 3.5 0 0 0 5 5',
  heart: 'M12 20s-7.5-4.5-9-9.5A4.7 4.7 0 0 1 12 6a4.7 4.7 0 0 1 9 4.5C19.5 15.5 12 20 12 20Z',
  map: 'M9 4L3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5Z M9 4v13.5 M15 6.5V20',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M8 13h8',
  id: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M9 13a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M5.5 17a3.5 3.5 0 0 1 7 0 M15 9h3 M15 13h3',
  driving: 'M5 16h14l-1.6-5.6A2 2 0 0 0 15.5 9h-7a2 2 0 0 0-1.9 1.4Z M4 16h16v3H4Z M7 19v2 M17 19v2 M8 13h.01 M16 13h.01',
  shield: 'M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6Z M9 12l2 2 4-4',
  health: 'M12 21s-8-4.7-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 6.3-8 11-8 11Z M12 10v5 M9.5 12.5h5',
  car: 'M4 13l1.7-5A2 2 0 0 1 7.6 6.5h8.8a2 2 0 0 1 1.9 1.5L20 13 M3 13h18v5H3Z M6.5 15.5h.01 M17.5 15.5h.01 M5 18v2 M19 18v2',
  home: 'M3 11l9-7 9 7 M5 9.5V20h14V9.5 M10 20v-6h4v6',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2Z M9 8h6 M9 12h6 M9 16h3',
  file: 'M6 3h8l5 5v13H6Z M14 3v5h5 M9 13h6 M9 17h6',
  lock: 'M6 11h12v10H6Z M8.5 11V8a3.5 3.5 0 0 1 7 0v3 M12 15v2',
  unlock: 'M6 11h12v10H6Z M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2 M12 15v2',
  plus: 'M12 5v14 M5 12h14',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12 M18 6L6 18',
  sweep: 'M20 4l-8.5 8.5 M9 11l4 4 M9 11c-2 0-4 2-5 5l-1 4l4-1c3-1 5-3 5-5 M6 17l2.5-2.5',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8Z',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 28, className, soft = false }: { name: IconName | string; size?: number; className?: string; soft?: boolean }) {
  const d = PATHS[name] ?? PATHS.file;
  // Soft: the same line, with a faint fill inside its shapes and a glow around it (the animated
  // screen's look); plain elsewhere.
  if (soft)
    return (
      <svg className={`icon-soft${className ? ` ${className}` : ''}`} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={d} fill="currentColor" fillOpacity="0.16" stroke="none" />
        <path d={d} />
      </svg>
    );
  return (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
