/**
 * Every look of the animated screen on one page: each face big and in the corner (small), the
 * things it draws, games with Spanish options, cards. Built with `npm run gallery` and checked by
 * eye (or screenshot) after any change to the screen, so one change does not quietly break another.
 */
import type React from 'react';
import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import '@fontsource-variable/inter';
import '../src/styles.css';
import { FACES as ASKABLE_FACES } from '../../core/src/modes.ts';
import { LiveFace } from '../src/companion-face.tsx';
import { FACES } from '../src/companion-poses.ts';
import { CardView, ShowStage, type Card } from '../src/companion-stage.tsx';
import { parseShow } from '../src/companion-shows.ts';
import { Companion } from '../src/Companion.tsx';
import { ModePicker } from '../src/ModePicker.tsx';
import { Orb } from '../src/Orb.tsx';
import { DriveBackupCard } from '../src/drive-backup.tsx';
import { Icon } from '../src/Icons.tsx';
import { turnResult } from '../src/companion-result.ts';
import { AgentShortcutButton, AgentShortcutOffer } from '../src/agent-shortcut.tsx';
import { FamilyAiCard } from '../src/family-ai.tsx';
import { ModelPicker } from '../src/Vault.tsx';
import type { ChatMessage } from '../src/chat-state.ts';
import { Viewer, ViewerContext, type Viewable } from '../src/Viewer.tsx';
import { fill, t } from '../src/i18n.ts';

const STATES = ['rest', 'sleeping', 'working', 'dance', 'muted', 'talking', 'listening', 'thinking'];
const faces = [...STATES, ...ASKABLE_FACES.filter((f) => !STATES.includes(f))];
const shows = ['kaomoji gato', 'kaomoji fiesta', 'kaomoji oso', 'peine', 'tijeras 2', 'castillo', 'dragón', 'león', 'jirafa 3', 'estrella roja 5', 'círculo azul', 'letter A', 'number 7', 'word Hola'];
const cards: Card[] = [
  { kind: 'game', title: '¿Dónde está el león?', options: ['león', 'peine', 'castillo', 'cebra'], answer: 'león' } as Card,
  { kind: 'game', title: '¿Qué color es?', options: ['rojo', 'azul', 'verde'] } as Card,
  { kind: 'game', title: 'Elige una letra', options: ['A', 'B', 'C', 'D'] } as Card,
  { kind: 'weather', title: 'Miami', sky: 'rain', temp: 24, text: 'Lluvia por la tarde' } as Card,
  { kind: 'list', icon: '📋', title: 'La compra', items: [{ title: 'Leche' }, { title: 'Pan' }, { title: 'Huevos' }] } as Card,
];

function Tile({ label, children, w = 300, h = 220 }: { label: string; children: React.ReactNode; w?: number; h?: number }) {
  return (
    <figure style={{ margin: 8, width: w, display: 'inline-flex', flexDirection: 'column', alignItems: 'center', verticalAlign: 'top' }}>
      <div style={{ width: w, height: h, borderRadius: 16, background: 'radial-gradient(circle at 50% 40%, #1d2a55, #070b18)', display: 'grid', placeItems: 'center', overflow: 'hidden' }}>{children}</div>
      <figcaption style={{ color: '#cfe0ff', font: '14px system-ui', marginTop: 4 }}>{label}</figcaption>
    </figure>
  );
}

function Gallery() {
  return (
    <main style={{ background: '#03060f', minHeight: '100vh', padding: 12 }}>
      <h2 style={{ color: '#fff', font: '600 20px system-ui' }}>Faces (big, and small as in the corner)</h2>
      {faces.map((f) => (
        <Tile key={f} label={f}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <LiveFace face={f} move={FACES[f]?.move ?? 'float'} color={FACES[f]?.glow ?? '#7fd3ff'} talking={f === 'talking'} task={f === 'working' || f === 'thinking' ? 'work' : ''} width={190} height={150} listening={f === 'listening'} />
            <div style={{ width: 96, height: 70, border: '1px dashed #345', borderRadius: 10 }}>
              <LiveFace face={f} move={FACES[f]?.move ?? 'float'} color={FACES[f]?.glow ?? '#7fd3ff'} talking={f === 'talking'} task={f === 'working' || f === 'thinking' ? 'work' : ''} width={96} height={70} />
            </div>
          </div>
        </Tile>
      ))}
      <h2 style={{ color: '#fff', font: '600 20px system-ui' }}>Things shown</h2>
      {shows.map((s) => {
        const [thing = '', ...rest] = s.split(' ');
        const n = Number(rest.find((r) => /^\d+$/.test(r)));
        const spec = /^(letter|number|word)$/.test(thing) ? { thing, text: rest.join(' ') } : (parseShow(s) ?? { thing, color: rest.find((r) => !/^\d+$/.test(r)), count: n || 1 });
        return (
          <Tile key={s} label={s}>
            <div className="companion" style={{ position: 'relative', width: '100%', height: '100%' }}>
              <ShowStage spec={spec} />
            </div>
          </Tile>
        );
      })}
      <h2 style={{ color: '#fff', font: '600 20px system-ui' }}>Cards</h2>
      {cards.map((c, i) => (
        <Tile key={i} label={`${c.kind}: ${c.title ?? ''}`} w={380} h={520}>
          <div className="companion" style={{ position: 'relative', width: '100%', padding: 8 }}>
            <CardView card={c} weatherLabel={(k) => k} onClose={() => undefined} closeLabel="Cerrar" />
          </div>
        </Tile>
      ))}
    </main>
  );
}

/** #phone: the whole animated screen as on a phone (open its menus from the buttons). */
function Phone() {
  // As in Faro Phone: its on/off switch.
  (window as unknown as { FaroPhone?: unknown }).FaroPhone ??= { powerState: () => 'on', setPower: () => undefined };
  // ?answer=…: an answer that arrives after the screen opened (as a new one would), to show its marks.
  const [later, setLater] = useState('');
  useEffect(() => {
    const said = new URLSearchParams(location.search).get('answer');
    if (said) window.setTimeout(() => setLater(said), 400);
  }, []);
  // ?result=image|gallery|mix|closed: what the agent made, shown on the screen (pictures served next to this page).
  const kind = new URLSearchParams(location.search).get('result');
  const pic = (n: string) => ({ url: `./shot-${n}.png`.replace(/^\./, ''), name: `${n}.png`, mime: 'image/png' });
  const sample: ChatMessage[] = [
    { id: 'u', role: 'user', text: 'Hazme otra versión en una pradera', at: 0, tools: [] },
    { id: 'a1', role: 'assistant', text: '', at: 0, tools: [], media: kind === 'gallery' ? [pic('dogs'), pic('dogs2'), pic('dogs3')] : kind === 'mix' ? [pic('dogs'), { url: '/song.mp3', name: 'cancion-perros.mp3', mime: 'audio/mpeg' }, { url: '/informe.pdf', name: 'informe-perros.pdf', mime: 'application/pdf' }] : [pic('dogs')] },
    { id: 'a2', role: 'assistant', text: '¡Aquí tienes la segunda versión en plena pradera abierta, George! Quedaron los tres en primer plano: el Dogo Argentino blanco a la izquierda, el Mountain Cur atigrado en el centro y el más pequeño a la derecha, con colinas y flores silvestres al fondo.', at: 0, tools: [] },
  ];
  const result = kind ? turnResult(sample) : null;
  const [closed, setClosed] = useState(kind === 'closed');
  const [viewing, setViewing] = useState<Viewable | null>(null);
  const jobs = { jobs: [{ id: 'a', name: 'Resumen de correo', state: { nextRunAtMs: Date.now() + 3_600_000 } }, { id: 'b', name: 'Informe de YouTube', state: { nextRunAtMs: Date.now() + 86_400_000 } }] };
  return (
    <ViewerContext.Provider value={setViewing}>
    <Companion
      agent="Norton"
      call={new URLSearchParams(location.search).get('call') === '1' ? 'speaking' : 'off'}
      muted={false}
      answer={later}
      result={result}
      resultClosed={closed}
      onResultClose={() => setClosed(true)}
      onResultOpen={() => setClosed(false)}
      onCall={() => undefined}
      onMute={() => undefined}
      onSay={() => undefined}
      onExit={() => undefined}
      onChat={() => undefined}
      onModes={() => undefined}
      request={(<T,>() => Promise.resolve(jobs as T)) as never}
      onProfile={() => undefined}
      onTasks={() => undefined}
      onLibrary={() => undefined}
    />
    {location.search.includes('modes') && <ModePicker current="therapist" onPick={() => undefined} onClose={() => undefined} glass />}
    {viewing && <Viewer file={viewing} onClose={() => setViewing(null)} />}
    </ViewerContext.Provider>
  );
}

/** The empty chat and its composer, with the app's own classes: `#chat`, plus ?theme=light|dark and ?size=larger. */
function ChatPreview() {
  const q = new URLSearchParams(location.search);
  const theme = q.get('theme');
  if (theme) document.documentElement.setAttribute('data-theme', theme);
  const size = { small: '15px', normal: '16px', large: '18px', larger: '20px' }[q.get('size') ?? 'normal'] ?? '16px';
  document.documentElement.style.fontSize = size;
  const agent = 'Norton';
  return (
    <div style={{ display: 'grid', gridTemplateRows: '1fr auto', height: '100vh', background: 'var(--bg)' }}>
      <div className="chat-thread" style={{ display: 'flex' }}>
        <div className="chat-column" style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
          <div className="chat-empty">
            <Orb avatar="" className="online big" />
            <h2>{fill(t.chatHello, { agent })}</h2>
            <p className="muted">{t.chatHelloHint}</p>
            <div className="chat-starters">
              {t.setupStarters.map((starter) => (
                <button key={starter} type="button">
                  {fill(starter, { agent })}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <form className="chat-composer" onSubmit={(e) => e.preventDefault()}>
        <div className="chat-inputs">
          <textarea rows={1} placeholder={fill(t.chatPlaceholder ?? '', { agent })} />
          <div className="chat-actions">
            <button type="button" className="chat-icon" aria-label="attach"><Icon name="attach" size={20} /></button>
            <button type="button" className="chat-icon" aria-label="tune"><Icon name="sliders" size={20} /></button>
            <span className="chat-actions-gap" />
            <button type="button" className="chat-icon" aria-label="mic"><Icon name="mic" size={20} /></button>
            <button type="button" className="chat-icon send" aria-label="send"><Icon name="send" size={20} /></button>
          </div>
        </div>
      </form>
    </div>
  );
}

/** Plans tabs, the menu and the Documents filters with the app's own classes: `#ui3` (?theme, ?old=1 for the previous markup). */
function Ui3Preview() {
  const q = new URLSearchParams(location.search);
  if (q.get('theme')) document.documentElement.setAttribute('data-theme', q.get('theme')!);
  const oldMarkup = q.get('old') === '1';
  const tabs = Object.values(t.plansTabs);
  const row = (title: string, hint: string) => (
    <button key={title} className="nav-item" type="button">
      <span className="nav-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" strokeWidth="2" /></svg></span>
      <span className="nav-text"><strong>{title}</strong><span className="muted small">{hint}</span></span>
      <svg className="chevron" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
    </button>
  );
  const groups: [string, [string, string][]][] = [
    ['', oldMarkup ? [[t.manual, 'Norton']] : [[t.manual, 'Norton'], [t.settings, t.menuSettingsHint]]],
    ['Norton', [[t.connTitle, 'Gmail, Calendar…'], [t.mindTitle, 'IA'], [t.voiceSettings, 'Voz']]],
    [t.navGroupSystem, oldMarkup ? [[t.hlTitle, t.hlHint], [t.settings, t.menuSettingsHint], [t.updates, '70d4823']] : [[t.hlTitle, t.hlHint], [t.updates, '70d4823']]],
  ];
  return (
    <div style={{ background: 'var(--bg)', color: 'var(--text)', minHeight: '100vh', padding: 16, display: 'grid', gap: 18, alignContent: 'start' }}>
      <div className={oldMarkup ? 'pane-tabs' : 'pane-tabs plans-tabs'} role="tablist">
        {tabs.map((label, i) => <button key={label} type="button" role="tab" className={i === 0 ? 'on' : ''}>{label}</button>)}
      </div>
      <nav className="nav">
        {groups.map(([head, items]) => (
          <div key={head} style={{ display: 'contents' }}>
            {head && <h3 className="nav-group">{head}</h3>}
            {oldMarkup ? items.map(([a, b]) => row(a, b)) : <div className="nav-card">{items.map(([a, b]) => row(a, b))}</div>}
          </div>
        ))}
      </nav>
      <div className="docs-filters" role="tablist">
        <button type="button" className="on">Todos</button>
        <button type="button">Salud</button>
        <button type="button">Viajes</button>
      </div>
    </div>
  );
}

/** The Drive copy card in each of its states: `#drive?state=off|allow|on|failed|code` (fetch answered here). */
function DrivePreview() {
  const state = new URLSearchParams(location.search).get('state') ?? 'on';
  const base = { possible: true, hasKey: true, running: false, connected: true, allowed: true, enabled: true, lastAt: Date.now() - 5 * 3_600_000, lastOk: true, lastError: '', folderUrl: 'https://drive.google.com/drive/folders/x' };
  const body = state === 'allow' ? { ...base, allowed: false, enabled: false } : state === 'off' ? { ...base, enabled: false, hasKey: false } : state === 'failed' ? { ...base, lastOk: false, lastError: 'Google refused (403): reconnect Google and allow copies in Drive' } : base;
  window.fetch = (async (_url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'POST' ? { ...base, code: 'UT5N-MPWR-AKE3-P7CG-B9S8-AANX-A6S2-547B-CCS8-65EW-MDV8-7YEG-HWWA' } : body), { status: 200 })) as typeof fetch;
  return (
    <div style={{ background: 'var(--bg)', color: 'var(--text)', minHeight: '100vh', padding: 16 }}>
      <section className="conn-google"><DriveBackupCard agent="Luna" onConnect={() => undefined} /></section>
    </div>
  );
}

/** The agent on the home screen, as Faro Phone shows it: `#shortcut?state=ask|pinned&theme=light|dark` (the phone faked here). */
function ShortcutPreview() {
  const q = new URLSearchParams(location.search);
  const theme = q.get('theme');
  if (theme) document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.removeItem('faro.agentShortcutOffered'); } catch { /* */ }
  (window as unknown as { FaroPhone?: unknown }).FaroPhone = { agentShortcut: () => q.get('state') ?? 'ask', pinAgent: () => 'asked' };
  return (
    <div style={{ background: 'var(--bg)', color: 'var(--text)', minHeight: '100vh', paddingTop: 16 }}>
      <AgentShortcutOffer agent="Luna" avatar="" />
      <section className="profile" style={{ position: 'static', margin: 16 }}>
        <AgentShortcutButton agent="Luna" avatar="" />
      </section>
    </div>
  );
}

/** Settings pieces: `#settings?theme=dark` (the family AI still being prepared, a direct-questions model not chosen yet). */
function SettingsPreview() {
  const q = new URLSearchParams(location.search);
  document.documentElement.setAttribute('data-theme', q.get('theme') ?? 'dark');
  const real = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes('/api/house-ai')
      ? Promise.resolve(new Response(JSON.stringify({ provider: 'google', model: 'google/gemini-3.8-flash', voice: true, status: 'pending', error: '' }), { status: 200 }))
      : real(input, init)) as typeof fetch;
  return (
    <div style={{ background: 'var(--bg)', color: 'var(--text)', minHeight: '100vh', padding: 16, display: 'grid', gap: 16, alignContent: 'start' }}>
      <FamilyAiCard agent="Luna" />
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        <li className="vault-card">
          <div className="vault-card-head"><div><strong>Google Gemini</strong><p className="muted small">Uses the Gemini key above.</p></div></div>
          <ModelPicker id={'gemini' as never} current={null} onChange={() => undefined} onError={() => undefined} />
        </li>
      </ul>
    </div>
  );
}

const view = location.hash === '#settings' ? <SettingsPreview /> : location.hash === '#shortcut' ? <ShortcutPreview /> : location.hash === '#phone' ? <Phone /> : location.hash === '#chat' ? <ChatPreview /> : location.hash === '#ui3' ? <Ui3Preview /> : location.hash === '#drive' ? <DrivePreview /> : <Gallery />;
createRoot(document.getElementById('root')!).render(view);
