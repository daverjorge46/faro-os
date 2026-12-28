# Faro Phone

Faro Phone is the Android app of Faro OS (Android only: on an iPhone, Faro works as a web app added from Safari; see what each can do at [yoyo-claw.com](https://yoyo-claw.com/#devices)). One app does four things:

1. **Faro itself**, full screen, exactly as in the browser (the same pages, inside the app).
2. **A real call with the agent**: hands-free, with barge-in, that keeps going while you use other apps.
3. **The agent using the phone** when you ask: it reads the screen, opens apps, taps, scrolls and types.
4. **The phone's assistant**: hold the power button and the agent is listening, wherever you are.

It is built and signed by your own server (nobody publishes it), and talks only to your own Faro. It installs on **Android 10 and newer** (phones, tablets, car tablets).

The design goal is that someone who is not at ease with phones (older people, people with little sight or movement) can get things done by talking: big buttons, plain words, one thing at a time, and the agent asking before anything that matters.

## Install and link

**The easy way (one QR code).** In Faro's set-up guide (phone step), or **Menu → Settings → Faro Phone → Connect a phone**, Faro shows one QR code. Scan it with the phone's camera: a page opens that installs Faro Phone and links it to your Faro in one go (on the phone itself, **Continue on this phone** does the same). The app then opens a short guide, with drawings, that asks for each permission in turn: talking and calls; location and calendar (optional); Android's "restricted settings" (Android 13 and newer, for apps not installed from Google Play); and the phone-control switch in Accessibility. Each step says why, and can be skipped and done later.

**By hand.** The same page in Faro keeps the manual way under "Other ways": download the app, then press **Link** and open the link on the phone. The app asks you to confirm the server's name: say yes only for your own Faro.

- **On a self-installed Faro** the app is built and signed by your server: **Menu → Phones → Faro Phone**, accept Google's Android SDK licence and press **Build** (a few minutes the first time; later builds happen by themselves when Faro is updated).
- **On YoYoClaw** everyone gets the same published app (below); there is nothing to build.
- **As the assistant (optional).** Android **Settings → Apps → Default apps → Digital assistant app → Faro Phone** (it shows under your agent's name). On a Pixel also: **Settings → System → Gestures → Press and hold power button → Digital assistant**.

**Updating.** When Faro has a newer build, **Menu → Phones** shows **Update**. The download opens Android's installer; install over the old one and nothing is lost.

**What the agent can ask the phone for** (only when you ask it something that needs it): where the phone is (an address, never tracked in the background), what is on the calendar in the next days, and a photo with the camera (you take it; it goes to the agent like a screenshot). No other app is needed.

## How a call behaves

The first goal of a call is a natural, fluid conversation while the work happens behind it. What it does at each moment:

| Moment | What happens |
|---|---|
| The call starts | With the button, the power button, the widget or "Oye <agent>". After the wake phrase the microphone opens once the greeting is said, so what was being said around the phone does not get in. With the Companion as Faro's view, a call shows its big face, never the small bubble. |
| You talk | Everything goes to the realtime voice, which decides when you have finished. A small open model on your Faro (Smart Turn v3 + Silero VAD, ideas from LiveKit Agents and Pipecat) listens too: the call log notes how each turn ended and how fast the voice answered, and after a long silence with no answer it nudges the voice. |
| You talk over the agent | It stops at once and listens. While it speaks, only a voice clearly louder than the room (someone talking to the phone) gets through, so a TV or people around do not cut it off; the moments just before go along, so no word is lost. |
| A cough, a door or a short "ajá" over the agent | The phone stops its voice, but what the voice would hear waits a moment (under a second): if nobody is really talking, the agent goes on from where it was cut, its answer not lost. If someone is, the voice hears it all and stops. |
| Something that takes time (email, the web, a task in the phone's apps) | One line ("I'm on it; I'll rest the microphone meanwhile and tell you"). The microphone rests, so no other voice gets in, but the **phone keeps listening by itself** for the agent's name or a word like "para", "espera", "cancela": the name opens the conversation, a stop word stops the work. Now and then it says what it is doing. When the answer is back the microphone opens and it tells you. |
| An answer with something to look at (a picture, a document, a link) | It says the main point and that it leaves it on your screen. On Faro, the Companion shows it over itself with one big Back button; when Faro is not in front, a notification says "Tap to see what you asked for". |
| The last thing is done | One short line, no "anything else?". The call **keeps listening about 8 seconds** in case you add something; then it steps aside. |
| Music | Named (a song, artist or playlist) or not ("reproduce lo que está", "dale play"): one line ("Ya suena, cuelgo para que la escuches"), the call ends, and the phone itself starts it: the play key, then the play button on screen, then YouTube Music, at a volume that is heard (raised to half if it was under a third). It checks that sound really comes out; if not, the phone's hands finish it, and only then is the owner told. Next and previous end the call too. Faro's animated screen comes back with what is playing and the player's buttons. While the agent talks during a call the music is kept low. |
| The volume ("sube la música", "habla más alto") | Changed, and the call goes on. |
| Background voices in another language, talk not meant for it, or quiet (45 s; 3 minutes on the animated screen or in the chat, where people play, listen and think) | It steps aside, waiting for the wake phrase. Calling again within 10 minutes in the same conversation picks up the thread (the story, the game, the task). |
| The animated screen's big buttons and game cards during a call | They go to the call's voice as your own words: it tells the story showing its animals, plays and answers each card you touch. Pressed while the voice reconnects, they are said as soon as it is back. |
| Google's voice session is renewed (every several minutes, or after an error) | The call goes on in a new session that knows the call so far; answers that arrive meanwhile wait for it. If the voice cannot come back, the call ends with a notice ("Se cortó la voz…"): it never switches to another voice halfway. |
| After any call | "Oye <agent>" stays on for a while, even outside the Companion: three hours after music, background voices or quiet; fifteen minutes otherwise. |
| A task that shows you something (the home screen, an app, a map) | The phone stays there. Faro and the Companion's face come back only when you open them or ask. |
| You hang up | You stay where you are. When the agent ends the call with a task done, Faro comes back to the view you chose in Settings → Appearance (Companion, normal or car). |

## Talking with the agent

- **Start a call**: the phone button at the top of Faro, the button in the app's settings, or hold the power button.
- **Hands-free**: just talk; after a short pause (1.2 s by default, 0.8 to 2.2 s in the app's settings) what you said goes to the agent. Talk over the agent to interrupt it.
- **It answers in its own voice**, the one chosen in **Faro → Settings → Voice**, and starts speaking as soon as its first sentence is written.
- **Mute** (🎙 in the bubble, or next to the phone button in Faro) to talk with someone else while the agent keeps working; tap again to be heard.
- **Shortcuts instead of tapping.** Everyday things go in one step, without searching or typing on screen: a WhatsApp or SMS message (the chat opens with the text written; it is sent only after you say yes), a phone call, an alarm or a timer, and looking up a contact's number. The realtime voice does these itself. When the agent does have to use an app, it can send several steps at once (`run`) and the phone does them one after another, stopping at the first that fails, so the agent thinks once instead of once per tap. Each command's time is in the connection log, to see where a slow task spends it. Faro Phone asks for Contacts and Phone permissions for this.
- **The phone's hands.** In Settings → Voice → *The phone's hands* you choose who does tasks inside the phone's apps: the agent step by step (careful, slow), or a fast model (Gemini Flash with the Gemini key, or Claude Haiku with a key named `anthropic` in the vault), recommended one marked. The fast model does the whole task by itself on this server: each step it reads the screen as a short list (a screenshot only when it asks), answers one action, the phone does it, and so on, up to 30 steps or two minutes; it asks the owner on the phone before sending, buying or booking, never types passwords, and the phone keeps its private apps closed to it. The agent passes it whole tasks (`task`), and the realtime voice can too (`phone_task`); the last tasks show their time per step, to compare.
- **The Companion widget** (round): the agent's kaomoji face, animated by the widget itself by state (blink, listen, think, work, talk, sleep), on the sky's colours of the moment (dawn, day, dusk, night, and the weather: Open-Meteo, position rounded, every 30 minutes) with a ☀/☂ temperature. A touch starts a call.
- **Widgets** on the home screen (hold the home screen → Widgets → Norton): the **bubble** (2×2), the floating bubble's closed circle with its state on top, the agent in the middle (a touch opens the chat), talk or hang up below, and music and "my day" either side (in a call, mute instead of music); the **button** (1×1), the agent's picture in its round bubble: a touch starts a call, and in a call hangs up; the ring is orange when ready, green in a call, grey when not linked. The **card** (4×2): the picture and its state, its last answer with when (a touch opens the chat in Faro), and three quick questions with short labels (My day, Music, Home) that start a call already asking them. These three do not animate (the Companion widget does), so the state is the ring's colour and a line of text; they update as the state changes and when an answer arrives (the server sends the last one on every reconnect), and show only what the agent answered.
- **One call, one conversation.** The call stays in the conversation it started in (on the animated screen, the Companion's or the chosen mode's). It moves only when you choose: picking a mode or a conversation, or asking for a mode aloud. Opening another screen of Faro, or the phone starting "a call" again while one is on, does not restart it.
- **One voice.** In a call only the agent's voice speaks: Gemini's in a realtime call (what the agent says on the phone while it works is said by Gemini too), Faro's otherwise. The phone's own text-to-speech never speaks in a call; if Faro's voice could not be made, the words only show.
- **Music down while you talk.** When a call starts the phone's media volume (music, videos, podcasts) goes to the minimum, and comes back to where it was when the call ends, unless it was changed during the call. In the car, where the agent speaks through the media volume, the music pauses instead and comes back after.
- **The bubble** is the agent itself floating over other apps: one round bubble with an orange border holding everything. At the top, what it is doing; in the middle its picture (the app's icon, made from the agent's avatar) with its state around it as in Faro: a breathing ring while it listens, dots turning while it thinks, a turning arc while it works, ripples while it speaks, red on a problem, a muted badge; round it, big buttons (talk or hang up, mute, close). Its last words show in a card just under the circle. Touch the picture to open the chat in Faro; hold it to call or hang up; drag the circle anywhere. Every control is at least 48 dp and named for TalkBack, and the effects stand still when the phone's animations are off (Accessibility → Remove animations).
- **Realtime voice (Gemini Live)**, when the vault has a Gemini key: the call streams your voice to Google's realtime voice model, which hears when you have finished, answers in under a second in its own voice and stops the moment you speak over it. It knows you (the agent's `SOUL.md`, `USER.md` and `MEMORY.md` are in its instructions, read when the call starts) and answers by itself what it can. For anything to do or to look up (reminders, calendar, email, messages, the web, files, using an app) it does it in the conversation the call is in, as one assistant (it never talks of passing things to anyone): it says it is on it, waits for the real answer while telling you now and then what it is doing (reading the email, checking the calendar), and then tells you the result; it never says something is done, or that it cannot, before the answer comes. What the agent does from the chat during the call (you can write to it there too) is passed to the call's voice, so it knows it was done and never says it cannot do what it just did. Voice notes, photos and files go through the agent (the call's quick message tool writes text only). "Me", "a mí" or "mi número" is your own number, taken from your profile (`USER.md`), never a contact with your name; if the profile has no number, it asks you once and the agent saves it. If the phone's line drops for a moment (coverage, a tunnel), the call waits up to 45 seconds and goes on where it was. Apps it opens itself (`open_app`), without the agent; music (YouTube Music) and directions (Google Maps) it starts on the phone itself, and it can search the agent's memory. In the car, while its voice plays through the speakers it hears silence (no talking over it there), and its last words show on the car screen. When the call ends, its transcript is added to the conversation so the agent knows what was said. Its voice is one of Gemini's 30 voices, with a **tone** (natural, kind, very kind, warm, cheerful, calm, energetic, professional) and how much of it (a little, medium, a lot), said to Gemini as a speaking style; chosen in Faro → Settings → Voice → **Voice of calls** (Listen has Gemini Live greet you in it; `FARO_LIVE_VOICE` overrides it); `FARO_REALTIME_VOICE=off` turns it off. Play, pause, next song and the volume go through the phone's media buttons and volume (`media`), not the screen, and `play` checks that sound really comes out (pressing play if not) so neither Gemini nor the agent says music is on when it is not. Google ends a voice session after some minutes or when it hears nothing for a while: the call goes on in a new one (a muted phone keeps sending silence). A call lasts until you hang up; only five minutes of complete silence put it on standby, and the agent hangs up by itself only when it goes off to do something long. The realtime model is chosen in **Menu → AI models → The voice in calls** (Automatic picks Gemini 4 live or newer when the key offers it, faster to answer; or any live model the key offers). Anything for later ("at 4:30 do…") is handed to the agent, which schedules it as an automation; a promise without doing it is caught and done. Without a Gemini key, or if it fails, the call goes on the usual way, below.
- **Transcribed on the phone**: on Android 12 and later, the phone turns each phrase into text itself while you say it (Google's ML Kit speech recognition, its advanced model on phones that have it such as the Pixel 10; fed by the call's own microphone; the language is downloaded once, at the first call), so the text is ready when the pause comes; only the text goes to Faro. If the phone cannot (older Android, the language not downloaded, an error), the phrase goes to Faro's server to be transcribed, as before. It can be turned off in the app's settings (Voice → Transcribe on the phone).
- **One answer to what you said, even in pieces**: if you speak again before the agent has answered (you paused mid-thought, or you add "no, the other one"), it stops that answer and gives one answer to everything you said. If you speak while it talks, it stops and listens. While it is doing something on the phone for you, a short "ok" does not stop it.
- **A soft tone** tells you your phrase reached the agent: it is its turn. It can be turned off in the app's settings (Voice → Tone when heard).
- **Bluetooth**: the call uses a Bluetooth headset or car audio when there is one, otherwise the loudspeaker; music keeps its route.

How a turn works: the phone records your phrase and sends it to your server, which turns it into text (faster-whisper, on the server, only the parts with a voice), gives it to the agent with light thinking, and sends each sentence of the answer back as audio while the agent writes the rest (the voice of each sentence is made while the one before it plays). Where the seconds of each turn go (transcription, the agent's first words, its first sound) is shown in Menu → Phones, under the call diagnostics.

## The agent using the phone

When you ask ("open WhatsApp and call Ana", "turn on Bluetooth"), the agent reads the screen, opens apps, taps and types. When it is done the phone stays on what the task left on screen; Faro comes back when you open it. It also can:

- **Ask you yes or no on the phone** before anything that sends, pays, deletes or changes a setting: a big card over the app, read aloud; in a call just say "sí" or "no". No answer in a minute is a no.
- **Teach instead of doing**: "show me how to send a photo" puts a pulsing ring and a big caption on each button for you to tap yourself.
- **Wait for the screen** before tapping, so a slow app does not make it miss.
- **Read your notifications** ("any new messages?"): only those that arrived since the app started, kept in memory only, never from private apps.

It never looks at or uses banking, wallet, authenticator or password apps, never reads or types into password fields, and does nothing while paused (from its notification or the app's settings).

## Incoming calls

When the phone rings, the agent tells you who it is: in a call with it, its voice says who is calling and asks whether to answer ("sí" answers on the loudspeaker and the call with the agent ends; "no" declines); otherwise it says "Te está llamando …" out loud in its own voice, even with the ringer off. A number not in your contacts is said as such. Faro Phone asks for the Phone, Call log and Answer calls permissions for this. The agent can answer or decline too (`answer`, `decline`), only when you say so.

In a realtime call you can also say "cuelga" or "adiós" to hang up (it says goodbye first) and "silencia el micrófono" to mute; the agent can do both too (`hangup`, `mute`).

## Closing apps

"Cierra YouTube Music", "cierra todas las apps": the agent closes them the way a person does. The phone opens the recent apps, finds the app's card (sliding the row if it is not in view), swipes it up and checks it is gone, then brings Faro back; "all" presses Clear all. A player (YouTube Music, YouTube, Spotify…) is paused first, since closing its card does not always stop the sound. The agent only says an app is closed when the card really went away (`close <app>`, `close all`; `close_app` in a call).

## Companion

The agent's face, full screen: Faro's home view on the phone, for anyone (children, older people, or whoever likes it). Choose the view in **Settings → Appearance → Faro opens in** (Companion, normal or car); inside Faro Phone the Companion is the default, and old links to the simple view (`?simple=1`, the widget) open it.

- **The face** is drawn live: it breathes, blinks and looks around; it listens, thinks, works (a small sign of what: mail, weather, calendar, web…), and its mouth follows the agent's voice. Asked for, it makes faces (happy, sad, surprised, in love, sleepy, silly…). Left alone two minutes, it falls asleep.
- **Stroking it** makes it react with a different face each time; a slow stroke that goes on makes it purr, a quick rub gives it tickles.
- **The background** is drawn by Faro, never a picture: the sky of the hour by default, or a chosen scene (city at night, beach at sunset, mountains and moon, desert, lighthouse, under the sea, garden and rainbow, fireworks, planets, northern lights…), up to three layered with colours and up to four emojis. It stays still, with only small lights twinkling in place (stars, lit windows, fireflies), and its colours follow the time of day. Pick it in **Settings → Background of the animated screen** (ready-made scenes, or make one from a few words), or ask the agent ("pon de fondo una ciudad de noche"): a background asked for in the chat is drawn at once by Faro itself.
- **What the agent shows**: about 170 drawn animals and things, plus any emoji of the phone by name in Spanish or English (a comb, a castle; "otro perro" shows a different one), now and then a kaomoji beside its face when it laughs or celebrates, shapes, letters, numbers and words, the weather, cards with mail, messages and lists, touch games (each option as a picture with its name), stories drawn as they are told, and YouTube videos inside a glowing frame. **Swipe across the screen** (either way) to clear what is shown.
- **Music**: while something plays, a card shows what it is with big previous, play/pause and next buttons (a video on the screen too: play/pause and ±15 s); they go when nothing plays, or a minute after a pause made there.
- **Buttons** at the bottom: home (two taps to leave), chat (the conversation slides in under the face), the camera (its eyes follow you and it recognises the family), the agent's menu (what it is working on, its next automations, today, mail, reminders, tasks, weather, news, messages, music), play (stories, songs, games, learning, shapes, animals), modes, mute; under them **Tasks**, talk or hang up, and the **Library**, which open over the screen with all their actions (files, photos and videos open in full). The agent's **picture** at the top right opens its profile (name, picture, model, identity).
- **Back gesture**: it closes what is open on top, one thing at a time (a file, Tasks, the Library, a menu, the profile), and with nothing open it comes back to the animated screen. It never closes Faro.
- **The agent calls you** at the times set in **Menu → Care**: its face comes up with Talk, Not now, In writing and Later.

## My documents

**Menu → My documents** keeps your important papers (ID, driving licence, insurance, health card, car, home, bills) sealed on your server. They open after this phone's fingerprint or PIN, for a few minutes. Scan one with the camera, add a file, or ask the agent to find one in your email: it hands copies in (and says so only once Faro has sealed them) but can never read them.

- On a device signed in with its passkey, **Open with my fingerprint** uses it.
- On a phone signed in with Google, inside Faro Phone, the first time shows **Turn on my fingerprint**: the phone makes a key that opens the documents and nothing else (it cannot sign in, and only Faro Phone can make it). One phone holds it; turning it on on another phone replaces it.

## Car mode

On a car tablet whose home screen is Faro (Settings → Appearance → **Faro opens in: Car view** appears only there), Faro opens a dark, large screen for a dashboard tablet: one big button to talk with the agent (with mute and hang up), what it last said in large letters, the time, one-tap **Maps, Waze, music and phone**, and ready-made phrases. It keeps the screen on and is remembered on that device, so a car tablet opens straight into it. For a tablet without its own data, share the phone's hotspot.

On a car tablet with Faro Phone, three things make it work like a car's own screen (Android does not let an ordinary app show Maps or Spotify inside its window; only Android Auto can):

- **Faro as the home screen** (app settings → Car tablet → Faro as home screen): the home button always comes back to the car view. Its **Apps** button lists every app of the tablet, since there is no other app list then. To undo it, the same row opens Android's choice of home app again.
- **Apps beside Faro** (on by default): on a tablet, Maps, Waze or music open in split screen next to Faro, where Android allows it (always on Android 12L and later; on older versions only when the screen is already split). Otherwise they open full screen and the home button brings Faro back.
- **Music controls** in the car view: play or pause, next and previous, for whatever app is playing, without leaving Faro.

## Android Auto

Faro Phone is also an Android Auto app: plug the phone into any car screen with Android Auto (or connect wirelessly) and the agent appears in the car's app list, next to the music players (Android Auto lets apps from outside Google Play in only as media apps). **Talk with <agent>** starts the call with ▶ (also quick questions, the modes as cards and the latest conversations); the car screen then shows the agent's face, drawn like the animated screen and changing with the call (asleep, listening, thinking, busy, talking, muted), its last words, a mute button, and ⏸ hangs up. On a phone this is the car view: Faro's own car screen is only for a dashboard tablet. Everything runs on the phone, as with Android Auto's own apps: the agent's voice and the music it puts on come out of the car's speakers, and the car's microphone hears you.

Because Faro Phone is installed from your own server and not from Google Play, Android Auto shows it only after this, once on the phone: open the Android Auto settings (Settings → Connected devices → Connection preferences → Android Auto), tap **Version** at the bottom ten times until it says developer settings are on, then in the ⋮ menu → **Developer settings** turn on **Unknown sources**. Then in Android Auto's settings → **Customize launcher**, make sure the agent is ticked. Unplug and plug the phone again.

The car screen lists **Talk with <agent>** (the main conversation), **Quick actions** (take me home, the nearest gas station, play my music, how long until I get there, what do I have today, messages, news, weather: each starts the call with that question), **Modes** as a grid of cards, and the latest **Conversations**: picking one starts the call in it, and the screen shows which, with the call's state. Music plays in YouTube Music and directions open in Google Maps, both shown by Android Auto. Android Auto lets apps from outside Google Play draw nothing of their own, only this kind of list and the player's screen; for maps, ask the agent ("take me home") and Google Maps or Waze, which Android Auto shows, does the navigating.

In the car, with Android Auto and no Bluetooth hands-free (as over a USB cable), the agent's voice goes out as media, so Android Auto plays it through the car's speakers; the music pauses during the call and comes back after. The phone does not listen while the agent speaks there (it would hear itself from the car's speakers), so to interrupt it, wait for it to finish or hang up.

The first call needs the microphone permission already given on the phone (any call from Faro Phone gives it).

## Modes

The 🎭 button (and the mode chip in car mode) changes how the agent talks: Serious, Spicy (cheeky, never sexual), Unhinged, "Therapist", Conspiracy (only silly, harmless theories), Motivation, Storyteller, Language tutor, Argumentative, Meditation, and two for children. In a call, say "modo picante" or "sal del modo".

Each mode has **its own conversation**, named after it in your list (pick the mode again to carry on, delete the conversation to start over) and **its own memory** (`faro/modes/<mode>.md` in the agent's workspace), read back each time the mode opens. Nothing from a mode goes into the agent's main memory.

## Troubleshooting

| What you see | What to do |
|---|---|
| The app does not appear as a digital assistant | Update to the latest build and restart the phone once. |
| The agent cannot use the phone | Turn on Faro Phone in Accessibility (and allow restricted settings first, on Android 13+). |
| The download does not open | Older builds only download: open it from the notification or Downloads; newer ones open the installer by themselves. |
| Answers are slow | Lower the pause in the app's settings; long conversations are slower (old screens and pages leave the agent's context after 5 minutes). |
| No sound in the car | Check the phone or tablet is paired with the car's Bluetooth; the call picks it up when it starts. |
| Screenshots fail on a car tablet | Android 10 cannot take them; the agent reads the screen as text instead. |

Security details: [security.md](security.md#faro-phone-the-agent-uses-the-phones-apps).

## The published app (YoYoClaw)

A hosted Faro (one container per person) builds no app of its own. Every one of them offers the
same Faro Phone, named YoYoClaw, built and signed once by CI (job `phone-release`) with a release
key kept only in this repository's Actions secrets (`FARO_PHONE_RELEASE_KEYSTORE`, base64 of the
keystore, alias `faro-phone`, and `FARO_PHONE_RELEASE_PASSWORD`).

- Download address (never moves): the `faro-phone` release, `faro-phone.apk`, with a Sigstore
  bundle (`faro-phone.apk.bundle`) and its certificate fingerprint and version beside it.
- `phone/published.json` holds that address and the certificate's SHA-256. The container reads it
  at start (`FARO_PHONE_APP_URL`, `FARO_PHONE_APP_FINGERPRINT` override it): Faro then offers that
  download, serves it in `/.well-known/assetlinks.json`, and accepts its passkeys.
- The person pairs it with their own Faro by the QR code in Settings → Faro Phone, as always.
- The key is the app's identity: a new key means every person must uninstall and reinstall.
- The release key was created on 2026-12-28; the owner keeps the keystore offline (it is not in this repository).
