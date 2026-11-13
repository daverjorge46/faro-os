# Faro OS

**Your own AI agent, running on a server you control, reachable from any browser.**

[![CI](https://github.com/daverjorge46/faro-os/actions/workflows/ci.yml/badge.svg)](https://github.com/daverjorge46/faro-os/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Status: early](https://img.shields.io/badge/status-early%20development-orange.svg)

[Español](README.es.md)

Faro OS turns a stock Ubuntu server into a personal, agent-first system. You open it from a phone, tablet or desktop browser and talk to an agent that does what you would otherwise do at a computer: run commands, write and run code, browse, install software, manage services and files.

It is not a new Linux distribution. It is a small layer on top of Ubuntu and the [OpenClaw](https://github.com/openclaw/openclaw) agent engine that answers the question a personal agent raises once it has a whole machine: who authorizes it, with which accounts, and through which door.

> [!WARNING]
> **Early development.** Faro OS is a few days old. Chat, sign-in, device management, account connection and root approval work and are tested as described under [Status](#status). The installer has not yet been run end to end on a real server, voice is not built, and nothing here has had an independent security audit. Do not put it in front of data you cannot afford to lose.

<p align="center">
  <img src="docs/screenshots/home.png" alt="Faro OS home screen" width="49%">
  <img src="docs/screenshots/root-approval.png" alt="Approving a root command" width="49%">
</p>

## What it does

- **One door, opened by a passkey.** HTTPS on your own domain, no passwords, no third-party login service. Devices are enrolled with a single-use code or a QR code.
- **An agent with the whole machine.** It runs as its own unprivileged account and does everything that does not need root by itself.
- **Root, with your say.** When the agent needs root it asks. You see the exact command on your device and allow it once, always allow that exact command, or deny it. You can also open a trust window, and every request is logged.
- **Your accounts, your order.** Connect a ChatGPT account, a Claude subscription, free tiers (Google AI Studio, Groq, OpenRouter) or pay-as-you-go API keys, and set the order in which models take over from each other.
- **Talk to it.** Dictate a message, or hold a hands-free conversation in Spanish or English: it listens, answers briefly and aloud, and listens again. Free: the browser's own speech recognition, and a voice you choose per language (the device's, or Microsoft neural voices, male or female, several accents).
- **Installable web app.** Works on phones and desktops, in Spanish and English.

## How it works

```
phone / tablet / desktop browser
        │  HTTPS on your domain (certificate obtained automatically)
        ▼
     Caddy ──► faro-core (loopback)        passkey sign-in, device enrollment,
                  │        ▲                sessions, the web shell
                  │        │ "may this run as root?"
                  │   faro-root (root)      runs a command only after you approve it
                  │        ▲
                  │        │ faro-sudo <command>
                  ▼        │
           agent engine (loopback, unprivileged account)
```

- The agent engine never faces the internet. `faro-core` is the only way in, and it vouches for you to the engine in headers a browser cannot set.
- `faro-root` is the only process that runs as root. It cannot decide anything: it asks `faro-core`, over a socket the agent's account cannot open, whether you allowed the command.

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
| Conversation with the agent (streaming, history, tool activity) | Working. A run is also waited on directly, so a lost event cannot leave the interface "thinking". Verified in a browser against OpenClaw 2026.11.3 with a stand-in model. |
| Root approval, always-allow rules, trust windows, audit log | Working. Verified in a browser with real root execution. |
| Models and accounts (connect, disconnect, priority) | Working: connect, disconnect, drag to reorder, per-model guidance. Tested against the engine with stand-in credentials; real sign-ins are being tried on the first live install. |
| Updates from the interface (notice, button) | Checking and triggering are tested, including in a browser against a stand-in for GitHub. **The root-side unit that pulls and reinstalls has not yet been run on a real server.** |
| Installer for a VPS | Written, pieces exercised separately. **Not yet run end to end on a real server.** |
| Notifications when the app is closed | Not built. A root request only reaches you while the interface is open. |
| Approval for the agent's ordinary (non-root) commands | Not built. They run without asking. |
| Voice (Spanish and English): dictation and hands-free conversation | Rebuilt on the browser's own speech services. Working in a browser test with stand-in speech services: dictation fills the box, conversation listens, asks the agent for a short spoken answer, reads it aloud and listens again, never listening while speaking. **Not yet confirmed with a real microphone.** Best in Chrome and Edge; partial in Safari. |
| Cost-aware model routing | Not built. Models follow a fixed priority chain with failover. |
| Files and workspaces, connectors, cloud storage | Not built. |

The plan is in [docs/roadmap.md](docs/roadmap.md).

## Repository layout

| Path | What it is |
|---|---|
| [`core/`](core) | `faro-core`: the public door. Node 24, TypeScript run directly with no build step, two runtime dependencies. |
| [`shell/`](shell) | The web interface, a React PWA. |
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
