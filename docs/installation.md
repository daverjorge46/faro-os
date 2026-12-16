# Installation

> Prefer not to run a server? [YoYoClaw](https://yoyo-claw.com) hosts a private Faro for you (7 days free, then $15/month).

> The installer runs on one real server, where every update from the interface re-runs it. **A clean install of the current version on a fresh machine has not been done yet.** Expect rough edges, and please [open an issue](https://github.com/daverjorge46/faro-os/issues) with the output if something fails.

## Requirements

- A fresh **Ubuntu Server 24.04 or newer**, x86-64 or ARM64. A VPS is the reference target. Other distributions are not supported. On ARM64 Google Chrome is not available, so the shared browser stays off (the agent's desktop still works).
- **4 vCPU and 16 GB RAM** recommended (8 GB minimum). The engine, the desktop and a browser run together.
- A **hostname** you control with a DNS A record pointing at the server. HTTPS is required: browsers only allow passkeys and the microphone on secure origins.
- **SSH access with a key.** The installer turns off SSH password login when it finds an authorized key.
- Ports **80 and 443** reachable from the internet. A computer at home behind a router needs those ports forwarded to it; Faro OS does not set up tunnels.

## Install

```bash
ssh root@your-server
apt-get update && apt-get install -y git
git clone https://github.com/daverjorge46/faro-os.git
cd faro-os
sudo ./install/install.sh --domain faro.example.com
```

Options:

| Option | Meaning |
|---|---|
| `--domain <host>` | Public hostname. Required. |
| `--system-name <name>` | Default system name, editable later. Default `Faro OS`. |
| `--agent-name <name>` | Default agent name, editable later and asked for at first sign-in. Default `Lumen`. |
| `--skip-firewall` | Leave `ufw` alone, for servers whose firewall is managed elsewhere. |
| `--import-engine <dir>` | Move an existing OpenClaw state directory into Faro OS. First install only. See below. |
| `--keep-ssh-passwords` | Leave SSH password login as it is. Remembered for later updates. |

## Installing over an existing OpenClaw

> Used once, on the live server. Take a snapshot of the machine first.

If the server already runs OpenClaw on its own, pass its state directory and the agent keeps its identity, memory, sessions and sign-ins:

```bash
sudo ./install/install.sh --domain faro.example.com --import-engine /home/you/.openclaw
```

What this does, in order:

1. Stops and disables the `openclaw*` services of the directory's owner, and refuses to continue if port 18789 is still in use.
2. Copies the directory, without the old engine's own runtime, to `/var/lib/faro-agent/state`. The original is left untouched.
3. Copies the command-line tools and sign-ins found in the old home (`.claude`, `.codex`, `.local`, `.config`) to `/var/lib/faro-agent`, and makes the old home's path lead there inside the engine's sandbox, so paths recorded by the engine keep working.
4. Replaces the `gateway` section of the configuration with Faro's (loopback only, `faro-core` as the trusted proxy) and rewrites paths that pointed at the old directory. The old gateway's token or password stops being a way in.
5. Installs the OpenClaw version the old engine was running if it is newer than the one Faro OS pins, so the state is never opened by an older engine.
6. Saves the previous Caddy configuration as `/etc/caddy/Caddyfile.before-faro`. **Caddy then serves only this domain**: add other sites back by hand.

Afterwards the agent runs as `faro-agent` and cannot see `/home`, so files it kept outside its state directory have to be moved to `/var/lib/faro-agent`. To go back, follow the note the installer prints at the end.

## First use

1. The installer ends by printing a one-time link and code, valid for 30 minutes. Open the link on your phone or computer.
2. Choose the system name and the agent's name, and create your passkey.
3. A set-up guide opens, all inside Faro: the system's language and look, the agent's name, emoji, picture and personality, its brain (a model account), and the phone. For the brain it asks which you already have: **ChatGPT** (the easiest: sign in), **Claude**, or **none of these**, which leads to a free Google Gemini key in three steps with a Paste button; API keys are under "Other ways". Until one is connected the agent has nothing to think with. A model good at using tools (a ChatGPT or Claude subscription, or a comparable API model) makes the difference between an agent that does things and one that only talks.
4. On an Android phone, the guide's phone step shows **one QR code**: scanned with the phone, it opens a page that installs **Faro Phone** and links it in one go, and the app then walks through its permissions. Guide: [faro-phone.md](faro-phone.md). On other phones, add Faro to the home screen from the browser's menu.
5. The menu holds devices, people, the key vault, voice, appearance and updates. The engine's own interface is under **Advanced**.
6. To let the agent use the shared browser with its browser tool, ask it once: *"connect your browser tool to Faro's shared browser"*. Its notes tell it how.

Faro is used on one device: to change it, **Menu → Devices → Change device** on the signed-in device and scan the QR code with the new one (the old one is signed out when the new one is linked), or run `sudo faro enroll` on the server.

## What the installer changes

- Installs `caddy`, `ufw`, `fail2ban` and `unattended-upgrades` from apt (Caddy from its official repository), the desktop the agent works on (TigerVNC, XFCE, a terminal, a text editor), on x86-64 Google Chrome, and what the agent's skills use: `rclone`, `jq`, `poppler-utils`, `tesseract-ocr` (English and Spanish), `weasyprint`, `python3-docx`, `python3-openpyxl`. Each of those is optional: a failure costs one skill, not the install. For Faro Phone: a Java runtime (`openjdk-17-jdk-headless`) to build the app, and `python3-venv` for speech to text (faster-whisper, its model downloaded on first use).
- Installs Node.js under `/opt/faro/node` from nodejs.org, verified against the published SHA-256 checksum.
- Installs the agent engine under `/opt/faro/engine`, pinned to a version, plus its official Groq and Meta provider plugins.
- Creates system accounts with no password, shell or sudo: `faro`, `faro-agent`, `faro-build` (builds Faro Phone) and `faro-stt` (speech to text).
- Installs `faro-core`, the shell and `faro-root` under `/opt/faro`, and the commands `faro` and `faro-sudo` in `/usr/local/bin`.
- Writes `/etc/faro/faro.env`, `/etc/faro/engine.env` (a random local password for the engine's internal clients), the engine configuration (or adds what this version needs to an existing one) and `/etc/caddy/Caddyfile` (**replacing** any existing Caddyfile).
- Creates `/var/lib/faro-inbox` (chat attachments, secrets the agent reads, Library deletion requests) and `/var/lib/faro-skills` (skills Faro gives the agent), and seeds the agent's `faro/` folder for goals, ideas, notes, expenses and 100-day challenges.
- Installs and starts the services `faro-core`, `faro-engine`, `faro-root`, `faro-browser` (the shared browser) and `faro-stt` (speech to text for calls), and the path units `faro-update`, `faro-trash` and `faro-phone-build` (Faro Phone is built only after the owner accepts Google's Android SDK licence in **Menu → Phones**).
- Keeps a checkout of the repository in `/opt/faro/src` and records the installed commit in `/opt/faro/VERSION`.
- Configures `ufw` to allow only SSH, 80 and 443, enables `fail2ban` and unattended security upgrades, and disables SSH password login if an authorized key exists.
- Appends a short section to the agent's `AGENTS.md` explaining the machine, `faro-sudo`, the desktop and the shared browser.

Running the installer again upgrades the code and keeps your settings, enrolled devices and the agent's state.

## Sign in with Google (optional)

1. In Google Cloud Console create an OAuth client of type **Web application** with the redirect URI `https://<your domain>/faro/api/google/callback`.
2. On the server run `sudo faro google` and give it the administrator's Google address, the client ID and the client secret.
3. Sign in at your domain with **Sign in with Google**, and add other people in **Faro → People**.

`sudo faro google off` turns it off and signs everyone out. What members can and cannot do is in [security.md](security.md).

## Administration

```bash
sudo faro status            # names, origin, number of devices
sudo faro enroll            # one-time code for a new device or for recovery
sudo faro devices           # list enrolled devices
sudo faro revoke <id>       # remove a device and sign it out everywhere
```

If you lose every device, SSH into the server and run `sudo faro enroll`.

## Updating

When a newer version exists (a release CI signed after every check passed), **Menu → Updates** offers **Update now**. Pressing it asks a root-owned systemd unit to check the release's signature, fetch exactly that commit into `/opt/faro/src` and re-run the installer; your settings, devices and the agent's state are kept. It takes about a minute. The agent engine and the shared browser keep running when nothing of theirs changed, so conversations and open pages are not interrupted; the package lists are refreshed at most once a week.

Nothing updates on its own: it always takes your press, from a signed-in device.

Servers installed before this feature existed need one manual update, after which the button works:

```bash
cd faro-os && git pull
sudo ./install/install.sh --domain faro.example.com
```

To follow an update, or see why one failed: `journalctl -u faro-update -n 100 --no-pager`.

## Troubleshooting

```bash
systemctl status faro-core faro-engine faro-root faro-browser caddy --no-pager
journalctl -u faro-core -u faro-engine -u faro-root -u faro-browser -n 100 --no-pager
```

- **The page does not load over HTTPS.** Check that the DNS record points at the server and that ports 80 and 443 are open; Caddy issues the certificate once the name resolves (`journalctl -u caddy`).
- **"Reconnecting" in the interface.** `faro-engine` is not running or still starting; it takes around 20 seconds after boot.
- **`npm warn install-scripts … esbuild` during install.** Harmless: the interface still builds.
- **The agent answers with an authentication error.** No model account is connected: open the agent's sheet → **AI accounts** (or run the set-up guide again from Menu → Settings).
- **Browser says the shared browser is not running.** `systemctl status faro-browser`; on ARM64 there is no Chrome to run.
- **Deleting a file in the Library times out.** `systemctl status faro-trash.path faro-trash`.

## Uninstall

```bash
sudo systemctl disable --now faro-core faro-engine faro-root faro-browser faro-update.path faro-trash.path
sudo rm -rf /opt/faro /etc/faro /var/lib/faro /var/lib/faro-agent /var/lib/faro-inbox /var/lib/faro-skills
sudo rm -f /etc/systemd/system/faro-*.service /etc/systemd/system/faro-*.path /usr/local/bin/faro /usr/local/bin/faro-sudo /usr/local/bin/faro-browser /usr/local/bin/faro-trash /etc/ssh/sshd_config.d/60-faro.conf
sudo userdel faro; sudo userdel faro-agent
sudo systemctl daemon-reload
```

This deletes the agent's state and your enrolled devices. Caddy, ufw and fail2ban are left installed.
