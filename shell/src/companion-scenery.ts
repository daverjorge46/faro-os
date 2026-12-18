/**
 * Drawn sceneries for the animated screen's background: a city at night, the moon, mountains, a
 * beach, fireworks… Each is painted with lines and shapes on the canvas (never a picture), softly
 * and mostly dark, so the face in front always stays easy to read. They can be layered: a sky
 * thing, a ground thing and something floating ("city stars moon").
 */

export interface Bit {
  x: number;
  y: number;
  r: number;
  v: number;
  p: number;
  c: string;
}

export interface Paint {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  /** Seconds since the page opened. */
  t: number;
  dt: number;
  /** The phone asked for less motion: nothing moves. */
  still: boolean;
  bits: Bit[];
}

interface Scenery {
  /** How many moving bits it needs. */
  bits: number;
  /** 0 the sky, 1 the ground, 2 what floats in front of both. */
  z: 0 | 1 | 2;
  paint(p: Paint): void;
}

/** The same "random" number for the same place every frame, so skylines and ridges stay put. */
const hash = (i: number, salt = 0): number => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const stars = ({ ctx, w, h, t, still }: Paint, many: number, salt: number, top = 0.7): void => {
  for (let i = 0; i < many; i++) {
    const a = still ? 0.55 : 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(t * (0.8 + hash(i, salt + 2)) + i));
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.beginPath();
    ctx.arc(hash(i, salt) * w, hash(i, salt + 1) * h * top, 0.5 + hash(i, salt + 3) * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
};

const city: Scenery = {
  bits: 0,
  z: 1,
  paint({ ctx, w, h, t, still }) {
    // Three rows of buildings, the far ones paler and taller; windows that go on and off slowly.
    for (let row = 0; row < 3; row++) {
      const unit = Math.max(26, w / (9 + row * 3));
      const tall = [0.34, 0.25, 0.16][row]!;
      ctx.fillStyle = ['rgba(18,22,44,0.55)', 'rgba(10,13,30,0.75)', 'rgba(4,6,16,0.92)'][row]!;
      let x = -unit * hash(row, 9);
      for (let i = 0; x < w; i++) {
        const bw = unit * (0.7 + hash(i, row) * 0.9);
        const bh = h * tall * (0.45 + hash(i, row + 5) * 0.75);
        const top = h - bh;
        ctx.fillRect(x, top, bw - 2, bh);
        // A few roofs carry an antenna or a stepped top.
        if (hash(i, row + 11) > 0.72) ctx.fillRect(x + bw * 0.45, top - bh * 0.12, 2, bh * 0.12);
        else if (hash(i, row + 11) < 0.2) ctx.fillRect(x + bw * 0.2, top - 6, bw * 0.6 - 2, 6);
        const cols = Math.max(2, Math.floor(bw / 9));
        const rows = Math.max(2, Math.floor(bh / 12));
        const gapX = (bw - 2) / cols;
        const gapY = bh / rows;
        for (let cx = 0; cx < cols; cx++)
          for (let cy = 0; cy < rows; cy++) {
            const id = i * 131 + cx * 17 + cy * 7 + row * 1000;
            if (hash(id, 3) > 0.42) continue;
            const blink = still ? 1 : 0.5 + 0.5 * Math.sin(t * (0.05 + hash(id, 4) * 0.12) + hash(id, 5) * 40);
            if (blink < 0.25) continue;
            ctx.fillStyle = hash(id, 6) > 0.8 ? `rgba(150,220,255,${0.3 + row * 0.12})` : `rgba(255,214,130,${0.28 + row * 0.14})`;
            ctx.fillRect(x + cx * gapX + gapX * 0.28, top + cy * gapY + gapY * 0.3, Math.max(1.5, gapX * 0.42), Math.max(2, gapY * 0.36));
          }
        ctx.fillStyle = ['rgba(18,22,44,0.55)', 'rgba(10,13,30,0.75)', 'rgba(4,6,16,0.92)'][row]!;
        x += bw;
      }
    }
  },
};

const moon: Scenery = {
  bits: 0,
  z: 0,
  paint({ ctx, w, h }) {
    const x = w * 0.8;
    const y = h * 0.15;
    const r = Math.min(w, h) * 0.075;
    const g = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 3.2);
    g.addColorStop(0, 'rgba(255,250,220,0.28)');
    g.addColorStop(1, 'rgba(255,250,220,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r * 3.2, y - r * 3.2, r * 6.4, r * 6.4);
    ctx.fillStyle = 'rgba(250,244,214,0.9)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(190,184,160,0.5)';
    for (const [dx, dy, s] of [[-0.3, -0.2, 0.2], [0.25, 0.1, 0.26], [-0.1, 0.4, 0.14], [0.4, -0.35, 0.1]] as const) {
      ctx.beginPath();
      ctx.arc(x + dx * r, y + dy * r, s * r, 0, Math.PI * 2);
      ctx.fill();
    }
  },
};

const mountains: Scenery = {
  bits: 0,
  z: 1,
  paint({ ctx, w, h }) {
    for (let row = 0; row < 3; row++) {
      const base = h * (0.7 + row * 0.1);
      const tall = h * (0.26 - row * 0.06);
      const peaks: Array<[number, number]> = [];
      const step = w / (4 + row * 2);
      for (let i = -1, x = -step * hash(row, 21); x < w + step; i++, x += step * (0.7 + hash(i, row + 22) * 0.6)) peaks.push([x, base - tall * (0.45 + hash(i, row + 23) * 0.55)]);
      ctx.fillStyle = ['rgba(60,70,110,0.5)', 'rgba(30,38,70,0.72)', 'rgba(10,14,30,0.9)'][row]!;
      ctx.beginPath();
      ctx.moveTo(-10, h);
      let px = -10;
      for (const [x, y] of peaks) {
        ctx.lineTo((px + x) / 2, base);
        ctx.lineTo(x, y);
        px = x;
      }
      ctx.lineTo(w + 10, base);
      ctx.lineTo(w + 10, h);
      ctx.fill();
      // Snow on the far peaks.
      if (row === 0) {
        ctx.fillStyle = 'rgba(235,242,255,0.55)';
        for (const [x, y] of peaks) {
          const s = (base - y) * 0.22;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - s * 0.55, y + s);
          ctx.lineTo(x - s * 0.15, y + s * 0.7);
          ctx.lineTo(x + s * 0.2, y + s * 1.05);
          ctx.lineTo(x + s * 0.55, y + s);
          ctx.fill();
        }
      }
    }
  },
};

const desert: Scenery = {
  bits: 0,
  z: 1,
  paint({ ctx, w, h }) {
    for (let row = 0; row < 3; row++) {
      ctx.fillStyle = ['rgba(190,120,60,0.4)', 'rgba(140,82,40,0.6)', 'rgba(70,38,18,0.85)'][row]!;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 10) ctx.lineTo(x, h * (0.78 + row * 0.07) + Math.sin(x / w * (3 + row * 1.5) + row * 2.1) * h * 0.035);
      ctx.lineTo(w, h);
      ctx.fill();
    }
    // Cactuses on the near dune.
    ctx.strokeStyle = 'rgba(16,36,22,0.9)';
    ctx.lineCap = 'round';
    for (const fx of [0.14, 0.7, 0.9]) {
      const x = fx * w;
      const s = h * (0.07 + hash(fx * 100, 31) * 0.04);
      const y = h * 0.95;
      ctx.lineWidth = s * 0.22;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - s);
      ctx.moveTo(x, y - s * 0.45);
      ctx.lineTo(x - s * 0.32, y - s * 0.45);
      ctx.lineTo(x - s * 0.32, y - s * 0.75);
      ctx.moveTo(x, y - s * 0.3);
      ctx.lineTo(x + s * 0.32, y - s * 0.3);
      ctx.lineTo(x + s * 0.32, y - s * 0.62);
      ctx.stroke();
    }
  },
};

const beach: Scenery = {
  bits: 0,
  z: 1,
  paint({ ctx, w, h, t, still }) {
    // The sea, its foam, the sand and a palm.
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 10) ctx.lineTo(x, h * (0.74 + i * 0.045) + Math.sin(x / w * 7 + (still ? 0 : t * (0.5 + i * 0.2)) + i * 1.3) * h * 0.012);
      ctx.lineTo(w, h);
      ctx.fillStyle = `rgba(90,190,230,${0.14 + i * 0.07})`;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 10) ctx.lineTo(x, h * 0.9 + Math.sin(x / w * 4 + (still ? 0 : Math.sin(t * 0.5) * 0.6)) * h * 0.012 - (x / w) * h * 0.03);
    ctx.lineTo(w, h);
    ctx.fillStyle = 'rgba(214,180,120,0.6)';
    ctx.fill();
    const x = w * 0.13;
    const y = h * 0.93;
    const s = h * 0.24;
    const sway = still ? 0 : Math.sin(t * 0.7) * 0.04;
    ctx.strokeStyle = 'rgba(30,20,12,0.9)';
    ctx.lineWidth = s * 0.05;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + s * 0.12, y - s * 0.5, x + s * 0.3, y - s);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(14,44,26,0.9)';
    ctx.lineWidth = s * 0.045;
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI * 0.95 + (i / 5) * Math.PI * 0.9 + sway;
      ctx.beginPath();
      ctx.moveTo(x + s * 0.3, y - s);
      ctx.quadraticCurveTo(x + s * 0.3 + Math.cos(a) * s * 0.3, y - s + Math.sin(a) * s * 0.3 - s * 0.08, x + s * 0.3 + Math.cos(a) * s * 0.5, y - s + Math.sin(a) * s * 0.28 + s * 0.12);
      ctx.stroke();
    }
  },
};

const rainbow: Scenery = {
  bits: 0,
  z: 0,
  paint({ ctx, w, h }) {
    const r = Math.max(w * 0.62, h * 0.5);
    const band = r * 0.045;
    ctx.lineWidth = band;
    ['#ff5a5a', '#ff9f43', '#ffe066', '#5fe08a', '#5aa9ff', '#b48cff'].forEach((c, i) => {
      ctx.strokeStyle = c;
      ctx.globalAlpha = 0.26;
      ctx.beginPath();
      ctx.arc(w / 2, h * 1.02, r - i * band, Math.PI, Math.PI * 2);
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  },
};

const fireworks: Scenery = {
  bits: 6,
  z: 0,
  paint({ ctx, w, h, t, still, bits }) {
    bits.forEach((b, i) => {
      const period = 2.6 + b.v * 2.2;
      const at = still ? 0.45 : ((t + b.p * 3) % period) / period;
      const round = still ? 0 : Math.floor((t + b.p * 3) / period);
      const x = (0.12 + hash(i, round + 41) * 0.76) * w;
      const y = (0.1 + hash(i, round + 42) * 0.34) * h;
      const size = Math.min(w, h) * (0.1 + hash(i, round + 43) * 0.1);
      if (at < 0.25) {
        // The rocket going up.
        const k = at / 0.25;
        ctx.strokeStyle = 'rgba(255,230,180,0.5)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, h - (h - y) * k);
        ctx.lineTo(x, h - (h - y) * Math.max(0, k - 0.12));
        ctx.stroke();
        return;
      }
      const k = (at - 0.25) / 0.75;
      const reach = size * (1 - (1 - k) ** 3);
      ctx.fillStyle = b.c;
      ctx.strokeStyle = b.c;
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.globalAlpha = Math.max(0, Math.min(1, 1.5 * (1 - k)));
      for (let j = 0; j < 26; j++) {
        const a = (j / 26) * Math.PI * 2 + i;
        const d = reach * (0.7 + hash(j, i) * 0.3);
        const px = x + Math.cos(a) * d;
        const py = y + Math.sin(a) * d + k * k * size * 0.35;
        // A short trail behind each spark, then the spark.
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * d * 0.72, y + Math.sin(a) * d * 0.72 + k * k * size * 0.3);
        ctx.lineTo(px, py);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    });
  },
};

const balloons: Scenery = {
  bits: 9,
  z: 2,
  paint({ ctx, w, h, t, dt, still, bits }) {
    for (const b of bits) {
      b.y -= (still ? 0 : 0.035) * b.v * dt;
      if (b.y < -0.2) {
        b.y = 1.15;
        b.x = Math.random();
      }
      const x = (b.x + Math.sin(t * 0.6 + b.p) * 0.015) * w;
      const y = b.y * h;
      const r = 13 + b.r * 12;
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y + r * 1.2);
      ctx.quadraticCurveTo(x + Math.sin(t + b.p) * 6, y + r * 2.2, x, y + r * 3.2);
      ctx.stroke();
      ctx.fillStyle = b.c;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 1.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(x - r * 0.35, y - r * 0.45, r * 0.18, r * 0.3, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  },
};

const meteors: Scenery = {
  bits: 3,
  z: 0,
  paint(p) {
    const { ctx, w, h, t, still, bits } = p;
    stars(p, 70, 51);
    bits.forEach((b, i) => {
      const period = 3.5 + b.v * 4;
      const at = still ? 0.2 : ((t + b.p * 5) % period) / period;
      if (at > 0.3) return;
      const k = at / 0.3;
      const round = still ? 0 : Math.floor((t + b.p * 5) / period);
      const x = (0.25 + hash(i, round + 52) * 0.85) * w - k * w * 0.4;
      const y = hash(i, round + 53) * h * 0.35 + k * h * 0.22;
      const g = ctx.createLinearGradient(x, y, x + w * 0.14, y - h * 0.075);
      g.addColorStop(0, `rgba(255,255,255,${0.85 * (1 - k)})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.14, y - h * 0.075);
      ctx.stroke();
    });
  },
};

const fish: Scenery = {
  bits: 9,
  z: 2,
  paint({ ctx, w, h, t, dt, still, bits }) {
    // Light coming down through the water.
    for (let i = 0; i < 4; i++) {
      const x = w * (0.15 + i * 0.24) + (still ? 0 : Math.sin(t * 0.3 + i) * w * 0.03);
      const g = ctx.createLinearGradient(0, 0, 0, h * 0.8);
      g.addColorStop(0, 'rgba(190,235,255,0.1)');
      g.addColorStop(1, 'rgba(190,235,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x - w * 0.03, 0);
      ctx.lineTo(x + w * 0.03, 0);
      ctx.lineTo(x + w * 0.12, h * 0.8);
      ctx.lineTo(x - w * 0.06, h * 0.8);
      ctx.fill();
    }
    bits.forEach((b, i) => {
      const dir = i % 2 ? 1 : -1;
      b.x += dir * (still ? 0 : 0.035) * (0.5 + b.v) * dt;
      if (b.x > 1.15) b.x = -0.15;
      if (b.x < -0.15) b.x = 1.15;
      const x = b.x * w;
      const y = (0.15 + b.y * 0.75) * h + Math.sin(t * 0.8 + b.p) * 6;
      const s = 9 + b.r * 12;
      const wag = still ? 0 : Math.sin(t * 6 * (0.6 + b.v) + b.p) * 0.35;
      ctx.fillStyle = b.c;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.ellipse(x, y, s, s * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - dir * s * 0.8, y);
      ctx.lineTo(x - dir * s * 1.6, y - s * (0.55 + wag));
      ctx.lineTo(x - dir * s * 1.6, y + s * (0.55 - wag));
      ctx.fill();
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = '#0a1220';
      ctx.beginPath();
      ctx.arc(x + dir * s * 0.5, y - s * 0.1, 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    });
  },
};

const lighthouse: Scenery = {
  bits: 0,
  z: 1,
  paint({ ctx, w, h, t, still }) {
    const x = w * 0.84;
    const base = h * 0.9;
    const s = h * 0.26;
    const lamp = base - s;
    // The beam, turning.
    const turn = still ? 0.35 : Math.sin(t * 0.5);
    for (const side of [-1, 1]) {
      const reach = w * 0.9 * Math.abs(side === 1 ? Math.max(0.15, turn) : Math.min(-0.15, turn));
      const g = ctx.createLinearGradient(x, lamp, x + side * reach, lamp);
      g.addColorStop(0, 'rgba(255,236,170,0.34)');
      g.addColorStop(1, 'rgba(255,236,170,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x, lamp);
      ctx.lineTo(x + side * reach, lamp - s * 0.3);
      ctx.lineTo(x + side * reach, lamp + s * 0.3);
      ctx.fill();
    }
    // The sea and the rock.
    ctx.fillStyle = 'rgba(40,90,130,0.35)';
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let px = 0; px <= w; px += 10) ctx.lineTo(px, h * 0.92 + Math.sin(px / w * 8 + (still ? 0 : t * 0.7)) * h * 0.008);
    ctx.lineTo(w, h);
    ctx.fill();
    ctx.fillStyle = 'rgba(8,10,20,0.92)';
    ctx.beginPath();
    ctx.moveTo(x - s * 0.7, h);
    ctx.quadraticCurveTo(x - s * 0.45, base - s * 0.06, x - s * 0.12, base);
    ctx.lineTo(x + s * 0.2, base);
    ctx.quadraticCurveTo(x + s * 0.5, base + s * 0.02, x + s * 0.8, h);
    ctx.fill();
    // The tower, with its stripes, and the lamp room.
    ctx.fillStyle = 'rgba(226,230,240,0.85)';
    ctx.beginPath();
    ctx.moveTo(x - s * 0.11, base);
    ctx.lineTo(x - s * 0.065, lamp + s * 0.08);
    ctx.lineTo(x + s * 0.065, lamp + s * 0.08);
    ctx.lineTo(x + s * 0.11, base);
    ctx.fill();
    ctx.fillStyle = 'rgba(214,70,60,0.85)';
    for (const k of [0.2, 0.55]) {
      const y0 = base - (base - lamp - s * 0.08) * (k + 0.17);
      const y1 = base - (base - lamp - s * 0.08) * k;
      const half = (y: number) => s * (0.065 + 0.045 * ((y - lamp - s * 0.08) / (base - lamp - s * 0.08)));
      ctx.beginPath();
      ctx.moveTo(x - half(y1), y1);
      ctx.lineTo(x - half(y0), y0);
      ctx.lineTo(x + half(y0), y0);
      ctx.lineTo(x + half(y1), y1);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(12,14,26,0.95)';
    ctx.fillRect(x - s * 0.09, lamp + s * 0.06, s * 0.18, s * 0.025);
    ctx.fillStyle = 'rgba(255,236,170,0.95)';
    ctx.fillRect(x - s * 0.05, lamp - s * 0.02, s * 0.1, s * 0.08);
    ctx.fillStyle = 'rgba(12,14,26,0.95)';
    ctx.beginPath();
    ctx.moveTo(x - s * 0.075, lamp - s * 0.02);
    ctx.lineTo(x, lamp - s * 0.1);
    ctx.lineTo(x + s * 0.075, lamp - s * 0.02);
    ctx.fill();
  },
};

const flowers: Scenery = {
  bits: 0,
  z: 1,
  paint({ ctx, w, h, t, still }) {
    ctx.fillStyle = 'rgba(14,50,24,0.75)';
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 10) ctx.lineTo(x, h * 0.93 + Math.sin(x / w * 5) * h * 0.012);
    ctx.lineTo(w, h);
    ctx.fill();
    const colours = ['#ff6f91', '#ffd54a', '#b48cff', '#ff8a50', '#7fd3ff', '#ffffff'];
    const many = Math.max(8, Math.round(w / 42));
    for (let i = 0; i < many; i++) {
      const x = ((i + 0.5 + (hash(i, 61) - 0.5) * 0.6) / many) * w;
      const tall = h * (0.07 + hash(i, 62) * 0.09);
      const lean = (still ? 0 : Math.sin(t * 0.9 + i) * 0.08) * tall;
      const y = h * 0.94;
      ctx.strokeStyle = 'rgba(40,120,60,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x, y - tall * 0.6, x + lean, y - tall);
      ctx.stroke();
      const r = 4 + hash(i, 63) * 4;
      ctx.fillStyle = colours[i % colours.length]!;
      ctx.globalAlpha = 0.7;
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + i;
        ctx.beginPath();
        ctx.arc(x + lean + Math.cos(a) * r, y - tall + Math.sin(a) * r, r * 0.72, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#ffe9a8';
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.arc(x + lean, y - tall, r * 0.55, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  },
};

const birds: Scenery = {
  bits: 7,
  z: 2,
  paint({ ctx, w, h, t, dt, still, bits }) {
    ctx.strokeStyle = 'rgba(235,240,255,0.5)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (const b of bits) {
      b.x += (still ? 0 : 0.05) * (0.6 + b.v) * dt;
      if (b.x > 1.1) {
        b.x = -0.1;
        b.y = Math.random();
      }
      const x = b.x * w;
      const y = (0.06 + b.y * 0.36) * h + Math.sin(t + b.p) * 5;
      const s = 7 + b.r * 8;
      const flap = still ? 0.4 : 0.15 + 0.5 * (0.5 + 0.5 * Math.sin(t * 7 * (0.7 + b.v * 0.5) + b.p));
      ctx.beginPath();
      ctx.moveTo(x - s, y - s * flap);
      ctx.quadraticCurveTo(x - s * 0.4, y - s * flap * 1.2, x, y);
      ctx.quadraticCurveTo(x + s * 0.4, y - s * flap * 1.2, x + s, y - s * flap);
      ctx.stroke();
    }
  },
};

const planets: Scenery = {
  bits: 0,
  z: 0,
  paint(p) {
    const { ctx, w, h, t, still } = p;
    stars(p, 80, 71, 1);
    const unit = Math.min(w, h);
    const ball = (x: number, y: number, r: number, light: string, dark: string) => {
      const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
      g.addColorStop(0, light);
      g.addColorStop(1, dark);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    const drift = still ? 0 : Math.sin(t * 0.2) * unit * 0.01;
    // A ringed planet, a red one and a small blue one.
    const x = w * 0.8;
    const y = h * 0.2 + drift;
    const r = unit * 0.09;
    ctx.strokeStyle = 'rgba(240,214,160,0.5)';
    ctx.lineWidth = r * 0.14;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.8, r * 0.45, -0.35, Math.PI * 0.02, Math.PI * 0.98);
    ctx.stroke();
    ball(x, y, r, 'rgba(240,200,130,0.85)', 'rgba(120,80,40,0.85)');
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.8, r * 0.45, -0.35, Math.PI * 1.02, Math.PI * 1.98);
    ctx.stroke();
    ball(w * 0.16, h * 0.3 - drift, unit * 0.05, 'rgba(255,140,110,0.8)', 'rgba(110,30,30,0.8)');
    ball(w * 0.3, h * 0.8 + drift, unit * 0.03, 'rgba(140,200,255,0.8)', 'rgba(30,60,130,0.8)');
  },
};

export const SCENERY: Record<string, Scenery> = { city, moon, mountains, desert, beach, rainbow, fireworks, balloons, meteors, fish, lighthouse, flowers, birds, planets };

/** Where the older scenes sit when layered with these: 0 the sky, 1 the ground, 2 in front. */
const OLD_Z: Record<string, 0 | 1 | 2> = { stars: 0, space: 0, aurora: 0, sun: 0, sunset: 0, clouds: 0, fog: 0, forest: 1, ocean: 1, waves: 1 };

export const sceneOrder = (scene: string): number => SCENERY[scene]?.z ?? OLD_Z[scene] ?? 2;

/** Emojis floating softly behind the face ("un fondo con gatos y corazones"): any the agent picks. */
export function paintGlyphs({ ctx, w, h, t, dt, still, bits }: Paint, glyphs: string[]): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = 0.5;
  bits.forEach((b, i) => {
    b.y -= (still ? 0 : 0.03) * b.v * dt;
    if (b.y < -0.1) {
      b.y = 1.1;
      b.x = Math.random();
    }
    ctx.font = `${Math.round(22 + b.r * 22)}px system-ui, "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    ctx.fillText(glyphs[i % glyphs.length]!, (b.x + Math.sin(t * 0.5 + b.p) * 0.02) * w, b.y * h);
  });
  ctx.globalAlpha = 1;
}
