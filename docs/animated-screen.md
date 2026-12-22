# The animated screen: how it is built

The animated screen (the agent's face, what it draws, its games and cards) is split into small
pieces with one job each. A change to one piece is checked by tests that cover the others, so
fixing one thing does not quietly break another.

| Piece | File | What it decides |
|---|---|---|
| Director | `shell/src/companion-director.ts` | From the call, work under way, music, a feeling and what is on the stage: which face, the line under it, whether the face goes into the corner, whether the player shows. One pure function with every priority rule. |
| Faces (data) | `shell/src/companion-poses.ts` | Each expression's shape (eyes, lids, brows, mouth), its extras (tears, headphones…) and its glow and movement. |
| Faces (drawing) | `shell/src/companion-face.tsx` | Draws a pose on a canvas, with each feeling's gesture (a hop, a shake, falling tears) and the idle life. |
| Things | `shell/src/companion-shows.ts` | The pictures it can show (animals, objects, shapes, colours) and `resolveThing`, which reads a name in Spanish or English, singular or plural, with an article. |
| Stage | `shell/src/companion-stage.tsx` | Draws what is shown, games (each option as a picture with its name) and cards (weather, mail, lists, videos). |
| Screen | `shell/src/Companion.tsx` | Wires it together: events from the voice and the chat, timers, buttons. It asks the director what to show; it does not decide priorities itself. |
| Words | `core/src/modes.ts` | The names the agent may use (faces, things, Spanish aliases), shared by the server and the screen. Drawing from its words (`specSaid`): only its own pictures outside a story; in a story also any emoji it names. |
| Emoji | `core/src/emoji.ts` + `emoji-words.json` | 11,000 Spanish and English words → 1,900 emoji (built from emojibase-data, MIT, by `core/scripts/build-emoji-words.mjs`); `pickEmoji` gives a different one for "otro". |
| Kaomoji | `core/src/kaomoji.ts` | 40 sets (feelings, greetings, animals); shown big when asked ("kaomoji gato") and now and then beside the face for a feeling. |
| Back | `shell/src/back.ts` | The back gesture: closes the newest thing open, else goes to the animated screen; never leaves the app. |

## Tests

`cd shell && npm test` runs, among others:

- `test/companion-director.test.ts`: every combination that has broken before (music while
  working, a feeling during a call, a task after the call never shown asleep, the player only out
  of a call).
- `test/companion-contract.test.ts`: every face the agent can ask for has a pose and a look, every
  extra is drawn, every thing has a picture, every Spanish name resolves, every card kind the
  server makes is drawn.

## The gallery

`cd shell && npm run gallery` builds `shell/gallery/dist/index.html`: every face (big and small,
as in the corner), the things it draws and the cards, on one page. Open it after any change to the
screen and look at it, or take a screenshot to compare.

## Adding something

- A face: its pose and look in `companion-poses.ts`, its name in `FACES` of `core/src/modes.ts`
  (and Spanish words in `SHOW_ALIASES`). The contract test fails until both sides have it.
- A thing to show: its picture in `THINGS` (or `SHAPES`), its name in `SHOW_THINGS` and its
  Spanish name in `SHOW_ALIASES`.
- A rule about what shows when: in `companion-director.ts`, with a test for it.
