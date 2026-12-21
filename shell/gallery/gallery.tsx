/**
 * Every look of the animated screen on one page: each face big and in the corner (small), the
 * things it draws, games with Spanish options, cards. Built with `npm run gallery` and checked by
 * eye (or screenshot) after any change to the screen, so one change does not quietly break another.
 */
import type React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '../src/styles.css';
import { FACES as ASKABLE_FACES } from '../../core/src/modes.ts';
import { LiveFace } from '../src/companion-face.tsx';
import { FACES } from '../src/companion-poses.ts';
import { CardView, ShowStage, type Card } from '../src/companion-stage.tsx';
import { parseShow } from '../src/companion-shows.ts';
import { Companion } from '../src/Companion.tsx';
import { ModePicker } from '../src/ModePicker.tsx';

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
  const jobs = { jobs: [{ id: 'a', name: 'Resumen de correo', state: { nextRunAtMs: Date.now() + 3_600_000 } }, { id: 'b', name: 'Informe de YouTube', state: { nextRunAtMs: Date.now() + 86_400_000 } }] };
  return (
    <>
    <Companion
      agent="Norton"
      call="off"
      muted={false}
      answer=""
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
    </>
  );
}

createRoot(document.getElementById('root')!).render(location.hash === '#phone' ? <Phone /> : <Gallery />);
