# Faro OS

**Your own AI agent, running on a server you control, reachable from any browser.**

[![CI](https://github.com/daverjorge46/faro-os/actions/workflows/ci.yml/badge.svg)](https://github.com/daverjorge46/faro-os/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Status: early](https://img.shields.io/badge/status-early%20development-orange.svg)

[Español](README.es.md)

> **Don't want to run a server?** [**YoYoClaw**](https://yoyo-claw.com) hosts a private Faro for you, with Faro Phone for Android, ready in minutes: **7 days free, then $15/month**. Try it at [yoyo-claw.com](https://yoyo-claw.com).

Faro OS turns a stock Ubuntu server into a personal, agent-first system. You open it from a phone, tablet or desktop browser (it installs as an app) and work with an agent that does what you would otherwise do at a computer: run commands, write and run code, browse and sign in to sites, install software, manage files, mail and cloud storage, and run tasks on a schedule.

It is not a new Linux distribution. It is a small layer on top of Ubuntu and the [OpenClaw](https://github.com/openclaw/openclaw) agent engine that answers the question a personal agent raises once it has a whole machine: who authorizes it, with which accounts, and through which door.

> [!WARNING]
> **Early development.** Faro OS is a few weeks old and changes daily. It runs every day on one real server, used mostly from a phone; what has been verified, and how, is under [Status](#status). Nothing here has had an independent security audit. Do not put it in front of data you cannot afford to lose.

<p align="center">
  <img src="docs/screenshots/companion-en.webp" alt="The animated screen (Companion), over a city at night" width="32%">
  <img src="docs/screenshots/messages-en.webp" alt="Messages read on the animated screen" width="32%">
  <img src="docs/screenshots/backgrounds-en.webp" alt="Picking a drawn background in Settings" width="32%">
</p>

## What it does

Faro opens on its own chat with the agent, built for a phone first, with five sections at the bottom:

- **Chat.** The agent's conversations: create, rename, pin, archive and delete them. Answers stream in with the work behind them (tools, searches, pages). Pick the model and how hard it thinks, see how full the context is, type `/` for the agent's skills, or send a question aside to Grok or Gemini. Attach files up to 200 MB. Pictures, audio, video, PDFs, documents and **3D models (GLB/glTF)** open right in the chat.
- **Voice.** Dictate into the composer, or hold a spoken conversation in the chat itself: the microphone button is a single switch (it closes while the agent speaks, and tapping it cuts the agent off and listens). The agent's voice, accent, pitch and speed are set in Faro, and the same voice is used everywhere it speaks.
- **Modes.** Change how the agent talks, for fun: serious, spicy, unhinged, "therapist", storyteller, language tutor, meditation, two for children and more. Each mode has its own conversation and its own memory.
- **Companion.** The agent's animated face full screen, Faro's home view on the phone, for anyone (older people, children, people who see or move with difficulty): it listens, thinks, works, talks, makes faces and reacts when you stroke it. Behind it, a background drawn by Faro (the sky of the hour, or a city at night, a beach, mountains, the sea floor… chosen in Settings or by asking), still but for small twinkling lights, its colours following the time of day. It shows animals, shapes, letters, cards, games and videos, a music player while something plays, and the agent calls you from it at the times you choose (Care). An answer with something to look at opens over it with one big Back button.
- **Car mode.** A dark, large screen for a dashboard tablet or a phone in a holder: one big button to talk, what the agent said in large letters, Maps, Waze, music and phone one tap away.
- **Browser.** A Chrome on the server that you and the agent share. On a phone you see just the page, phone-shaped, with the mobile version of sites; on a computer, a desktop page. Touch, scroll and type go straight to it, and you sign in to sites yourself. When the agent opens a page while it works, Faro brings you to it. The agent's whole Linux desktop (XFCE) is one tap away.
- **Plans.** Goals, ideas and notes you keep with the agent, **Expenses** (by month and category), **100-day challenges** (a habit a day, with a streak), all of them also by voice, and **Tasks**: everything it does on a schedule, the week ahead day by day, each task's last result, and switches to pause, run now, see the history, change or delete.
- **Library.** The agent's files and a wall of its media. Files deleted here go to a trash on the server for 30 days.
- **The agent's sheet.** What it did and is scheduled to do, a summary of your mail it keeps, the approvals it asked for, and the files that say who it is.
- **My documents.** Your important papers (ID, driving licence, insurance, health card, receipts) sealed on your server and shown after your phone's fingerprint or PIN. Scan them with the camera, add a file, or ask the agent to bring a copy from your email: it can hand copies in but never reads them.

Around the agent:

- **One door, opened by a passkey.** HTTPS on your own domain, no passwords. Sign-in with Google can be turned on for an administrator and the people they add. Devices are enrolled with a single-use code or a QR code.
- **Root, with your say.** The agent runs as its own unprivileged account. When it needs root it asks, and the request appears on top of whatever you are looking at: allow it once, always allow that exact command (in that folder, with those very files), or deny it. Every request is logged.
- **Secrets without the chat.** When the agent needs a password (a mail app password, say), you type it in a card or in the key vault; it never appears in the conversation.
- **Your accounts.** A ChatGPT or Claude subscription, free tiers or API keys; the engine moves to the next model when one fails. A vault keeps API keys encrypted on the server. **Menu → AI models** is the one place that decides which model does each job (the agent's brain, the animated screen, the voice of calls, the phone's hands, images and videos, direct questions); a change of the brain reaches every conversation, the helpers and the automations (with the account each signs in with), and the page says if anything was left behind. The same page sets how much the agent thinks before it answers (Quick, Balanced, Thorough), for every conversation, helper and automation.
- **Your cloud storage.** Google Drive, Dropbox or OneDrive, connected by you through the shared browser (with [rclone](https://rclone.org)); the agent asks before deleting or overwriting anything.
- **Your phone (Android).** Faro Phone, an app your server builds and signs for you alone: Faro itself, a real hands-free call with the agent (speech to text on your server, barge-in, mute, Bluetooth), the agent using the phone's apps when you ask (asking yes or no on the phone before anything that matters, or teaching you where to tap), music started and closed apps swiped away from the recent apps just as you would, and the phone's assistant on the power button. It stays out of passwords, authenticators, wallets and banks. Android 10 and newer. It also shares the phone's location, calendar and a photo when the agent asks for them, so no other app is needed. One QR code installs and links it, and a guide in the app walks through its permissions. Guide: [docs/faro-phone.md](docs/faro-phone.md).
- **A brain shared by every AI.** Context, memory and skills in a private Git repository of yours, given to the agent and to every task Faro sends elsewhere.
- **Light and dark themes, text size**, and **updates with one tap**.

## How it works

```
phone / tablet / desktop browser (installable app)
        │  HTTPS on your domain (certificate obtained automatically)
        ▼
     Caddy ──► faro-core (loopback)
                  │  /faro/…   Faro: chat, panes, passkeys, devices, vault, updates
                  │  /faro/api/browser/cdp/…  the shared browser, owner only
                  │  /…        relayed to the agent engine, signed-in devices only
                  ▼
           agent engine (loopback, unprivileged account "faro-agent")
              │   conversations, tools, schedules, the desktop it drives
              │   shared Chrome (DevTools on loopback only)
              │ faro-sudo <command>
              ▼
           faro-root (root) ── asks faro-core: did the owner allow this?

     Faro Phone (Android) ──► faro-core /faro-phone-app/<key> ──► faro-stt (speech to text)
```

- The agent engine and the shared browser never face the internet. `faro-core` is the only way in, and it vouches for you to the engine in headers a browser cannot set.
- `faro-root` is the only process that runs as root. It cannot decide anything: it asks `faro-core`, over a socket the agent's account cannot open, whether you allowed the command.
- Faro does not fork or patch the engine. It configures it, puts a door in front of it, and adds the parts that belong to the machine and to you. The engine's own interface is still there, under **Advanced**.

More in [docs/architecture.md](docs/architecture.md) and [docs/security.md](docs/security.md).

## Quick start

You need a fresh **Ubuntu Server 24.04 or newer** (4 vCPU and 16 GB RAM recommended, 8 GB minimum), a hostname with a DNS A record pointing at it, ports 80 and 443 open, and SSH access with a key. A VPS is the reference target; a computer at home works only if it can be reached from the internet on those ports.

```bash
git clone https://github.com/daverjorge46/faro-os.git
cd faro-os
sudo ./install/install.sh --domain faro.example.com
```

The installer prints a one-time link. Open it on your phone or computer, name your system and your agent, and create your passkey. A short set-up guide follows: your agent's name, emoji, picture and personality, connecting a model account so it can think (it asks which you already have: ChatGPT, Claude, or none, which leads to a free Google Gemini key in three steps), and connecting Faro Phone with one QR code.

Full guide, including what the installer changes on the machine: [docs/installation.md](docs/installation.md).

## Status

"Live server" means the one server Faro OS runs on today, used daily by its owner, mostly from an Android phone.

| Area | State |
|---|---|
| Passkey sign-in, device enrollment and removal | Working. Automated tests and a real-browser run with a virtual authenticator. |
| Faro's chat: conversations, models, attachments, files and media in the chat | Working on the live server, used daily from a phone. |
| Voice: dictation, spoken conversation with the microphone as a switch, voice settings | Working for the owner. In the browser, recognition is the browser's own; in Faro Phone it runs on the server. |
| Shared browser, phone-shaped on phones | Verified on the live server at phone and desktop sizes (open a site, tap a field, type, search) and used by the owner with the agent. Bringing you to the page the agent opens: **not yet seen in a real conversation**. |
| The agent's full desktop, watched and controlled from the browser | Working on the live server. |
| Root approval | Working. Verified in a browser with real root execution; a script in the page cannot approve. |
| Plans (goals, ideas, notes) and the agent's sheet | Working on the live server. The Mail section shows what the agent writes there. |
| Expenses and 100-day challenges | Verified on the live server (adding, the month's summary, marking a day, deleting). **Not yet used by voice in a real conversation.** |
| Modes | Used by the owner on the live server and on his phone (picking a mode, its own conversation). The modes' memory: **new**. |
| Car mode | Checked on the live server at a tablet's size. **Not yet tried on a car tablet.** |
| Scheduled tasks | Listing and the week ahead verified with the live server's tasks. Pausing verified as a no-op; run now and delete **not yet used on a real task**. |
| Deleting files from the Library | The server side verified (refusals of protected and missing files); **not yet used on a real file**. |
| 3D viewer | Built and tested in the build; **not yet opened on a real model in the interface**. |
| Cloud storage | Google Drive and Dropbox connected by the agent on the live server. |
| Updates from the interface | Working: the live server is updated this way many times a day. |
| Installer | Re-run on every update of the live server. **A clean install of this version on a fresh machine has not been done yet.** |
| Faro Phone | Built on the live server and used daily by the owner on a Pixel (Android 17): the app, the native call, the agent using the phone's apps (calls, WhatsApp, Bluetooth, music, Maps), the assistant on the power button. Yes/no questions, teaching and notifications: **new**. Android 10 to 12: **not yet tried on a real device**. |
| Separate data for each person | **Not built.** People you add ask through the single box (a thread each) and cannot open the agent's chat or engine, but they talk to the same agent, with its files and memory. See [docs/security.md](docs/security.md). |
| Notifications when the app is closed | In Faro Phone (the agent finished, an approval is waiting). Web push for the browser: not built. |
| Companion, its widget and sky colours | Used by the owner on his phone. The widget: **new, not yet seen on a real home screen**. |
| My documents | Sealing, the agent's hand-in and the passkey check covered by automated tests. Opening them on a phone signed in with Google (the fingerprint key made in Faro Phone): **new**. |
| Calls that behave naturally (a few seconds to add something, music after the call, standby on background voices or quiet, the microphone resting during long work but hearing the agent's name or "para", the wake phrase after calls) | **New**: built and tested in the build, not yet tried in real calls. |

The plan is in [docs/roadmap.md](docs/roadmap.md).

## Repository layout

| Path | What it is |
|---|---|
| [`core/`](core) | `faro-core`: the public door. Node 24, TypeScript run directly with no build step, two runtime dependencies. |
| [`shell/`](shell) | Faro's app under `/faro/` (React): the chat, the panes, sign-in and system pages; and `overlay.js`, the layer added to the engine's own interface. |
| [`root/`](root) | `faro-root`, the one privileged daemon, and `faro-sudo`, the command the agent uses to ask for root. No dependencies. |
| [`install/`](install) | The installer and its systemd, Caddy and engine templates, including the shared browser (`faro-browser`) and the Library's trash (`faro-trash`). |
| [`skills/`](skills) | Skills every installation gives its agent from the start (documents, spreadsheets, PDFs, taxes, YouTube). |
| [`phone/`](phone) | Faro Phone, the Android app (Kotlin, OkHttp and AndroidX WebKit), built and signed on each server by `faro-phone-build`. |
| [`docs/`](docs) | Architecture, installation, Faro Phone, security model, roadmap. |

## Development

Requires Node 24.16 or newer.

```bash
cd core && npm install && npm test

# run the core against a built shell
cd ../shell && npm install && npm run build
cd ../core
FARO_ORIGIN=http://localhost:8787 FARO_DEV=1 FARO_DATA_DIR=./.data FARO_SHELL_DIR=../shell/dist npm start

# in another terminal, with the same environment: print a setup code
node src/cli.ts enroll
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## How this project is built

Faro OS is written by [Claude](https://claude.com/claude-code), Anthropic's AI model, working in Claude Code. The project owner ([@daverjorge46](https://github.com/daverjorge46)) sets the direction, makes the product decisions and reviews the work; analysis and design are done together in conversation.

That is stated plainly because it matters for trust. The code was not written line by line by a person, and it has not been independently audited. What has been verified, and how, is listed under [Status](#status); everything else should be assumed untested. Reviews, issues and corrections from people are especially welcome.

## Security

Faro OS gives an AI agent a path to root on a machine that is on the internet. Read [docs/security.md](docs/security.md) before installing it, and see [SECURITY.md](SECURITY.md) for how to report a vulnerability.

## Acknowledgements

Faro OS stands on [OpenClaw](https://github.com/openclaw/openclaw) (the agent engine, MIT), [emojibase](https://emojibase.dev) (emoji names, MIT), [Noto Animated Emoji](https://googlefonts.github.io/noto-emoji-animation/) (the moving animals and things, CC BY 4.0, by Google), [Caddy](https://caddyserver.com) (HTTPS), [SimpleWebAuthn](https://simplewebauthn.dev) (passkeys), [ws](https://github.com/websockets/ws), [noVNC](https://novnc.com) (the desktop view), [PDF.js](https://mozilla.github.io/pdf.js/), [model-viewer](https://modelviewer.dev) (3D models) and [rclone](https://rclone.org) (cloud storage).

## License

[MIT](LICENSE). Use it, change it, share it.
