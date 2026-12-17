/**
 * Recognising the family on the animated screen: the front camera, a face finder and a face
 * "fingerprint" (a list of numbers that is similar for the same person), all inside the app.
 * The people the owner adds (with their consent) are kept on this phone only, as those numbers,
 * never as photos, and nothing is sent anywhere: only who is in front (a name, whether a child, and
 * how to be with them) reaches Faro, so the agent greets them and keeps to what suits them.
 */

export interface FamilyFace {
  id: string;
  name: string;
  /** A child: only what is fine for a child (games, stories, showing things). */
  minor: boolean;
  /** How to be with them, in the owner's words ("6 años, le encantan los dinosaurios"). */
  note: string;
  /** A few face fingerprints taken when they were added. */
  prints: number[][];
}

const KEY = 'faro.family.faces';

export function familyFaces(): FamilyFace[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as FamilyFace[];
    return Array.isArray(list) ? list.filter((f) => f && typeof f.name === 'string' && Array.isArray(f.prints)) : [];
  } catch {
    return [];
  }
}

export function saveFamilyFaces(list: FamilyFace[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked */
  }
}

/** How alike two fingerprints are (cosine), 0 … 1. */
export function likeness(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? Math.max(0, dot / Math.sqrt(na * nb)) : 0;
}

/** The person this fingerprint belongs to, when it is clearly one of them. */
export function whoIs(print: number[], people: FamilyFace[], threshold = 0.62): FamilyFace | null {
  let best: FamilyFace | null = null;
  let score = 0;
  for (const person of people) {
    for (const p of person.prints) {
      const s = likeness(print, p);
      if (s > score) {
        score = s;
        best = person;
      }
    }
  }
  return score >= threshold ? best : null;
}

/** What the camera sees now: where the face is (-1…1), and its fingerprint. */
export interface Sight {
  x: number;
  y: number;
  print: number[] | null;
}

type HumanLike = {
  load(): Promise<void>;
  warmup?(): Promise<unknown>;
  detect(input: HTMLVideoElement): Promise<{ face?: Array<{ box?: number[]; embedding?: number[] }> }>;
};

/** The face library's version: its models are served under it (see vite.config.ts). */
const HUMAN_VERSION = '3.3.6';

/** Kept so that starting again does not load the models twice. */
let cachedHuman: HumanLike | null = null;

/** The camera and the face models, started once and shared (the Companion and the family list). */
interface Eye {
  video: HTMLVideoElement;
  human: HumanLike;
  stream: MediaStream;
  users: number;
}
let eye: Eye | null = null;
let starting: Promise<Eye> | null = null;

async function openEye(): Promise<Eye> {
  if (eye) return eye;
  starting ??= (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } }, audio: false });
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play().catch(() => undefined);
    if (cachedHuman) {
      const reopened: Eye = { video, human: cachedHuman, stream, users: 0 };
      eye = reopened;
      return reopened;
    }
    const { Human } = (await import('@vladmandic/human')) as unknown as { Human: new (config: unknown) => HumanLike };
    const human = new Human({
      modelBasePath: `${location.origin}/faro/models/human-${HUMAN_VERSION}/`,
      backend: 'webgl',
      cacheSensitivity: 0,
      debug: false,
      face: {
        enabled: true,
        detector: { rotation: false, maxDetected: 1, minConfidence: 0.4, return: false },
        mesh: { enabled: true },
        iris: { enabled: false },
        description: { enabled: true },
        emotion: { enabled: false },
        antispoof: { enabled: false },
        liveness: { enabled: false },
      },
      body: { enabled: false },
      hand: { enabled: false },
      object: { enabled: false },
      gesture: { enabled: false },
      segmentation: { enabled: false },
    });
    await human.load();
    cachedHuman = human;
    const opened: Eye = { video, human, stream, users: 0 };
    eye = opened;
    return opened;
  })();
  try {
    return await starting;
  } finally {
    starting = null;
  }
}

/** Looks once: where the face is and its fingerprint, or null when nobody is in front. */
export async function look(): Promise<Sight | null> {
  const e = await openEye();
  const result = await e.human.detect(e.video);
  const face = result.face?.[0];
  if (!face?.box) return null;
  const [bx = 0, by = 0, bw = 0, bh = 0] = face.box;
  const w = e.video.videoWidth || 320;
  const h = e.video.videoHeight || 240;
  // As the person sees the screen (the front camera is a mirror).
  const x = -(((bx + bw / 2) / w) * 2 - 1);
  const y = ((by + bh / 2) / h) * 2 - 1;
  return { x, y, print: face.embedding?.length ? Array.from(face.embedding, (v) => Math.round(v * 1000) / 1000) : null };
}

/** Using the camera from now on (counted: it closes when the last user stops). */
export async function startEye(): Promise<void> {
  const e = await openEye();
  e.users++;
}

export function stopEye(): void {
  if (!eye) return;
  eye.users = Math.max(0, eye.users - 1);
  if (eye.users > 0) return;
  for (const track of eye.stream.getTracks()) track.stop();
  eye.video.srcObject = null;
  // The models stay loaded (a second start is quick); the camera is off.
  eye = null;
}

