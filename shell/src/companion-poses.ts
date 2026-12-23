/**
 * The faces of the animated screen as data: each expression's shape (eyes, lids, brows, mouth) and
 * its extras (tears, hearts, headphones…). Kept apart from the drawing (companion-face.tsx) so they
 * can be checked by tests: every face the agent can ask for has a pose here (test/companion-contract).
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

export type Extra = 'hearts' | 'tears' | 'zzz' | 'blush' | 'sweat' | 'stars' | 'question' | 'dots' | 'ring' | 'tongue' | 'note' | 'headphones' | 'steam' | 'confetti' | 'floathearts' | 'joytears';

export const BASE: Pose = { eyeW: 0.2, eyeH: 0.27, round: 0.5, tilt: 0, lidTop: 0, lidAngle: 0, lidBot: 0, asym: 1, wink: 0, gazeX: 0, gazeY: 0, mouthW: 0.14, mouthOpen: 0, mouthCurve: 0.45, browOn: 0, browY: 0, browAngle: 0, browAsym: 0, pupil: 0.42, arc: 0 };

const P = (p: Partial<Pose>, extras: Extra[] = []): { pose: Pose; extras: Extra[] } => ({ pose: { ...BASE, ...p }, extras });

export const REST = P({});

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
  love: P({ arc: 1, mouthOpen: 0.15, mouthCurve: 1, mouthW: 0.13, browOn: 0.6, browY: -0.03, browAngle: -0.3 }, ['floathearts', 'blush']),
  // Heart eyes, kept for "I love it!" (asked for by name).
  inlove: P({ lidBot: 0.2, mouthOpen: 0.2, mouthCurve: 1, pupil: 0.75, browOn: 0.6, browY: -0.03, browAngle: -0.3 }, ['hearts', 'blush']),
  laugh: P({ arc: 1, mouthOpen: 0.75, mouthCurve: 1, mouthW: 0.19, browOn: 0.9, browY: -0.06, browAngle: -0.25 }, ['joytears']),
  amazed: P({ eyeW: 0.23, eyeH: 0.34, round: 1, mouthOpen: 0.65, mouthW: 0.1, mouthCurve: 0, pupil: 0.62, browOn: 1, browY: -0.08 }, ['stars']),
  surprised: P({ eyeW: 0.17, eyeH: 0.36, round: 1, mouthOpen: 0.8, mouthW: 0.08, mouthCurve: 0, pupil: 0.24, browOn: 1, browY: -0.09 }),
  wink: P({ wink: 1, lidBot: 0.25, mouthCurve: 0.9, mouthW: 0.15, browOn: 0.8, browAsym: -0.04, browY: -0.02 }),
  excited: P({ eyeH: 0.31, arc: 1, mouthOpen: 0.55, mouthCurve: 1, mouthW: 0.18, browOn: 0.9, browY: -0.06 }, ['stars']),
  // A task finished well: proud, with a burst of confetti.
  celebrate: P({ arc: 1, mouthOpen: 0.5, mouthCurve: 1, mouthW: 0.18, browOn: 0.9, browY: -0.06 }, ['confetti']),
  // Something went wrong: an "oops", a drop of sweat.
  oops: P({ eyeH: 0.24, round: 0.8, gazeX: -0.04, mouthOpen: 0.12, mouthCurve: -0.35, mouthW: 0.1, browOn: 1, browY: -0.04, browAngle: -0.6, browAsym: 0.04 }, ['sweat']),
  // Music on: headphones, eyes closed in a smile, and it grooves (nods, sways, sings) to the beat.
  dance: P({ arc: 1, mouthOpen: 0.18, mouthCurve: 0.9, mouthW: 0.13, browOn: 0.6, browY: -0.04 }, ['headphones']),
  proud: P({ arc: 1, mouthCurve: 0.85, mouthW: 0.16, browOn: 0.8, browY: -0.03, browAngle: 0.2 }),
  hug: P({ arc: 1, mouthOpen: 0.2, mouthCurve: 1, browOn: 0.6, browAngle: -0.35 }, ['blush']),
  shrug: P({ eyeH: 0.24, tilt: -0.12, gazeX: 0.05, mouthCurve: -0.1, mouthW: 0.12, browOn: 1, browY: -0.05, browAngle: -0.5 }),
  confused: P({ asym: 0.8, gazeX: -0.04, mouthCurve: -0.25, mouthW: 0.1, browOn: 1, browAngle: 0.35, browAsym: 0.08, pupil: 0.36 }, ['question']),
  cheer: P({ eyeH: 0.3, arc: 1, mouthOpen: 0.6, mouthCurve: 1, mouthW: 0.18, browOn: 0.9, browY: -0.07 }, ['stars']),
  unimpressed: P({ lidTop: 0.5, mouthCurve: 0, mouthW: 0.12, gazeX: 0.05, browOn: 0.9, browY: 0.035, pupil: 0.34 }),
  tickle: P({ arc: 1, mouthOpen: 0.5, mouthCurve: 1, mouthW: 0.18, browOn: 0.8, browY: -0.05, browAngle: -0.3 }, ['blush']),
  sad: P({ lidTop: 0.2, lidAngle: -0.7, gazeY: 0.06, mouthCurve: -0.85, mouthW: 0.11, pupil: 0.55, browOn: 1, browY: -0.01, browAngle: -1 }),
  crying: P({ lidTop: 0.26, lidAngle: -0.8, gazeY: 0.05, mouthOpen: 0.25, mouthCurve: -0.85, mouthW: 0.13, pupil: 0.58, browOn: 1, browY: -0.02, browAngle: -1 }, ['tears']),
  angry: P({ lidTop: 0.28, lidAngle: 0.9, mouthCurve: -0.6, mouthW: 0.13, pupil: 0.3, browOn: 1, browY: 0.035, browAngle: 1 }, ['steam']),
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

/** How the whole face moves (gently): drawn by companion-face.tsx. */
export type Move = 'float' | 'lean' | 'still' | 'bounce' | 'bob' | 'beat' | 'sway';

export interface Look {
  move: Move;
  glow: string;
}

/** How each face moves and the colour of its glow (the states, then the feelings). */
export const FACES: Record<string, Look> = {
  rest: { move: 'float', glow: '#7fd3ff' },
  listening: { move: 'lean', glow: '#6fe3c4' },
  thinking: { move: 'still', glow: '#b9a6ff' },
  working: { move: 'bounce', glow: '#7fe0a8' },
  talking: { move: 'bob', glow: '#7fd3ff' },
  muted: { move: 'still', glow: '#9aa4b8' },
  sleeping: { move: 'float', glow: '#a9b9f0' },
  happy: { move: 'float', glow: '#ffd36e' },
  love: { move: 'float', glow: '#ffb38a' },
  inlove: { move: 'beat', glow: '#ff8a8a' },
  laugh: { move: 'still', glow: '#ffd36e' },
  celebrate: { move: 'still', glow: '#ffd36e' },
  oops: { move: 'still', glow: '#ffc48a' },
  amazed: { move: 'beat', glow: '#ffd36e' },
  surprised: { move: 'still', glow: '#8fd8ff' },
  wink: { move: 'float', glow: '#ffd36e' },
  excited: { move: 'bounce', glow: '#ffb347' },
  dance: { move: 'still', glow: '#c99bff' },
  proud: { move: 'bounce', glow: '#7fe0a8' },
  hug: { move: 'float', glow: '#ffb38a' },
  shrug: { move: 'still', glow: '#c9d3e6' },
  confused: { move: 'still', glow: '#b9a6ff' },
  cheer: { move: 'bounce', glow: '#ffd36e' },
  unimpressed: { move: 'still', glow: '#ff9d7a' },
  sleepy: { move: 'float', glow: '#9fb3ea' },
  tickle: { move: 'bounce', glow: '#ffd36e' },
  sad: { move: 'still', glow: '#6f9cff' },
  crying: { move: 'still', glow: '#6fb8ff' },
  angry: { move: 'bob', glow: '#ff5c5c' },
  scared: { move: 'bob', glow: '#b9a6ff' },
  shy: { move: 'lean', glow: '#ff9ec7' },
  silly: { move: 'sway', glow: '#ffd36e' },
  calm: { move: 'float', glow: '#8fe3d0' },
  purr: { move: 'sway', glow: '#ffc48a' },
  yawn: { move: 'still', glow: '#8fa6d9' },
  stretch: { move: 'still', glow: '#7fd3ff' },
  sneeze: { move: 'still', glow: '#b9e3ff' },
};
