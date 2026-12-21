import assert from 'node:assert/strict';
import { test } from 'node:test';
import { direct, type ScreenInput } from '../src/companion-director.ts';

const base: ScreenInput = { call: 'off', muted: false, working: false, asleep: false, music: false, feeling: '', shown: false, card: null, pausedHere: false };
const view = (over: Partial<ScreenInput>) => direct({ ...base, ...over });

void test('out of a call: working, then music, then asleep, then resting', () => {
  assert.equal(view({}).face, 'rest');
  assert.equal(view({ asleep: true }).face, 'sleeping');
  assert.equal(view({ music: true }).face, 'dance');
  assert.equal(view({ music: true, asleep: true }).face, 'dance', 'music keeps it awake and dancing');
  assert.equal(view({ working: true, asleep: true }).face, 'working', 'a task after the call is never shown asleep');
  assert.equal(view({ working: true, music: true }).face, 'working');
  assert.equal(view({ working: true }).caption, 'work');
  assert.equal(view({ asleep: true }).caption, 'asleep');
  assert.equal(view({}).caption, 'tap');
});

void test('in a call: muted, talking, listening; thinking becomes working while a task runs', () => {
  assert.equal(view({ call: 'speaking' }).face, 'talking');
  assert.equal(view({ call: 'speaking', muted: true }).face, 'muted');
  assert.equal(view({ call: 'listening', working: true }).face, 'listening', 'it listens even while a task runs');
  assert.equal(view({ call: 'thinking' }).face, 'thinking');
  assert.equal(view({ call: 'thinking', working: true }).face, 'working');
  assert.equal(view({ call: 'speaking', music: true }).face, 'talking', 'no dancing while it talks');
  assert.equal(view({ call: 'listening' }).caption, 'listening');
  assert.equal(view({ call: 'speaking' }).caption, 'none');
  assert.equal(view({ call: 'speaking', asleep: true }).face, 'talking');
});

void test('a feeling is the face over every state', () => {
  for (const over of [{}, { working: true }, { music: true }, { asleep: true }, { call: 'speaking' as const }, { call: 'thinking' as const, working: true }]) {
    assert.equal(view({ ...over, feeling: 'sad' }).face, 'sad');
  }
  assert.equal(view({ feeling: 'sad', working: true }).state, 'working', 'the state under it is kept');
});

void test('the stage and the player', () => {
  assert.equal(view({}).staged, false);
  assert.equal(view({ shown: true }).staged, true);
  assert.equal(view({ card: 'game' }).staged, true);
  assert.equal(view({ card: 'game', call: 'speaking' }).staged, true);
  assert.equal(view({ music: true }).player, true);
  assert.equal(view({ card: 'video' }).player, true);
  assert.equal(view({ pausedHere: true }).player, true);
  assert.equal(view({ music: true, call: 'listening' }).player, false, 'no player during a call');
});
