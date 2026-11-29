# Installation

> The installer has not yet been run end to end on a real server. Its parts were exercised separately. Expect rough edges, and please [open an issue](https://github.com/daverjorge46/faro-os/issues) with the output if something fails.

## Requirements

- A fresh **Ubuntu Server 24.04 or newer**, x86-64 or ARM64. A VPS is the reference target.
- **4 vCPU and 16 GB RAM** recommended (8 GB minimum). The engine, the desktop and a browser run together.
- A **hostname** you control with a DNS A record pointing at the server. HTTPS is required: browsers only allow passkeys and the microphone on secure origins.
- **SSH access with a key.** The installer turns off SSH password login when it finds an authorized key.
- Ports **80 and 443** reachable from the internet.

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
| `--agent-name <name>` | Default agent name, editable later. Default `Norton`. |
| `--skip-firewall` | Leave `ufw` alone, for servers whose firewall is managed elsewhere. |
| `--import-engine <dir>` | Move an existing OpenClaw state directory into Faro OS. First install only. See below. |
| `--keep-ssh-passwords` | Leave SSH password login as it is. Remembered for later updates. |

## Installing over an existing OpenClaw

> Not yet run on a real server. Take a snapshot of the machine first.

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
3. You land in the agent's interface. Connect at least one model account in its settings; until you do, the agent has nothing to think with. A model good at using tools (a ChatGPT or Claude subscription, or a comparable API model) makes the difference between an agent that does things and one that only talks.
4. Faro's own pages (devices, administrator access, updates) are behind the small round button at the bottom right, or at `/faro/`.

To add another device: **Faro button → Devices → Add a device** on a signed-in device and scan the QR code, or run `sudo faro enroll` on the server.

## What the installer changes

- Installs `caddy`, `ufw`, `fail2ban` and `unattended-upgrades` from apt (Caddy from its official repository), the desktop the agent works on (TigerVNC, XFCE, a terminal, a text editor) and, on x86-64, Google Chrome.
- Installs Node.js under `/opt/faro/node` from nodejs.org, verified against the published SHA-256 checksum.
- Installs the agent engine under `/opt/faro/engine`, pinned to a version, plus its official Groq and Meta provider plugins.
- Creates two system accounts with no password, shell or sudo: `faro` and `faro-agent`.
- Installs `faro-core`, the shell and `faro-root` under `/opt/faro`, and the commands `faro` and `faro-sudo` in `/usr/local/bin`.
- Writes `/etc/faro/faro.env`, `/etc/faro/engine.env` (a random local password for the engine's internal clients), the engine configuration (or adds what this version needs to an existing one) and `/etc/caddy/Caddyfile` (**replacing** any existing Caddyfile).
- Installs and starts the services `faro-core`, `faro-engine` and `faro-root`, and the `faro-update` path unit.
- Keeps a checkout of the repository in `/opt/faro/src` and records the installed commit in `/opt/faro/VERSION`.
- Configures `ufw` to allow only SSH, 80 and 443, enables `fail2ban` and unattended security upgrades, and disables SSH password login if an authorized key exists.
- Appends a short section to the agent's `AGENTS.md` explaining the machine and how to use `faro-sudo`.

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

When a newer version exists, the interface shows a notice and **Menu → Updates** offers **Update now**. Pressing it asks a root-owned systemd unit to pull the repository into `/opt/faro/src` and re-run the installer; your settings, devices and the agent's state are kept. The system restarts for a minute or two and the page reloads by itself.

Nothing updates on its own: it always takes your press, from a signed-in device.

Servers installed before this feature existed need one manual update, after which the button works:

```bash
cd faro-os && git pull
sudo ./install/install.sh --domain faro.example.com
```

To follow an update, or see why one failed: `journalctl -u faro-update -n 100 --no-pager`.

## Troubleshooting

```bash
systemctl status faro-core faro-engine faro-root caddy --no-pager
journalctl -u faro-core -u faro-engine -u faro-root -n 100 --no-pager
```

- **The page does not load over HTTPS.** Check that the DNS record points at the server and that ports 80 and 443 are open; Caddy issues the certificate once the name resolves (`journalctl -u caddy`).
- **"Reconnecting" in the interface.** `faro-engine` is not running or still starting; it takes around 20 seconds after boot.
- **`npm warn install-scripts … esbuild` during install.** Harmless: the interface still builds.
- **The agent answers with an authentication error.** No model account is connected: Menu → Models and accounts.

## Uninstall

```bash
sudo systemctl disable --now faro-core faro-engine faro-root faro-update.path
sudo rm -rf /opt/faro /etc/faro /var/lib/faro /var/lib/faro-agent
sudo rm -f /etc/systemd/system/faro-*.service /usr/local/bin/faro /usr/local/bin/faro-sudo /etc/ssh/sshd_config.d/60-faro.conf
sudo userdel faro; sudo userdel faro-agent
sudo systemctl daemon-reload
```

This deletes the agent's state and your enrolled devices. Caddy, ufw and fail2ban are left installed.
