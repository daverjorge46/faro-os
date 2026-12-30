# Companion: what the agent made, on the screen (Companion 2.0, part 1)

Spec: `Faro_Companion_2/IMPLEMENTATION.md` (owner's design brief). This part covers steps 1–3 of
its sequence for pictures, galleries, sound, film and documents. Base: main `c0482b2`.

## Root cause (from the code)

The owner asked Luna for a picture from the Companion; the Companion showed the words
("¡Aquí tienes la segunda versión…") and no picture, while the full chat had it.

- The Companion only receives text: `answer = lastSpokenAnswer(chat.messages)` (Chat.tsx). It never
  received `message.media`, and `readable()` strips `MEDIA:` lines.
- Faro already had a way to show results over the Companion (`ModeResult`), but it looked only at
  the **last** assistant message (`lastAnswerId`). The engine often delivers the picture in one
  message and the words in the next, so the last message was words only and nothing opened.

Not yet confirmed against the owner's real session (we do not read his conversations); the fix
covers both cases (picture in the same message, or in an earlier message of the same turn).

## What changed

| Path | What |
|---|---|
| `shell/src/companion-result.ts` | `turnResult(messages)`: everything the agent said after the owner's last message, gathered into one result (files from `MEDIA:`/ticked paths and engine attachments, deduplicated, order kept). Key = the files themselves, so the same result read again from history is not news. Slash commands are ignored. Only local paths (same rules as the chat: no links, no `..`, not the owner's inbox). |
| `shell/src/companion-result-view.tsx` | The panel: files first (so they are in sight on small phones), count when several, then the words; "Ver en el chat" and "Cerrar" always visible below. A closed result leaves a "Ver resultado" button. Reuses the chat's `FileCards` and its `Viewer` (full screen, Download, ✕). |
| `shell/src/Companion.tsx` | New optional props `result`, `resultClosed`, `onResultClose`, `onResultOpen`. With a result: the face gets small (still alive, still the way to talk), the panel takes the caption's place. Cards, the weather and shown things still come first. Hidden while Play/Shortcuts are open. |
| `shell/src/Chat.tsx` | Opens the result once when it arrives: not while the answer is still coming, not what was there when Faro opened or in a conversation just switched to, not if the written chat is open, not for answers to questions older than 30 min (same rule as before). Answers with links or tables but no files still use `ModeResult` as before. |
| `shell/src/styles.css` | Layout: under the clock, swipe gallery (horizontal snap only), 48 px buttons, focus rings, reduced motion. |
| `shell/src/i18n.ts` | `compResultTitle`, `compResultCount`, `compResultChat`, `compResultOpen` (EN/ES). |
| `shell/gallery/gallery.tsx` | `#phone?result=image|gallery|mix|closed` for screenshots. |

No server, engine, permission or protocol change. Nothing plays by itself (sound and film keep the
chat's player: `preload="metadata"`, a tap to play).

## Tests

- `shell/test/companion-result.test.ts` (9): picture and words in separate messages; `MEDIA:` line;
  words only; earlier turn not shown again; key stable live vs history and changes with a new file;
  a file named twice shown once; slash command; links, `..` and inbox paths rejected; order kept.
- `npm test` in shell: 76/76. Core: 127/127. `tsc --noEmit` clean. `npm run build` OK.

## Size

Main bundle 1,271,051 → 1,274,313 bytes (+3.3 KB; gzip +1.5 KB). CSS +2.5 KB.

## Screenshots (gallery, Chromium)

Idle, picture, gallery of 3, picture + song + PDF, closed (Ver resultado), full screen viewer,
landscape 915×412, small phone 360×640. Sent to the owner in the conversation (not in the repo).

## Matrix status

| ID | Status |
|---|---|
| M01 picture made from the Companion | Done (gallery); pending on the owner's phone |
| M02 same result from the full chat | The chat shows it as before; the Companion shows what arrives while it is open |
| M03 during a voice call | Pending (part 2): check how call answers reach the chat session |
| M04 late result | Same turn gathered, deduplicated by file; pending real engine check |
| M05 gallery | Swipe, keyboard scroll (focusable), order kept |
| M06 audio/video | Tap to play, no autoplay (chat's own players) |
| M07 PDF/3D/documents | Document card → existing viewer; 3D/Office keep the chat's behaviour |
| M08 reconnect/history | Key by files: no reopening on history reload |
| M09 close/new result | Closed stays closed; a new result opens |
| M10 errors/expired | Chat's behaviour (link renewed once, card hidden if missing). Retry button: part 2 |
| M11 session switch | Switching conversations does not open the other one's result |
| M12 malicious reference | Same path rules as the chat (tested) |
| M13 Android/tablet | Pending on device (TalkBack, keyboard) |
| M14 Car Mode | Car Mode is its own screen; nothing is shown there |
| — Phone control off | Fixed 2026-12-30: with Accessibility off, the voice-only link (CallLink) ignored `show`, `card` and `face`, so drawings, games and cards never appeared in calls; it passes them on now |
| M15 repeated open/close | Pending measurement on device |
| M16 regressions | Existing tests pass; pending owner's test on his phone |

## Rollback

Revert the merge commit (or install the previous release). No data or settings involved.
