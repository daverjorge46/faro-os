# Faro OS

**Your own AI agent, running on a server you control, reachable from any browser.**

[![CI](https://github.com/daverjorge46/faro-os/actions/workflows/ci.yml/badge.svg)](https://github.com/daverjorge46/faro-os/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Status: early](https://img.shields.io/badge/status-early%20development-orange.svg)

[Español](README.es.md)

Faro OS turns a stock Ubuntu server into a personal, agent-first system. You open it from a phone, tablet or desktop browser and talk to an agent that does what you would otherwise do at a computer: run commands, write and run code, browse, install software, manage services and files.

It is not a new Linux distribution. It is a small layer on top of Ubuntu and the [OpenClaw](https://github.com/openclaw/openclaw) agent engine that answers the question a personal agent raises once it has a whole machine: who authorizes it, with which accounts, and through which door.

> [!WARNING]
> **Early development.** Faro OS is a few days old and has just changed approach: it now puts the agent engine's own interface, and a desktop the agent drives, behind its passkey door. What works and how it was checked is under [Status](#status). Nothing here has had an independent security audit. Do not put it in front of data you cannot afford to lose.

<p align="center">
  <img src="docs/screenshots/home.png" alt="Faro OS home screen" width="49%">
  <img src="docs/screenshots/root-approval.png" alt="Approving a root command" width="49%">
</p>

## What it does

- **A whole Linux computer, run by the agent.** A graphical desktop (XFCE) lives on the server. The agent opens programs, browses, edits documents and shows you the result; you watch it live from your browser and can take over.
- **A real workspace.** Faro uses the agent engine's own interface: chat with attachments and photos, images and documents in the conversation, a terminal, a browser panel, the files the agent changed, several sessions and agents.
- **One door, opened by a passkey.** HTTPS on your own domain, no passwords. Sign-in with Google can be turned on for an administrator and the people they add; it is off unless you set it up. Devices are enrolled with a single-use code or a QR code.
- **Root, with your say.** The agent runs as its own unprivileged account. When it needs root it asks, and the request appears on top of whatever you are looking at: allow it once, always allow that exact command, or deny it. You can also open a trust window, and every request is logged.
- **The agent looks after itself.** It can change its own identity, avatar, configuration, skills and plugins.
- **Your accounts.** Use a ChatGPT or Claude subscription, free tiers or API keys; the engine switches to the next model when one fails.
- **One box for several AIs.** Write a task once; Faro sends it to the agent, or to Grok or Gemini when the task fits them better, and shows where it went and why.
- **A vault for API keys**, encrypted on the server and never sent back to a browser.
- **Updates with one tap**, from Faro's system pages.

## How it works

```
phone / tablet / desktop browser
        │  HTTPS on your domain (certificate obtained automatically)
        ▼
     Caddy ──► faro-core (loopback)
                  │  /faro/…   Faro's pages: passkey sign-in, devices,
                  │            administrator access, updates
                  │  /…        everything else, for signed-in devices only:
                  │            relayed to the agent engine's own interface,
                  │            with the Faro overlay (root approvals) added
                  ▼
           agent engine (loopback, unprivileged account)
              │   chat, tools, the desktop it drives (XFCE over loopback VNC)
              │ faro-sudo <command>
              ▼
           faro-root (root) ── asks faro-core: did the owner allow this?
```

- The agent engine never faces the internet. `faro-core` is the only way in, and it vouches for you to the engine in headers a browser cannot set.
- `faro-root` is the only process that runs as root. It cannot decide anything: it asks `faro-core`, over a socket the agent's account cannot open, whether you allowed the command.
- Faro does not fork or patch the engine. It configures it, puts a door in front of it, and adds the parts that belong to the machine: devices, root, updates.

More in [docs/architecture.md](docs/architecture.md) and [docs/security.md](docs/security.md).

## Quick start

You need a fresh Ubuntu Server 24.04 or newer (4 vCPU and 8 GB RAM recommended), a hostname with a DNS A record pointing at it, and SSH access with a key.

```bash
git clone https://github.com/daverjorge46/faro-os.git
cd faro-os
sudo ./install/install.sh --domain faro.example.com
```

The installer prints a one-time link. Open it on your phone or computer, name your system and your agent, and create your passkey. Then open **Menu → Models and accounts** and connect at least one account so the agent can answer.

Full guide, including what the installer changes on the machine: [docs/installation.md](docs/installation.md).

## Status

| Area | State |
|---|---|
| Passkey sign-in, device enrollment and removal | Working. Automated tests and a real-browser run with a virtual authenticator. |
| The agent engine's interface behind the passkey door | Working. Verified in a browser: signing in lands in the engine's interface, chat answers, and nothing reaches the engine without a session. |
| Desktop the agent controls | The engine starts the XFCE desktop and its computer control reports ready; a screenshot of it was taken through that control. **The agent driving it in a real conversation, and watching it from the browser, have not been verified yet.** |
| Root approval over the agent's interface | Working. Verified in a browser with real root execution; a script in the page cannot approve. |
| The agent managing itself (identity, configuration, plugins) | Unblocked: the engine's internal clients now authenticate. Verified with a direct call; not yet in a conversation. |
| Updates from the interface | Checking and triggering are tested. **The root-side unit that pulls and reinstalls has not yet completed a run on a real server.** |
| Installer for a VPS | Runs on the first live server. This version adds the desktop, Chrome, the engine's internal password and a configuration migration; **not yet run on a real server**. |
| Notifications when the app is closed | Not built. A root request only reaches you while the interface is open. |
| Cloud storage, connectors | Not built. |

The plan is in [docs/roadmap.md](docs/roadmap.md).

## Repository layout

| Path | What it is |
|---|---|
| [`core/`](core) | `faro-core`: the public door. Node 24, TypeScript run directly with no build step, two runtime dependencies. |
| [`shell/`](shell) | Faro's own pages under `/faro/` (React) and `overlay.js`, the layer added to the agent's interface. |
| [`root/`](root) | `faro-root`, the one privileged daemon, and `faro-sudo`, the command the agent uses to ask for root. No dependencies. |
| [`install/`](install) | The installer and its systemd, Caddy and engine templates. |
| [`docs/`](docs) | Architecture, installation, security model, roadmap. |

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

Faro OS stands on [OpenClaw](https://github.com/openclaw/openclaw) (the agent engine, MIT), [Caddy](https://caddyserver.com) (HTTPS), [SimpleWebAuthn](https://simplewebauthn.dev) (passkeys) and [ws](https://github.com/websockets/ws).

## License

[MIT](LICENSE). Use it, change it, share it.
