/**
 * The animated screen's director: from what is going on (the call, work under way, music, a feeling
 * asked for, something on the stage), what the screen shows. One pure function, so every rule of
 * priority lives in one place and is checked by tests (test/companion-director.test.ts): changing
 * one behaviour cannot quietly break another.
 *
 * Priorities, highest first:
 *   1. A feeling (asked for, or from the voice's words) is the face, over everything.
 *   2. In a call: muted, talking, listening; thinking turns into working when a task runs.
 *   3. Out of a call: working (a task goes on after the call), then music (dancing), asleep, resting.
 *   4. Something on the stage (a card, a drawing) moves the face into a corner, whatever its state.
 */

export type CallState = 'off' | 'listening' | 'thinking' | 'speaking';

export interface ScreenInput {
  call: CallState;
  muted: boolean;
  /** Work under way: a chat run, a task passed on by voice, the phone's hands. */
  working: boolean;
  /** Nobody talked to it for a while (out of a call). */
  asleep: boolean;
  /** Music sounding on the phone. */
  music: boolean;
  /** A feeling shown for a while ('' for none). */
  feeling: string;
  /** Something drawn on the stage (an animal, a letter, the weather). */
  shown: boolean;
  /** A card on the stage (its kind), or null. */
  card: string | null;
  /** The music was paused from Faro's own player less than a minute ago. */
  pausedHere: boolean;
}

/** Which line the screen writes under the face. */
export type Caption = 'work' | 'asleep' | 'tap' | 'muted' | 'listening' | 'thinking' | 'none';

export interface ScreenView {
  /** The state under any feeling: rest, sleeping, working, dance, muted, talking, listening, thinking. */
  state: string;
  /** The face drawn (a feeling when there is one, else the state). */
  face: string;
  /** Something is on the stage: the face is small, in a corner. */
  staged: boolean;
  /** The music player shows. */
  player: boolean;
  caption: Caption;
}

export function direct(input: ScreenInput): ScreenView {
  const { call, muted, working, asleep, music, feeling, shown, card, pausedHere } = input;
  let state: string;
  if (call === 'off') state = working ? 'working' : music ? 'dance' : asleep ? 'sleeping' : 'rest';
  else if (muted) state = 'muted';
  else if (call === 'speaking') state = 'talking';
  else if (call === 'thinking' && working) state = 'working';
  else state = call;
  const caption: Caption =
    call === 'off' ? (working ? 'work' : asleep && !music ? 'asleep' : music ? 'none' : 'tap') : muted ? 'muted' : call === 'listening' ? 'listening' : call === 'thinking' ? 'thinking' : 'none';
  return {
    state,
    face: feeling || state,
    staged: !!card || shown,
    player: call === 'off' && (music || card === 'video' || pausedHere),
    caption,
  };
}
