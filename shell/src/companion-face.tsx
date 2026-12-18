import { useEffect, useRef } from 'react';

/**
 * The Companion's living face, drawn on a canvas from a few numbers (the way Anki's Vector does
 * it): two glowing eyes with lids, and a mouth. Each expression is a set of target numbers, and
 * every frame the face moves a little towards them, so it changes smoothly from any face to any
 * other. Layers run on top whatever the expression: it breathes, blinks, glances around, moves its
 * mouth with the agent's real voice, and shows what it is working on.
 */

/** The numbers of a face. Sizes are fractions of the face's box (its height). */
export interface Pose {
  eyeW: number;
  eyeH: number;
  /** 0 square … 1 fully round. */
  round: number;
  /** Eyes leaning (radians): positive brings the inner corners down. */
  tilt: number;
  /** How far the upper lids close (0 open … 1 shut). */
  lidTop: number;
  /** The upper lids' slant: +1 angry (inner corners down), −1 sad (outer corners down). */
  lidAngle: number;
  /** A happy squint: the lower lids rise as a curve (0 … 1). */
  lidBot: number;
  /** The right eye's size against the left (confused, silly). */
  asym: number;
  /** The right eye closed (a wink, 0 … 1). */
  wink: number;
  gazeX: number;
  gazeY: number;
  mouthW: number;
  /** 0 closed … 1 wide open. */
  mouthOpen: number;
  /** −1 frown … 1 smile. */
  mouthCurve: number;
  /** The eyebrows: how much they show (0 … 1), how high (− up, + down), their slant (+1 angry, −1 sad)
   * and how much higher the right one sits (a doubt, a question). */
  browOn: number;
  browY: number;
  browAngle: number;
  browAsym: number;
  /** The pupil, a dark spot with a bright glint that brings the eye to life (0 none … 1 big). */
  pupil: number;
  /** A smiling eye: the eye becomes an upturned arch, ^ ^ (0 … 1). */
  arc: number;
}

export type Extra = 'hearts' | 'tears' | 'zzz' | 'blush' | 'sweat' | 'stars' | 'question' | 'dots' | 'ring' | 'tongue' | 'note';

const BASE: Pose = { eyeW: 0.2, eyeH: 0.27, round: 0.5, tilt: 0, lidTop: 0, lidAngle: 0, lidBot: 0, asym: 1, wink: 0, gazeX: 0, gazeY: 0, mouthW: 0.14, mouthOpen: 0, mouthCurve: 0.45, browOn: 0, browY: 0, browAngle: 0, browAsym: 0, pupil: 0.42, arc: 0 };

const P = (p: Partial<Pose>, extras: Extra[] = []): { pose: Pose; extras: Extra[] } => ({ pose: { ...BASE, ...p }, extras });

const REST = P({});

/** Every face the agent can make, as numbers. */
export const POSES: Record<string, { pose: Pose; extras: Extra[] }> = {
  rest: P({}),
  listening: P({ eyeW: 0.21, eyeH: 0.31, round: 0.55, mouthW: 0.1, mouthCurve: 0.3, browOn: 0.55, browY: -0.035, pupil: 0.46 }, ['ring']),
  thinking: P({ eyeH: 0.22, lidTop: 0.22, gazeX: 0.07, gazeY: -0.07, mouthW: 0.07, mouthCurve: 0, browOn: 1, browY: 0.01, browAngle: 0.15, browAsym: 0.06 }, ['dots']),
  working: P({ eyeH: 0.23, lidTop: 0.18, lidBot: 0.12, mouthW: 0.09, mouthCurve: 0.2, gazeY: 0.02, browOn: 0.6, browAngle: 0.25, pupil: 0.38 }),
  talking: P({ browOn: 0.35, browY: -0.015 }),
  muted: P({ lidTop: 0.45, mouthW: 0.1, mouthCurve: 0 }),
  sleeping: P({ lidTop: 0.94, mouthW: 0.07, mouthCurve: 0.2, gazeY: 0.03 }, ['zzz']),
  sleepy: P({ lidTop: 0.75, mouthW: 0.07, mouthCurve: 0.1, browOn: 0.5, browY: 0.03, browAngle: -0.3 }, ['zzz']),
  happy: P({ arc: 1, mouthOpen: 0.35, mouthCurve: 1, mouthW: 0.17, browOn: 0.7, browY: -0.04 }),
  love: P({ lidBot: 0.2, mouthOpen: 0.2, mouthCurve: 1, pupil: 0.75, browOn: 0.6, browY: -0.03, browAngle: -0.3 }, ['hearts', 'blush']),
  amazed: P({ eyeW: 0.23, eyeH: 0.34, round: 1, mouthOpen: 0.65, mouthW: 0.1, mouthCurve: 0, pupil: 0.62, browOn: 1, browY: -0.08 }, ['stars']),
  surprised: P({ eyeW: 0.17, eyeH: 0.36, round: 1, mouthOpen: 0.8, mouthW: 0.08, mouthCurve: 0, pupil: 0.24, browOn: 1, browY: -0.09 }),
  wink: P({ wink: 1, lidBot: 0.25, mouthCurve: 0.9, mouthW: 0.15, browOn: 0.8, browAsym: -0.04, browY: -0.02 }),
  excited: P({ eyeH: 0.31, arc: 1, mouthOpen: 0.55, mouthCurve: 1, mouthW: 0.18, browOn: 0.9, browY: -0.06 }, ['stars']),
  dance: P({ arc: 1, mouthOpen: 0.3, mouthCurve: 1, browOn: 0.6, browY: -0.04 }, ['note']),
  proud: P({ arc: 1, mouthCurve: 0.85, mouthW: 0.16, browOn: 0.8, browY: -0.03, browAngle: 0.2 }),
  hug: P({ arc: 1, mouthOpen: 0.2, mouthCurve: 1, browOn: 0.6, browAngle: -0.35 }, ['blush']),
  shrug: P({ eyeH: 0.24, tilt: -0.12, gazeX: 0.05, mouthCurve: -0.1, mouthW: 0.12, browOn: 1, browY: -0.05, browAngle: -0.5 }),
  confused: P({ asym: 0.8, gazeX: -0.04, mouthCurve: -0.25, mouthW: 0.1, browOn: 1, browAngle: 0.35, browAsym: 0.08, pupil: 0.36 }, ['question']),
  cheer: P({ eyeH: 0.3, arc: 1, mouthOpen: 0.6, mouthCurve: 1, mouthW: 0.18, browOn: 0.9, browY: -0.07 }, ['stars']),
  unimpressed: P({ lidTop: 0.5, mouthCurve: 0, mouthW: 0.12, gazeX: 0.05, browOn: 0.9, browY: 0.035, pupil: 0.34 }),
  tickle: P({ arc: 1, mouthOpen: 0.5, mouthCurve: 1, mouthW: 0.18, browOn: 0.8, browY: -0.05, browAngle: -0.3 }, ['blush']),
  sad: P({ lidTop: 0.2, lidAngle: -0.7, gazeY: 0.06, mouthCurve: -0.85, mouthW: 0.11, pupil: 0.55, browOn: 1, browY: -0.01, browAngle: -1 }),
  crying: P({ lidTop: 0.26, lidAngle: -0.8, gazeY: 0.05, mouthOpen: 0.25, mouthCurve: -0.85, mouthW: 0.13, pupil: 0.58, browOn: 1, browY: -0.02, browAngle: -1 }, ['tears']),
  angry: P({ lidTop: 0.28, lidAngle: 0.9, mouthCurve: -0.6, mouthW: 0.13, pupil: 0.3, browOn: 1, browY: 0.035, browAngle: 1 }),
  scared: P({ eyeW: 0.15, eyeH: 0.3, round: 1, mouthOpen: 0.3, mouthCurve: -0.45, mouthW: 0.12, pupil: 0.2, browOn: 1, browY: -0.07, browAngle: -0.8 }, ['sweat']),
  shy: P({ lidBot: 0.4, gazeX: -0.06, gazeY: 0.06, mouthCurve: 0.4, mouthW: 0.08, browOn: 0.8, browAngle: -0.5 }, ['blush']),
  silly: P({ asym: 0.75, wink: 0.3, mouthOpen: 0.22, mouthCurve: 0.7, mouthW: 0.16, browOn: 1, browAsym: 0.08, browAngle: -0.2 }, ['tongue']),
  calm: P({ arc: 1, eyeW: 0.18, mouthCurve: 0.5, mouthW: 0.12, browOn: 0.4, browY: -0.01 }),
  // Being stroked slowly: eyes closed in a smile, a small content mouth, rosy cheeks.
  purr: P({ arc: 1, eyeW: 0.19, mouthCurve: 0.75, mouthW: 0.09, browOn: 0.5, browY: 0.005, browAngle: -0.25 }, ['blush']),
  // Asked for: the gesture plays (a yawn, a stretch, a sneeze) on a resting face.
  yawn: P({}),
  stretch: P({}),
  sneeze: P({}),
};

/** What the agent is working on, as a small sign circling the face. */
const TASK_SIGN: Record<string, string> = { mail: '✉️', weather: '🌤️', web: '🔎', calendar: '📅', phone: '📱', message: '💬', file: '📄', music: '🎵', home: '🏠', work: '⚙️' };

export type Move = 'float' | 'lean' | 'still' | 'bounce' | 'bob' | 'beat' | 'sway';

interface Props {
  face: string;
  move: Move;
  /** The glow colour of the face. */
  color: string;
  /** The agent's voice is playing (the mouth moves; with the phone, by its real loudness). */
  talking: boolean;
  /** What it works on (mail, weather…), or ''. */
  task: string;
  width: number;
  height: number;
  /** The owner is talking: the face shows it hears them (the phone's microphone level). */
  listening?: boolean;
  /** The eyes follow the person in front of the phone (the front camera, on the phone only). */
  follow?: boolean;
  /** Where the person is ("x,y"), when the page itself watches the camera (recognising the family). */
  gaze?: () => string;
}

const KEYS = Object.keys(BASE) as (keyof Pose)[];

export function LiveFace({ face, move, color, talking, task, width, height, listening = false, follow = false, gaze }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // The latest props, read by the drawing loop (which runs once, for the life of the face).
  const live = useRef({ face, move, color, talking, task, listening, follow, gaze });
  live.current = { face, move, color, talking, task, listening, follow, gaze };

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const layer = document.createElement('canvas');
    const lctx = layer.getContext('2d');
    if (!lctx) return;
    const phone = (window as unknown as { FaroPhone?: { voiceLevel?(): number; micLevel?(): number; gaze?(): string } }).FaroPhone;
    // Listening (how loud the owner is), the person in front (where), and the small things it does
    // by itself when nothing happens (a yawn, a look at the clock, a stretch, a sneeze).
    const ears = { level: 0 };
    const eyes = { x: 0, y: 0, seen: false, frame: 0 };
    const idle = { kind: '' as '' | 'yawn' | 'clock' | 'stretch' | 'sneeze', at: performance.now() + 15_000, start: 0, length: 0 };
    // It opens already showing its face (no morphing in from another one).
    const first = POSES[live.current.face] ?? REST;
    const now = { pose: { ...first.pose }, extras: new Map<Extra, number>(first.extras.map((x) => [x, 1])), mouth: 0, blinkAt: performance.now() + 1800 + Math.random() * 3000, blink: 0, glance: { x: 0, y: 0, at: 0 }, task: '', taskA: 0 };
    let last = performance.now();
    let frame = 0;

    const draw = (t: number) => {
      frame = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      const { face: f, move: m, color: c, talking: speaking, task: job, listening: hearing, follow: watching } = live.current;
      const target = POSES[f] ?? REST;
      // How loud the owner is: the face opens its eyes a little and nods with their words.
      const heard = hearing && phone?.micLevel ? Number(phone.micLevel()) || 0 : 0;
      ears.level += (heard - ears.level) * (heard > ears.level ? 0.5 : 0.12);
      // Where the person in front is (a few times a second is plenty).
      const where = live.current.gaze ?? phone?.gaze?.bind(phone);
      if (watching && where && ++eyes.frame % 4 === 0) {
        const at = String(where() || '').split(',').map(Number);
        eyes.seen = at.length >= 2 && Number.isFinite(at[0]) && Number.isFinite(at[1]);
        if (eyes.seen) {
          eyes.x += ((at[0] ?? 0) * 0.11 - eyes.x) * 0.5;
          eyes.y += ((at[1] ?? 0) * 0.07 - eyes.y) * 0.5;
        }
      }
      if (!watching) eyes.seen = false;
      // On its own, now and then, when it is just resting.
      const resting = f === 'rest' && !speaking && !hearing;
      if (!resting && f !== 'yawn' && f !== 'stretch' && f !== 'sneeze') idle.kind = '';
      if (resting && !idle.kind && t > idle.at) {
        const roll = Math.random();
        idle.kind = roll < 0.35 ? 'clock' : roll < 0.65 ? 'yawn' : roll < 0.93 ? 'stretch' : 'sneeze';
        idle.start = t;
        idle.length = { yawn: 2600, clock: 2200, stretch: 1400, sneeze: 1300 }[idle.kind];
        idle.at = t + 16_000 + Math.random() * 20_000;
      }
      // Asked for by name ("bosteza", "estírate"): the gesture now, again every few seconds while asked.
      if ((f === 'yawn' || f === 'stretch' || f === 'sneeze') && (!idle.kind || idle.kind !== f) && t - idle.start > idle.length + 600) {
        idle.kind = f;
        idle.start = t;
        idle.length = { yawn: 2600, stretch: 1400, sneeze: 1300 }[f];
      }
      const into = idle.kind ? (t - idle.start) / idle.length : 1;
      if (into >= 1) idle.kind = '';
      const bell = idle.kind ? Math.sin(Math.min(1, into) * Math.PI) : 0;
      // Move towards the face asked for: quick, then gently settling.
      const k = 1 - Math.exp(-dt * 11);
      for (const key of KEYS) now.pose[key] += (target.pose[key] - now.pose[key]) * k;
      for (const x of new Set<Extra>([...now.extras.keys(), ...target.extras])) {
        const want = target.extras.includes(x) ? 1 : 0;
        const v = (now.extras.get(x) ?? 0) + (want - (now.extras.get(x) ?? 0)) * (1 - Math.exp(-dt * 6));
        if (v < 0.01 && !want) now.extras.delete(x);
        else now.extras.set(x, v);
      }
      // Blinking, every few seconds (not while asleep).
      if (t > now.blinkAt) {
        now.blink = 1;
        now.blinkAt = t + 2200 + Math.random() * 4200;
      }
      now.blink = Math.max(0, now.blink - dt * 7);
      const blink = f === 'sleeping' ? 0 : Math.sin(now.blink * Math.PI);
      // Glancing around now and then while at ease.
      const easy = f === 'rest' || f === 'listening' || f === 'talking' || f === 'calm';
      if (t > now.glance.at) {
        now.glance = easy && Math.random() < 0.65 ? { x: (Math.random() - 0.5) * 0.09, y: (Math.random() - 0.5) * 0.05, at: t + 1200 + Math.random() * 2600 } : { x: 0, y: 0, at: t + 900 + Math.random() * 1800 };
      }
      // Thinking: the eyes drift in a slow circle.
      const drift = f === 'thinking' ? { x: Math.cos(t / 900) * 0.025, y: Math.sin(t / 900) * 0.015 } : { x: 0, y: 0 };
      // The mouth with the voice: the phone's real loudness, or a lively guess elsewhere.
      let level = 0;
      if (speaking) level = phone?.voiceLevel ? Number(phone.voiceLevel()) || 0 : 0.35 + 0.35 * Math.sin(t / 70) * Math.sin(t / 190);
      now.mouth += (level - now.mouth) * (level > now.mouth ? 0.6 : 0.25);
      if (job) now.task = job;
      now.taskA += ((job ? 1 : 0) - now.taskA) * (1 - Math.exp(-dt * 5));

      // The canvas follows its size on the screen (sharp on any phone).
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.round(el.clientWidth * dpr);
      const H = Math.round(el.clientHeight * dpr);
      if (!W || !H) return;
      if (el.width !== W || el.height !== H) {
        el.width = layer.width = W;
        el.height = layer.height = H;
      }
      const u = Math.min(H, W / 1.5); // one unit: the face's box
      // The whole face moves as the expression asks: floating, bouncing, swaying…
      const s = t / 1000;
      const breathe = Math.sin(s * 1.7);
      const moves: Record<Move, [number, number, number, number]> = {
        float: [0, Math.sin(s * 1.1) * 0.012, 0, 1],
        lean: [0, 0.01, 0.04, 1.03],
        still: [0, 0, 0, 1],
        bounce: [0, -Math.abs(Math.sin(s * 5)) * 0.04, 0, 1],
        bob: [0, Math.sin(s * 9) * 0.01, 0, 1],
        beat: [0, 0, 0, 1 + Math.max(0, Math.sin(s * 6)) * 0.05],
        sway: [Math.sin(s * 3) * 0.05, -Math.abs(Math.cos(s * 3)) * 0.02, Math.sin(s * 3) * 0.12, 1],
      };
      const [mx, my, rot, scale] = moves[m] ?? moves.float;

      // The pose of the moment, with what is happening on top (gestures, listening).
      const p = { ...now.pose };
      if (idle.kind === 'yawn') {
        p.lidTop = Math.max(p.lidTop, 0.55 * bell);
        p.mouthOpen = Math.max(p.mouthOpen, 0.85 * bell);
        p.mouthW = p.mouthW * (1 - 0.3 * bell);
        p.mouthCurve = p.mouthCurve * (1 - bell);
      } else if (idle.kind === 'clock') {
        p.gazeX -= 0.08 * bell;
        p.gazeY -= 0.1 * bell;
      } else if (idle.kind === 'sneeze') {
        p.lidTop = Math.max(p.lidTop, into < 0.6 ? 0.8 * Math.sin((into / 0.6) * Math.PI * 0.5) : 0.9 * (1 - (into - 0.6) / 0.4));
        p.mouthOpen = Math.max(p.mouthOpen, into > 0.55 && into < 0.75 ? 0.6 : 0);
      }
      const eyeGrow = 1 + ears.level * 0.14;
      p.eyeW *= eyeGrow;
      p.eyeH *= eyeGrow;
      const stretch = idle.kind === 'stretch' ? 1 + 0.07 * bell : 1;
      const sneezeKick = idle.kind === 'sneeze' && into > 0.55 && into < 0.75 ? Math.sin(((into - 0.55) / 0.2) * Math.PI) * 0.05 : 0;
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.clearRect(0, 0, W, H);
      lctx.translate(W / 2 + mx * u, H / 2 + (my + breathe * 0.004 + ears.level * 0.025 + sneezeKick) * u);
      lctx.rotate(rot);
      lctx.scale(u * scale / Math.sqrt(stretch), u * scale * (1 + breathe * 0.008) * stretch);
      lctx.fillStyle = c;
      lctx.strokeStyle = c;

      // The eyes, then their lids cut out of them.
      // Looking at the person in front when there is one; glancing around otherwise.
      const gx = p.gazeX + (eyes.seen ? eyes.x : now.glance.x) + drift.x;
      const gy = p.gazeY + (eyes.seen ? eyes.y : now.glance.y) + drift.y;
      const hearts = now.extras.get('hearts') ?? 0;
      for (const side of [-1, 1]) {
        const size = side === 1 ? p.asym : 1;
        const w = p.eyeW * size;
        const h = p.eyeH * size;
        const cx = side * 0.27 + gx;
        const cy = -0.1 + gy;
        lctx.save();
        lctx.translate(cx, cy);
        lctx.rotate(side * -p.tilt);
        lctx.globalAlpha = 1 - hearts;
        // The square eye gives way quickly to the arch (no ghost of both).
        const solid = Math.max(0, 1 - Math.max(0, p.arc) * 1.8);
        lctx.globalAlpha = (1 - hearts) * solid;
        rounded(lctx, -w / 2, -h / 2, w, h, (Math.min(w, h) / 2) * p.round);
        lctx.fill();
        // The pupil (a dark spot that looks where the eyes look) and its glint: they bring it to life.
        if (p.pupil > 0.02 && solid > 0.02) {
          const pr = Math.min(w, h) * 0.5 * Math.min(0.95, p.pupil);
          const px = Math.max(-w / 2 + pr, Math.min(w / 2 - pr, gx * 1.2));
          const py = Math.max(-h / 2 + pr, Math.min(h / 2 - pr, gy * 1.2 + h * 0.04));
          lctx.save();
          rounded(lctx, -w / 2, -h / 2, w, h, (Math.min(w, h) / 2) * p.round);
          lctx.clip();
          lctx.globalCompositeOperation = 'destination-out';
          lctx.globalAlpha = 0.9 * solid;
          lctx.beginPath();
          lctx.ellipse(px, py, pr, pr * 1.08, 0, 0, Math.PI * 2);
          lctx.fill();
          lctx.globalCompositeOperation = 'source-over';
          lctx.globalAlpha = 0.95 * solid * (1 - hearts);
          lctx.fillStyle = '#ffffff';
          lctx.beginPath();
          lctx.arc(px - pr * 0.38, py - pr * 0.42, pr * 0.3, 0, Math.PI * 2);
          lctx.fill();
          lctx.globalAlpha = 0.6 * solid * (1 - hearts);
          lctx.beginPath();
          lctx.arc(px + pr * 0.35, py + pr * 0.38, pr * 0.13, 0, Math.PI * 2);
          lctx.fill();
          lctx.restore();
        }
        // Lids: erased from the eye.
        lctx.globalCompositeOperation = 'destination-out';
        lctx.globalAlpha = 1;
        // Never quite shut: a closed eye stays a thin glowing line.
        const top = Math.min(0.93, Math.max(p.lidTop, blink, side === 1 ? p.wink : 0));
        if (top > 0.01) {
          lctx.save();
          lctx.translate(0, -h / 2 + top * h);
          lctx.rotate(-side * p.lidAngle * 0.45);
          lctx.fillRect(-w, -h * 2, w * 2, h * 2);
          lctx.restore();
        }
        const bot = Math.min(1, p.lidBot);
        if (bot > 0.01) {
          lctx.beginPath();
          lctx.ellipse(0, h / 2 + h * 0.62 - bot * h * 0.72, w * 0.78, h * 0.66, 0, 0, Math.PI * 2);
          lctx.fill();
        }
        // A smiling eye: an upturned arch (^), drawn over what the lids left.
        if (p.arc > 0.02) {
          lctx.globalCompositeOperation = 'source-over';
          lctx.globalAlpha = Math.min(1, p.arc) * (1 - hearts);
          lctx.lineCap = 'round';
          lctx.lineWidth = Math.min(w, h) * 0.34;
          const lift = Math.max(0, blink) * h * 0.1;
          lctx.beginPath();
          lctx.moveTo(-w * 0.46, h * 0.12 + lift);
          lctx.quadraticCurveTo(0, -h * 0.42 + lift * 2, w * 0.46, h * 0.12 + lift);
          lctx.stroke();
        }
        lctx.restore();
        if (hearts > 0.01) {
          lctx.save();
          lctx.globalAlpha = hearts;
          lctx.fillStyle = '#ff7aa8';
          heart(lctx, cx, cy, 0.2 * (1 + Math.max(0, Math.sin(s * 6)) * 0.12));
          lctx.restore();
        }
      }

      // The eyebrows: little arcs floating over the eyes; most of what a face says is said here.
      if (p.browOn > 0.02) {
        lctx.save();
        lctx.globalAlpha = Math.min(1, p.browOn);
        lctx.lineCap = 'round';
        lctx.lineWidth = 0.034;
        for (const side of [-1, 1]) {
          const size = side === 1 ? p.asym : 1;
          const bw = p.eyeW * size * 0.95;
          const raise = side === 1 ? -p.browAsym : 0;
          const bx = side * 0.27 + gx * 0.6;
          const by = -0.1 + gy * 0.5 - (p.eyeH * size) / 2 - 0.075 + p.browY + raise - ears.level * 0.02;
          lctx.save();
          lctx.translate(bx, by);
          // +1 angry: inner ends down; −1 sad: inner ends up.
          lctx.rotate(-side * p.browAngle * 0.38);
          lctx.beginPath();
          lctx.moveTo(-bw / 2, 0.012);
          lctx.quadraticCurveTo(0, -0.022 + Math.abs(p.browAngle) * 0.008, bw / 2, 0.012);
          lctx.stroke();
          lctx.restore();
        }
        lctx.restore();
      }

      // The mouth: a line that smiles or frowns, opening into a shape with the voice.
      const open = Math.min(1, p.mouthOpen + now.mouth * 0.75);
      const mw = p.mouthW * (1 + now.mouth * 0.15);
      const bend = p.mouthCurve * mw * 0.6;
      const my0 = 0.24;
      lctx.lineCap = 'round';
      lctx.lineJoin = 'round';
      lctx.lineWidth = 0.028;
      lctx.beginPath();
      lctx.moveTo(-mw / 2, my0);
      lctx.quadraticCurveTo(0, my0 + (open > 0.04 && bend > 0 ? bend * 0.3 : bend), mw / 2, my0);
      if (open > 0.04) {
        lctx.quadraticCurveTo(0, my0 + Math.max(0, bend) * 1.1 + Math.min(0, bend) + open * 0.2, -mw / 2, my0);
        lctx.fill();
        if (now.extras.has('tongue')) {
          lctx.save();
          lctx.globalAlpha = now.extras.get('tongue') ?? 0;
          lctx.fillStyle = '#ff7a8a';
          lctx.beginPath();
          lctx.ellipse(mw * 0.12, my0 + bend * 0.8 + open * 0.12, mw * 0.18, 0.04, 0, 0, Math.PI * 2);
          lctx.fill();
          lctx.restore();
        }
      }
      lctx.stroke();

      extrasOn(lctx, now.extras, s, c);
      // What it works on: a small sign circling the face.
      if (now.taskA > 0.02 && now.task) {
        const sign = TASK_SIGN[now.task] ?? '⚙️';
        const a = s * 1.6;
        lctx.save();
        lctx.globalAlpha = now.taskA;
        say(lctx, sign, Math.cos(a) * 0.62, -0.08 + Math.sin(a) * 0.36, 0.14);
        lctx.restore();
      }

      // The face onto the screen, with its glow.
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      // At night the face glows softly (it is a light in a dark room).
      const hour = new Date().getHours();
      ctx.globalAlpha = hour >= 22 || hour < 7 ? 0.62 : 1;
      ctx.shadowColor = c;
      ctx.shadowBlur = u * 0.09;
      ctx.drawImage(layer, 0, 0);
      ctx.shadowBlur = 0;
      ctx.drawImage(layer, 0, 0);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  return <canvas ref={canvas} className="live-face" style={{ width, height }} aria-hidden="true" />;
}

function rounded(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

/** Text in the face's units (canvas fonts are drawn at 100px and scaled, so tiny sizes stay sharp). */
function say(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, weight = '') {
  c.save();
  c.translate(x, y);
  c.scale(size / 100, size / 100);
  c.font = `${weight}100px system-ui, 'Noto Color Emoji', sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, 0, 0);
  c.restore();
}

function heart(c: CanvasRenderingContext2D, x: number, y: number, size: number) {
  c.beginPath();
  c.moveTo(x, y + size * 0.35);
  c.bezierCurveTo(x - size * 0.6, y - size * 0.05, x - size * 0.35, y - size * 0.55, x, y - size * 0.22);
  c.bezierCurveTo(x + size * 0.35, y - size * 0.55, x + size * 0.6, y - size * 0.05, x, y + size * 0.35);
  c.fill();
}

/** The little things around a face: tears, zzz, blush, stars, a question mark, thinking dots… */
function extrasOn(c: CanvasRenderingContext2D, extras: Map<Extra, number>, s: number, color: string) {
  for (const [x, a] of extras) {
    c.save();
    c.globalAlpha = a;
    if (x === 'blush') {
      c.fillStyle = 'rgba(255,120,160,0.45)';
      for (const side of [-1, 1]) {
        c.beginPath();
        c.ellipse(side * 0.36, 0.1, 0.08, 0.035, 0, 0, Math.PI * 2);
        c.fill();
      }
    } else if (x === 'tears') {
      c.fillStyle = '#7cc4ff';
      for (const side of [-1, 1]) {
        const fall = (s * 0.5 + (side === 1 ? 0.5 : 0)) % 1;
        c.globalAlpha = a * (1 - fall);
        c.beginPath();
        c.ellipse(side * 0.3, 0.05 + fall * 0.35, 0.022, 0.032, 0, 0, Math.PI * 2);
        c.fill();
      }
    } else if (x === 'zzz') {
      c.fillStyle = color;
      for (let i = 0; i < 3; i++) {
        const up = (s * 0.3 + i / 3) % 1;
        c.globalAlpha = a * Math.sin(up * Math.PI);
        say(c, 'z', 0.45 + up * 0.18, -0.25 - up * 0.3, 0.08 + up * 0.08);
      }
    } else if (x === 'sweat') {
      c.fillStyle = '#7cc4ff';
      c.beginPath();
      c.ellipse(0.48, -0.2 + ((s * 0.4) % 1) * 0.1, 0.025, 0.04, 0, 0, Math.PI * 2);
      c.fill();
    } else if (x === 'stars' || x === 'note') {
      c.fillStyle = x === 'note' ? color : '#ffe27a';
      for (let i = 0; i < 4; i++) {
        const ang = s * 0.9 + (i * Math.PI) / 2;
        c.globalAlpha = a * (0.5 + 0.5 * Math.sin(s * 4 + i));
        say(c, x === 'note' ? (i % 2 ? '♪' : '♫') : '✦', Math.cos(ang) * 0.6, -0.08 + Math.sin(ang) * 0.38, 0.09);
      }
    } else if (x === 'question') {
      c.fillStyle = color;
      say(c, '?', 0.5, -0.3 + Math.sin(s * 3) * 0.02, 0.16, 'bold ');
    } else if (x === 'dots') {
      c.fillStyle = color;
      for (let i = 0; i < 3; i++) {
        c.globalAlpha = a * (0.3 + 0.7 * Math.max(0, Math.sin(s * 4 - i * 0.8)));
        c.beginPath();
        c.arc(0.42 + i * 0.07, -0.36 - i * 0.04, 0.018 + i * 0.006, 0, Math.PI * 2);
        c.fill();
      }
    } else if (x === 'ring') {
      c.strokeStyle = color;
      c.lineWidth = 0.008;
      for (let i = 0; i < 2; i++) {
        const grow = (s * 0.6 + i / 2) % 1;
        c.globalAlpha = a * (1 - grow) * 0.5;
        c.beginPath();
        c.ellipse(0, -0.02, 0.55 + grow * 0.15, 0.4 + grow * 0.12, 0, 0, Math.PI * 2);
        c.stroke();
      }
    }
    c.restore();
  }
}
