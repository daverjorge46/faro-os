import type React from 'react';

/**
 * Scenes for the Companion screen, in its own style: glowing line drawings on the soft sky, with
 * a little movement (rain falling, snow drifting, clouds passing, notes floating up). Drawn with
 * SVG and CSS only: no pictures, no timers, light on the phone.
 */

export const WEATHER_KINDS = ['sun', 'partly', 'cloudy', 'rain', 'storm', 'snow', 'fog', 'wind', 'night'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];

const WEATHER_WORDS: Record<WeatherKind, string[]> = {
  sun: ['sun', 'sunny', 'clear', 'sol', 'soleado', 'despejado'],
  partly: ['partly', 'parcial', 'intervalos', 'nubes y sol', 'some clouds'],
  cloudy: ['cloudy', 'clouds', 'cloud', 'nublado', 'nubes', 'nube', 'overcast'],
  rain: ['rain', 'rainy', 'lluvia', 'llueve', 'lluvioso', 'drizzle', 'llovizna', 'showers'],
  storm: ['storm', 'thunder', 'tormenta', 'truenos', 'rayos'],
  snow: ['snow', 'nieve', 'nieva', 'snowy'],
  fog: ['fog', 'mist', 'niebla', 'neblina', 'bruma'],
  wind: ['wind', 'windy', 'viento', 'ventoso', 'aire'],
  night: ['night', 'noche', 'moon', 'luna', 'clear night'],
};

/** "rain 18", "lluvia", "storm -3": the kind and the temperature, if given. */
export function parseWeather(text: string | undefined): { kind: WeatherKind | null; temp: number | null } {
  const said = (text ?? '').toLowerCase().trim();
  const temp = /(-?\d{1,2})\s*°?/.exec(said);
  const words = said.replace(/-?\d+\s*°?/g, ' ').trim();
  const kind = (Object.entries(WEATHER_WORDS) as Array<[WeatherKind, string[]]>).find(([id, list]) => id === words || list.some((w) => words === w || words.split(/\s+/).includes(w)))?.[0] ?? null;
  return { kind, temp: temp ? Number(temp[1]) : null };
}

/** The phone's reading (clear, cloudy, fog, rain, snow, storm) as a scene, day or night. */
export function weatherFromSky(weather: string, night: boolean): WeatherKind {
  if (weather === 'clear' || !weather) return night ? 'night' : 'sun';
  return (WEATHER_KINDS as readonly string[]).includes(weather) ? (weather as WeatherKind) : night ? 'night' : 'sun';
}

/** Positions that look scattered but are the same every time (no randomness, no re-render jumps). */
const spread = (i: number, _n: number, seed = 1) => {
  const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

const CLOUD = 'M30 70 a18 18 0 0 1 4 -35 a24 24 0 0 1 45 -6 a17 17 0 0 1 22 18 a16 16 0 0 1 -3 23 z';

function Cloud({ x, y, s, dark, drift = true }: { x: number; y: number; s: number; dark?: boolean; drift?: boolean }) {
  return (
    <g className={drift ? 'sc-drift' : undefined} style={{ '--x': `${x}px`, '--y': `${y}px` } as React.CSSProperties}>
      <path d={CLOUD} transform={`translate(${x} ${y}) scale(${s})`} className={dark ? 'sc-line sc-cloud dark' : 'sc-line sc-cloud'} />
    </g>
  );
}

function Sun({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g className="sc-sun" style={{ transformOrigin: `${x}px ${y}px` }}>
      <circle cx={x} cy={y} r={r} className="sc-line sc-warm" />
      {Array.from({ length: 10 }, (_, i) => {
        const a = (i / 10) * Math.PI * 2;
        return <line key={i} x1={x + Math.cos(a) * (r + 10)} y1={y + Math.sin(a) * (r + 10)} x2={x + Math.cos(a) * (r + 24)} y2={y + Math.sin(a) * (r + 24)} className="sc-line sc-warm sc-ray" />;
      })}
    </g>
  );
}

function Drops({ n, kind }: { n: number; kind: 'rain' | 'snow' }) {
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const x = 40 + spread(i, n) * 240;
        const delay = -spread(i, n, 3) * (kind === 'rain' ? 1.1 : 6);
        return kind === 'rain' ? (
          <line key={i} x1={x} y1={150} x2={x - 4} y2={164} className="sc-line sc-cold sc-drop" style={{ animationDelay: `${delay}s` }} />
        ) : (
          <text key={i} x={x} y={150} className="sc-flake" style={{ animationDelay: `${delay}s` }}>
            {i % 3 ? '✻' : '❄'}
          </text>
        );
      })}
    </g>
  );
}

function WeatherArt({ kind }: { kind: WeatherKind }) {
  switch (kind) {
    case 'sun':
      return <Sun x={160} y={140} r={44} />;
    case 'night':
      return (
        <g>
          <path d="M190 90 a60 60 0 1 0 0 110 a46 46 0 1 1 0 -110 z" className="sc-line sc-moon" />
          {Array.from({ length: 9 }, (_, i) => (
            <text key={i} x={30 + spread(i, 9) * 260} y={40 + spread(i, 9, 5) * 120} className="sc-star" style={{ animationDelay: `${-spread(i, 9, 2) * 3}s` }}>
              ✦
            </text>
          ))}
        </g>
      );
    case 'partly':
      return (
        <g>
          <Sun x={130} y={110} r={32} />
          <Cloud x={110} y={95} s={1.2} />
        </g>
      );
    case 'cloudy':
      return (
        <g>
          <Cloud x={40} y={60} s={1} />
          <Cloud x={120} y={95} s={1.3} />
        </g>
      );
    case 'rain':
      return (
        <g>
          <Drops n={16} kind="rain" />
          <Cloud x={75} y={40} s={1.5} drift={false} />
        </g>
      );
    case 'storm':
      return (
        <g>
          <Drops n={12} kind="rain" />
          <Cloud x={75} y={40} s={1.5} dark drift={false} />
          <path d="M165 150 l-18 34 h16 l-12 32 l34 -44 h-17 l12 -22 z" className="sc-line sc-bolt" />
        </g>
      );
    case 'snow':
      return (
        <g>
          <Drops n={14} kind="snow" />
          <Cloud x={75} y={40} s={1.5} drift={false} />
        </g>
      );
    case 'fog':
      return (
        <g>
          {[110, 140, 170, 200].map((y, i) => (
            <path key={y} d={`M${40 + i * 6} ${y} q30 -10 60 0 t60 0 t60 0 t60 0`} className="sc-line sc-mist" style={{ animationDelay: `${-i * 1.5}s` }} />
          ))}
        </g>
      );
    case 'wind':
      return (
        <g>
          {[100, 145, 190].map((y, i) => (
            <path key={y} d={`M40 ${y} h170 a22 22 0 1 0 -22 -22`} className="sc-line sc-cold sc-gust" style={{ animationDelay: `${-i * 0.8}s` }} />
          ))}
        </g>
      );
  }
}

/** The weather, big: the drawing, the temperature and a short line ("Coge paraguas"). */
export function WeatherScene({ kind, temp, label }: { kind: WeatherKind; temp: number | null; label: string }) {
  return (
    <div className={`companion-scene weather-${kind}`} role="img" aria-label={`${label}${temp !== null ? `, ${temp}°` : ''}`}>
      <svg viewBox="0 0 320 260" className="scene-art" aria-hidden="true">
        <WeatherArt kind={kind} />
      </svg>
      {temp !== null && <div className="scene-temp">{temp}°</div>}
      <div className="scene-label">{label}</div>
    </div>
  );
}

/** While music plays: notes floating up and bars moving, behind the face. */
export function MusicLayer() {
  const notes = ['♪', '♫', '♬', '♩'];
  return (
    <div className="companion-music" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => (
        <span key={i} className="music-note" style={{ left: `${8 + spread(i, 10) * 84}%`, animationDelay: `${-spread(i, 10, 4) * 7}s`, fontSize: `${22 + spread(i, 10, 2) * 22}px` }}>
          {notes[i % notes.length]}
        </span>
      ))}
      <div className="music-bars">
        {Array.from({ length: 9 }, (_, i) => (
          <span key={i} style={{ animationDelay: `${-spread(i, 9, 6) * 1.2}s` }} />
        ))}
      </div>
    </div>
  );
}
