import { useEffect, useRef } from 'react';
import type { Backdrop } from './companion-backdrop.ts';
import { type Bit, SCENERY, paintGlyphs, sceneOrder } from './companion-scenery.ts';

/**
 * The background behind the face: the drawing never moves (nothing falls, flies or swims); only
 * small lights twinkle in place (stars, lit windows, fireflies), and not at all when the phone asks
 * for less motion or in the small previews of Settings.
 */
export function BackdropScene({ backdrop, preview = false, light = 1 }: { backdrop: Backdrop; preview?: boolean; light?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    const glyphs = backdrop.glyphs ?? [];
    if (!el || !ctx || (!backdrop.scene && !glyphs.length)) return;
    // Nothing moves: `still` holds every position. The clock keeps going only for the lights that
    // twinkle in place, and stops (one fixed moment) for less motion or a preview.
    const still = true;
    const twinkle = !preview && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    let w = 0;
    let h = 0;
    const size = () => {
      // Not laid out yet (a hidden tile, a panel still opening): nothing to draw. Drawing at zero
      // width made the height infinite, and the city's window loop never ended (the app froze).
      const cw = Math.max(1, el.clientWidth);
      const ch = Math.max(1, el.clientHeight);
      el.width = Math.round(cw * dpr);
      el.height = Math.round(ch * dpr);
      if (preview) {
        // A small preview is drawn as wide as a phone's screen and scaled down to the tile, so its
        // stars, birds and fish keep their real size against the scene, not a crowded close-up.
        const k = cw / 412;
        w = 412;
        h = ch / k;
        ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
        return;
      }
      w = cw;
      h = ch;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    size();
    const tint = backdrop.colors.map((c) => c);
    const light = tint[1] ?? tint[0] ?? '#ffffff';
    // Calm, not crowded: the face in front must stay the first thing the eye finds.
    const many: Record<string, number> = { rain: 60, storm: 70, snow: 45, stars: 80, space: 100, fireflies: 16, bubbles: 9, hearts: 9, confetti: 28, leaves: 12, wind: 14, dots: 0, clouds: 6, fog: 5 };
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const palette = ['#ff5a7a', '#ffd54a', '#4fc3f7', '#81c784', '#ba68c8', '#ff8a50'];
    const make = (n: number): Bit[] => Array.from({ length: n }, () => ({ x: rnd(0, 1), y: rnd(0, 1), r: rnd(0.4, 1), v: rnd(0.5, 1), p: rnd(0, Math.PI * 2), c: palette[Math.floor(Math.random() * palette.length)]! }));
    // Up to three sceneries, one over another: the sky first, then the ground, then what floats in front.
    const layers = backdrop.scene
      .split(' ')
      .filter(Boolean)
      .sort((a, b) => sceneOrder(a) - sceneOrder(b))
      .map((scene) => ({ scene, bits: make(SCENERY[scene]?.bits ?? many[scene] ?? 0) }));
    const glyphBits = make(glyphs.length ? 9 : 0);
    let flash = 0;
    let raf = 0;
    let last = 0;
    const heart = (x: number, y: number, s: number) => {
      ctx.beginPath();
      ctx.moveTo(x, y + s * 0.3);
      ctx.bezierCurveTo(x, y, x - s * 0.5, y, x - s * 0.5, y + s * 0.3);
      ctx.bezierCurveTo(x - s * 0.5, y + s * 0.6, x, y + s * 0.8, x, y + s);
      ctx.bezierCurveTo(x, y + s * 0.8, x + s * 0.5, y + s * 0.6, x + s * 0.5, y + s * 0.3);
      ctx.bezierCurveTo(x + s * 0.5, y, x, y, x, y + s * 0.3);
      ctx.fill();
    };
    let drawnAt = 0;
    const draw = (time: number) => {
      // Twinkling is slow: about twelve frames a second are plenty, and spare the battery.
      if (twinkle && drawnAt && time - drawnAt < 80) {
        raf = requestAnimationFrame(draw);
        return;
      }
      drawnAt = time;
      const t = twinkle ? time / 1000 : 7.3;
      const dt = last ? Math.min(0.05, t - last) : 0.016;
      last = t;
      ctx.clearRect(0, 0, w, h);
      const fall = (b: Bit, speed: number) => {
        b.y += (speed * b.v * dt) / Math.max(1, h / 700);
        if (b.y > 1.05) {
          b.y = -0.05;
          b.x = rnd(0, 1);
        }
      };
      const rise = (b: Bit, speed: number) => {
        b.y -= speed * b.v * dt;
        if (b.y < -0.08) {
          b.y = 1.08;
          b.x = rnd(0, 1);
        }
      };
      for (const { scene, bits } of layers) {
      const scenery = SCENERY[scene];
      if (scenery) {
        ctx.save();
        scenery.paint({ ctx, w, h, t, dt, still: !!still, bits });
        ctx.restore();
        continue;
      }
      switch (scene) {
        case 'rain':
        case 'storm': {
          ctx.strokeStyle = 'rgba(190,215,255,0.32)';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          for (const b of bits) {
            fall(b, still ? 0 : 1.1);
            const x = b.x * w;
            const y = b.y * h;
            ctx.moveTo(x, y);
            ctx.lineTo(x - 4, y + 16 * b.r);
          }
          ctx.stroke();
          if (scene === 'storm' && !still) {
            if (Math.random() < 0.004) flash = 1;
            if (flash > 0) {
              ctx.fillStyle = `rgba(220,230,255,${flash * 0.18})`;
              ctx.fillRect(0, 0, w, h);
              flash -= dt * 2.5;
            }
          }
          break;
        }
        case 'snow':
          ctx.fillStyle = 'rgba(255,255,255,0.55)';
          for (const b of bits) {
            fall(b, still ? 0 : 0.12);
            const x = b.x * w;
            ctx.beginPath();
            ctx.arc(x, b.y * h, 1.2 + b.r * 2.4, 0, Math.PI * 2);
            ctx.fill();
          }
          break;
        case 'stars':
        case 'space':
          for (const b of bits) {
            const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * (1 + b.v) + b.p));
            ctx.fillStyle = `rgba(255,255,255,${a})`;
            ctx.beginPath();
            ctx.arc(b.x * w, b.y * h, 0.5 + b.r * 1.3, 0, Math.PI * 2);
            ctx.fill();
          }
          if (scene === 'space') {
            const g = ctx.createRadialGradient(w * 0.75, h * 0.25, 0, w * 0.75, h * 0.25, w * 0.5);
            g.addColorStop(0, 'rgba(160,110,255,0.18)');
            g.addColorStop(1, 'rgba(160,110,255,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
          }
          break;
        case 'fireflies':
          for (const b of bits) {
            const x = b.x * w;
            const y = b.y * h;
            const a = 0.3 + 0.6 * (0.5 + 0.5 * Math.sin(t * 2 * b.v + b.p));
            const g = ctx.createRadialGradient(x, y, 0, x, y, 12);
            g.addColorStop(0, `rgba(230,255,140,${a})`);
            g.addColorStop(1, 'rgba(230,255,140,0)');
            ctx.fillStyle = g;
            ctx.fillRect(x - 12, y - 12, 24, 24);
          }
          break;
        case 'bubbles':
          ctx.strokeStyle = 'rgba(200,235,255,0.4)';
          ctx.lineWidth = 1.5;
          for (const b of bits) {
            rise(b, still ? 0 : 0.06);
            ctx.beginPath();
            ctx.arc(b.x * w, b.y * h, 5 + b.r * 10, 0, Math.PI * 2);
            ctx.stroke();
          }
          break;
        case 'hearts':
          for (const b of bits) {
            rise(b, still ? 0 : 0.05);
            ctx.fillStyle = 'rgba(255,120,170,0.26)';
            heart(b.x * w, b.y * h, 12 + b.r * 18);
          }
          break;
        case 'confetti':
          for (const b of bits) {
            fall(b, still ? 0 : 0.18);
            ctx.save();
            ctx.translate(b.x * w, b.y * h);
            ctx.rotate(b.p);
            ctx.fillStyle = b.c;
            ctx.globalAlpha = 0.55;
            ctx.fillRect(-4, -2, 8, 4);
            ctx.restore();
          }
          break;
        case 'leaves':
          for (const b of bits) {
            fall(b, still ? 0 : 0.09);
            ctx.save();
            ctx.translate(b.x * w, b.y * h);
            ctx.rotate(Math.sin(b.p) * 0.9);
            ctx.fillStyle = ['rgba(230,140,50,0.5)', 'rgba(200,80,40,0.5)', 'rgba(240,190,70,0.5)'][Math.floor(b.r * 3) % 3]!;
            ctx.beginPath();
            ctx.ellipse(0, 0, 9, 4.5, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          break;
        case 'wind':
          ctx.strokeStyle = 'rgba(220,240,255,0.25)';
          ctx.lineWidth = 1.5;
          for (const b of bits) {
            b.x += (still ? 0 : 0.35) * b.v * dt;
            if (b.x > 1.2) {
              b.x = -0.3;
              b.y = rnd(0, 1);
            }
            ctx.beginPath();
            ctx.moveTo(b.x * w, b.y * h);
            ctx.quadraticCurveTo(b.x * w + 40, b.y * h - 8 * Math.sin(b.p), b.x * w + 90 * b.r, b.y * h);
            ctx.stroke();
          }
          break;
        case 'clouds':
        case 'fog':
          for (const b of bits) {
            b.x += (still ? 0 : 0.012) * b.v * dt;
            if (b.x > 1.3) b.x = -0.3;
            const x = b.x * w;
            const y = (scene === 'fog' ? 0.35 + b.y * 0.6 : b.y * 0.6) * h;
            const r = (scene === 'fog' ? 0.6 : 0.35) * w * (0.6 + b.r * 0.6);
            const g = ctx.createRadialGradient(x, y, 0, x, y, r);
            g.addColorStop(0, `rgba(235,240,250,${scene === 'fog' ? 0.14 : 0.16})`);
            g.addColorStop(1, 'rgba(235,240,250,0)');
            ctx.fillStyle = g;
            ctx.fillRect(x - r, y - r, r * 2, r * 2);
          }
          break;
        case 'sun': {
          const x = w * 0.82;
          const y = h * 0.14;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(still ? 0 : t * 0.08);
          ctx.fillStyle = 'rgba(255,220,120,0.12)';
          for (let i = 0; i < 12; i++) {
            ctx.rotate(Math.PI / 6);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(w * 0.9, -w * 0.06);
            ctx.lineTo(w * 0.9, w * 0.06);
            ctx.fill();
          }
          ctx.restore();
          const g = ctx.createRadialGradient(x, y, 0, x, y, w * 0.22);
          g.addColorStop(0, 'rgba(255,236,160,0.65)');
          g.addColorStop(1, 'rgba(255,200,90,0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
          break;
        }
        case 'aurora':
          for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            for (let x = 0; x <= w; x += 12) {
              const y = h * (0.22 + i * 0.09) + Math.sin(x / w * 5 + (still ? 0 : t * 0.4) + i * 1.7) * h * 0.05;
              if (x === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = ['rgba(80,255,190,0.22)', 'rgba(120,180,255,0.18)', 'rgba(200,120,255,0.16)'][i]!;
            ctx.lineWidth = h * 0.06;
            ctx.lineCap = 'round';
            ctx.stroke();
          }
          break;
        case 'waves':
        case 'ocean':
          for (let i = 0; i < 4; i++) {
            ctx.beginPath();
            ctx.moveTo(0, h);
            for (let x = 0; x <= w; x += 10) ctx.lineTo(x, h * (0.72 + i * 0.07) + Math.sin(x / w * 6 + (still ? 0 : t * (0.6 + i * 0.2)) + i) * h * 0.018);
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fillStyle = `rgba(120,200,255,${0.08 + i * 0.03})`;
            ctx.fill();
          }
          break;
        case 'sunset': {
          const g = ctx.createRadialGradient(w / 2, h * 0.8, 0, w / 2, h * 0.8, w * 0.45);
          g.addColorStop(0, 'rgba(255,190,110,0.45)');
          g.addColorStop(1, 'rgba(255,120,80,0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = 'rgba(20,6,24,0.45)';
          ctx.fillRect(0, h * 0.86, w, h * 0.14);
          break;
        }
        case 'forest':
          for (let i = 0; i < 3; i++) {
            ctx.fillStyle = `rgba(4,16,8,${0.25 + i * 0.15})`;
            for (let x = -20 + i * 23; x < w + 40; x += 46) {
              const th = h * (0.18 + ((x * 7 + i * 13) % 37) / 300);
              const base = h * (0.88 + i * 0.04);
              ctx.beginPath();
              ctx.moveTo(x, base - th);
              ctx.lineTo(x - 22, base);
              ctx.lineTo(x + 22, base);
              ctx.fill();
            }
          }
          break;
        case 'dots': {
          const gap = 34;
          for (let y = gap / 2; y < h; y += gap)
            for (let x = gap / 2; x < w; x += gap) {
              const a = 0.08 + 0.1 * (0.5 + 0.5 * Math.sin((still ? 0 : t * 1.2) - (x + y) / 120));
              ctx.fillStyle = `color-mix(in srgb, ${light} 70%, #fff)`;
              ctx.globalAlpha = a;
              ctx.beginPath();
              ctx.arc(x, y, 3, 0, Math.PI * 2);
              ctx.fill();
            }
          ctx.globalAlpha = 1;
          break;
        }
        case 'stripes': {
          ctx.save();
          ctx.globalAlpha = 0.09;
          ctx.fillStyle = '#ffffff';
          const off = still ? 0 : (t * 14) % 60;
          for (let x = -h - 60 + off; x < w + h; x += 60) {
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x + 26, 0);
            ctx.lineTo(x + 26 + h, h);
            ctx.lineTo(x + h, h);
            ctx.fill();
          }
          ctx.restore();
          break;
        }
      }
      }
      if (glyphs.length) paintGlyphs({ ctx, w, h, t, dt, still: !!still, bits: glyphBits }, glyphs);
      if (twinkle) raf = requestAnimationFrame(draw);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      last = 0;
      if (!document.hidden) raf = requestAnimationFrame(draw);
    };
    start();
    const resized = () => {
      size();
      start();
    };
    window.addEventListener('resize', resized);
    document.addEventListener('visibilitychange', start);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resized);
      document.removeEventListener('visibilitychange', start);
    };
  }, [backdrop, preview]);
  // The drawing itself never moves: the hour only makes it a little darker at night, clearer by day.
  return <canvas ref={canvas} className="companion-backdrop" aria-hidden="true" style={light === 1 ? undefined : { filter: `brightness(${light.toFixed(2)})` }} />;
}

