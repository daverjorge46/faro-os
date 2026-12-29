/**
 * Recognising the family on the animated screen: the front camera, a face finder and a face
 * "fingerprint" (a list of numbers that is similar for the same person), all inside the app.
 * The people the owner adds (with their consent) are kept as those numbers, never as photos: on
 * this phone, and sealed on the owner's own Faro so a reinstalled app gets them back (syncFamily
 * below). Recognising happens on the phone; only who is in front (a name, whether a child, and how
 * to be with them) reaches the agent, so it greets them and keeps to what suits them.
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
    localStorage.setItem(CHANGED_KEY, String(Date.now()));
  } catch {
    /* storage full or blocked */
  }
  void uploadFamily();
}

/*
 * A copy on the owner's own Faro (sealed there), so a reinstalled app, cleared app data or a new
 * phone gets the family back: before, it lived only in this phone's app and was lost with it.
 * Whichever side changed last wins: a change here is sent at once (and again later if it could not
 * be); a fresh app (nothing changed here yet) takes what Faro kept. Removing everyone is a change
 * too, so nobody comes back.
 */
const CHANGED_KEY = 'faro.family.changedAt';
const CONSENT_KEY = 'faro.family.consent';

interface FamilyCopy {
  faces: FamilyFace[];
  consent: boolean;
  updatedAt: number;
}

function changedAt(): number {
  try {
    return Number(localStorage.getItem(CHANGED_KEY)) || 0;
  } catch {
    return 0;
  }
}

function consentHere(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === '1';
  } catch {
    return false;
  }
}

/** The consent given here also counts as a change to keep on Faro. */
export function noteFamilyConsent(): void {
  try {
    localStorage.setItem(CONSENT_KEY, '1');
    localStorage.setItem(CHANGED_KEY, String(Date.now()));
  } catch {
    /* private mode */
  }
  void uploadFamily();
}

let uploading: Promise<void> | null = null;

async function uploadFamily(): Promise<void> {
  // One at a time; the last state is what is sent.
  if (uploading) await uploading.catch(() => undefined);
  uploading = (async () => {
    const sent = changedAt();
    const answer = await fetch('/faro/api/family', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ faces: familyFaces(), consent: consentHere() }),
    });
    if (!answer.ok) throw new Error(String(answer.status));
    const { updatedAt } = (await answer.json()) as { updatedAt: number };
    // Nothing changed here meanwhile: this phone is now level with Faro.
    if (changedAt() === sent) localStorage.setItem(CHANGED_KEY, String(updatedAt));
  })();
  try {
    await uploading;
  } catch {
    /* offline, or not the owner: tried again on the next sync */
  } finally {
    uploading = null;
  }
}

/** Levels this phone with the copy on Faro (when the app opens the animated screen). True if the family here changed. */
export async function syncFamily(): Promise<boolean> {
  let kept: FamilyCopy;
  try {
    const answer = await fetch('/faro/api/family');
    if (!answer.ok) return false;
    kept = (await answer.json()) as FamilyCopy;
  } catch {
    return false;
  }
  const here = changedAt();
  if (kept.updatedAt > here && Array.isArray(kept.faces)) {
    try {
      localStorage.setItem(KEY, JSON.stringify(kept.faces));
      if (kept.consent) localStorage.setItem(CONSENT_KEY, '1');
      localStorage.setItem(CHANGED_KEY, String(kept.updatedAt));
    } catch {
      return false;
    }
    window.dispatchEvent(new Event('faro:family'));
    return true;
  }
  if (here > kept.updatedAt) await uploadFamily();
  return false;
}

/**
 * How alike two fingerprints are, 0 … 1: the face library's own measure (its match.similarity,
 * the distance the fingerprints were trained for), so the same person scores well across light
 * and angle and two different people do not.
 */
export function likeness(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i]! - b[i]!;
    sum += d * d;
  }
  const dist = 25 * sum;
  if (dist === 0) return 1;
  const norm = (1 - Math.sqrt(dist) / 100 - 0.2) / (0.8 - 0.2);
  return Math.max(0, Math.min(1, norm));
}

/**
 * How alike this face is to each saved person: the mean of their two best fingerprints (one lucky
 * fingerprint is not enough), best first.
 */
export function ranked(print: number[], people: FamilyFace[]): Array<{ person: FamilyFace; score: number }> {
  return people
    .map((person) => {
      const scores = person.prints.map((saved) => likeness(print, saved)).sort((a, b) => b - a);
      const top = scores.slice(0, 2);
      return { person, score: top.length ? top.reduce((a, b) => a + b, 0) / top.length : 0 };
    })
    .sort((a, b) => b.score - a.score);
}

/** The closest saved person, how alike (0 … 1), and how far ahead of the next person. */
export function closest(print: number[], people: FamilyFace[]): { person: FamilyFace | null; score: number; lead: number } {
  const list = ranked(print, people);
  const first = list[0];
  if (!first) return { person: null, score: 0, lead: 0 };
  return { person: first.person, score: first.score, lead: first.score - (list[1]?.score ?? 0) };
}

/** Likeness from which it may be that person … */
export const SAME_PERSON = 0.58;
/** … and how clearly ahead of anyone else saved it must be (so two people are never mixed up). */
export const CLEAR_LEAD = 0.08;

/** The person this fingerprint belongs to, only when it is clearly them and nobody else. */
export function whoIs(print: number[], people: FamilyFace[]): FamilyFace | null {
  const { person, score, lead } = closest(print, people);
  return person && score >= SAME_PERSON && (people.length === 1 || lead >= CLEAR_LEAD) ? person : null;
}

/** What the camera sees now: where the face is (-1…1), and its fingerprint. */
export interface Sight {
  x: number;
  y: number;
  print: number[] | null;
  /** A good look: the face big enough, facing the camera and sure (fingerprints only count then). */
  clear: boolean;
}

type HumanLike = {
  load(): Promise<void>;
  warmup?(): Promise<unknown>;
  detect(input: HTMLVideoElement): Promise<{ face?: Array<{ box?: number[]; embedding?: number[]; faceScore?: number; boxScore?: number; score?: number }> }>;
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
  // The camera can be taken away under us (another app used it, the phone slept, Android stopped
  // it): an ended track gives no frames ever again, so it is opened afresh, keeping its users.
  if (eye && eye.stream.getVideoTracks().every((track) => track.readyState === 'ended')) {
    const users = eye.users;
    eye.video.srcObject = null;
    eye.video.remove();
    eye = null;
    const fresh = await openEye();
    fresh.users = users;
    return fresh;
  }
  if (eye) return eye;
  starting ??= (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } }, audio: false });
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    // In the page but unseen: some phones give no frames from a video that is not in the page.
    video.setAttribute('aria-hidden', 'true');
    video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
    document.body.appendChild(video);
    await video.play().catch(() => undefined);
    if (!video.videoWidth) await new Promise((r) => { video.onloadeddata = r; setTimeout(r, 1500); });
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
  // A video that stopped (paused by the system) is started again before looking.
  if (e.video.paused) await e.video.play().catch(() => undefined);
  const result = await e.human.detect(e.video);
  const face = result.face?.[0];
  if (!face?.box) return null;
  const [bx = 0, by = 0, bw = 0, bh = 0] = face.box;
  const w = e.video.videoWidth || 320;
  const h = e.video.videoHeight || 240;
  // As the person sees the screen (the front camera is a mirror).
  const x = -(((bx + bw / 2) / w) * 2 - 1);
  const y = ((by + bh / 2) / h) * 2 - 1;
  const sure = face.faceScore ?? face.score ?? 0;
  // Big enough (a fifth of the picture across) and sure it is a face seen well.
  const clear = bw / w >= 0.2 && sure >= 0.75;
  return { x, y, clear, print: face.embedding?.length ? Array.from(face.embedding, (v) => Math.round(v * 10000) / 10000) : null };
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
  eye.video.remove();
  // The models stay loaded (a second start is quick); the camera is off.
  eye = null;
}

