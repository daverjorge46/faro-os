import { useEffect, useRef, useState } from 'react';
import { t } from './i18n.ts';

interface ModelElement extends HTMLElement {
  availableAnimations: string[];
  animationName: string | null;
  paused: boolean;
  play(options?: { repetitions?: number }): void;
  pause(): void;
}

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'model-viewer': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
        alt?: string;
        'camera-controls'?: boolean | string;
        'touch-action'?: string;
        'shadow-intensity'?: string;
        'auto-rotate'?: boolean | string;
        'interaction-prompt'?: string;
      };
    }
  }
}

export const isModel = (name: string) => /\.(glb|gltf)$/i.test(name);

/**
 * A 3D model (glTF / GLB): turn it with a finger or the mouse, pinch to zoom,
 * and play the animations it carries. The viewer is loaded only when a model is opened.
 */
export function ModelView({ src, name }: { src: string; name: string }) {
  const element = useRef<ModelElement | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [animations, setAnimations] = useState<string[]>([]);
  const [current, setCurrent] = useState('');
  const [playing, setPlaying] = useState(false);
  const [turning, setTurning] = useState(false);

  useEffect(() => {
    let live = true;
    import('@google/model-viewer').then(() => live && setReady(true)).catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const node = element.current;
    if (!node || !ready) return;
    const loaded = () => {
      const names = node.availableAnimations ?? [];
      setAnimations(names);
      setCurrent(names[0] ?? '');
    };
    const broken = () => setFailed(true);
    node.addEventListener('load', loaded);
    node.addEventListener('error', broken);
    return () => {
      node.removeEventListener('load', loaded);
      node.removeEventListener('error', broken);
    };
  }, [ready]);

  const choose = (next: string) => {
    const node = element.current;
    if (!node) return;
    setCurrent(next);
    node.animationName = next;
    node.play();
    setPlaying(true);
  };
  const toggle = () => {
    const node = element.current;
    if (!node) return;
    if (playing) node.pause();
    else {
      node.animationName = current || null;
      node.play();
    }
    setPlaying(!playing);
  };

  if (failed) return <p className="muted">{t.modelFailed}</p>;
  if (!ready) return <p className="muted">{t.loading}</p>;
  return (
    <div className="viewer-model">
      <model-viewer
        ref={(node: HTMLElement | null) => {
          element.current = node as ModelElement | null;
        }}
        src={src}
        alt={name}
        camera-controls=""
        touch-action="none"
        shadow-intensity="1"
        interaction-prompt="none"
        {...(turning ? { 'auto-rotate': '' } : {})}
      />
      <div className="viewer-model-bar">
        {animations.length > 0 && (
          <>
            <button type="button" className="viewer-action" onClick={toggle}>
              {playing ? `⏸ ${t.modelPause}` : `▶ ${t.modelPlay}`}
            </button>
            {animations.length > 1 && (
              <select value={current} onChange={(event) => choose(event.target.value)} aria-label={t.modelAnimation}>
                {animations.map((animation) => (
                  <option key={animation} value={animation}>
                    {animation}
                  </option>
                ))}
              </select>
            )}
          </>
        )}
        <button type="button" className={`viewer-action ${turning ? 'on' : ''}`} onClick={() => setTurning(!turning)}>
          ⟳ {t.modelTurn}
        </button>
      </div>
      <p className="muted small">{t.modelHint}</p>
    </div>
  );
}
