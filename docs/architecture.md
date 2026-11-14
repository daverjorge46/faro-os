# Architecture

Faro OS is a small layer around an existing agent engine, [OpenClaw](https://github.com/openclaw/openclaw). The engine provides the agent and its interface; Faro provides the machine around it, the door in front of it and the parts that belong to the owner rather than to the agent. Each part has one job and the narrowest privileges that job allows.

```
phone / tablet / desktop browser
        │  HTTPS on your domain
        ▼
     Caddy ──► faro-core (loopback :8787, user "faro")
                  │  /faro/…  Faro's pages and API
                  │  /…       relayed to the engine (HTTP and WebSocket), signed-in devices only
                  │        ▲
                  │        │ /run/faro/core.sock  (root decisions)
                  │   faro-root (user root)
                  │        ▲
                  │        │ /run/faro-root/exec.sock  (faro-sudo)
                  ▼        │
           agent engine (loopback :18789, user "faro-agent")
              └─ managed desktop: TigerVNC + XFCE on loopback, driven by the agent's computer tool
```

## Parts

### Caddy

Terminates TLS for your domain, obtains and renews the certificate, and forwards everything to `faro-core`. It replaces client-supplied `X-Forwarded-*` headers with the real peer address.

### faro-core (`core/`)

The only component the internet can reach. A Node 24 process that runs TypeScript directly, with two runtime dependencies (`@simplewebauthn/server`, `ws`) and SQLite from the Node standard library.

- **Sign-in.** WebAuthn passkeys with user verification required. There are no passwords.
- **Enrollment.** A device is added with a single-use code (80 bits, typed or scanned). `faro enroll` on the server creates one for the first device or for recovery; a signed-in device can create one for another device.
- **Sessions.** Random tokens stored hashed, delivered as `HttpOnly`, `SameSite=Strict`, `Secure` cookies. 30-day lifetime, 14-day idle limit. Removing a device ends its sessions.
- **Relay to the engine.** Every path outside `/faro/` is relayed to the engine, HTTP and WebSocket alike, only for a valid session and, for WebSockets, the system's own `Origin`. faro-core removes any identity headers the browser sent, states the owner's identity itself, and does not pass its own session cookie on. Pages get one script tag added: the Faro overlay. A live WebSocket is closed when its session ends. Without a session, pages redirect to `/faro/`.
- **Root decisions.** Holds the policy, the pending requests, the always-allow rules and the audit log for root access.
- **Updates.** Compares the installed commit with GitHub and, on the owner's request, raises a flag that a root-owned unit acts on.

### Faro's pages and overlay (`shell/`)

- `/faro/`: sign-in and enrollment, and the system pages: devices, administrator access, settings, updates. React, built as static files served by faro-core.
- `overlay.js`: added to the engine's pages. A closed shadow root with a small button to Faro's pages and the dialog for root requests, so a request appears wherever the owner is. Its buttons ignore clicks that are not from a real user (`event.isTrusted`), so a script running in the page cannot approve.

### The agent engine

OpenClaw, pinned to a version by the installer, running as the unprivileged account `faro-agent` and bound to loopback.

- **Interface.** The engine's own web interface (Control UI): chat with attachments, rich messages, terminal and browser panels, changes, sessions, settings, the desktop viewer.
- **Authentication.** Trusted-proxy mode: it accepts a browser connection only when it comes from the local proxy and states the owner's identity in headers. Its own internal clients (its CLI, the agent managing itself) use a local password from `/etc/faro/engine.env` instead, since they do not pass through faro-core.
- **Desktop.** `desktop.host.managed`: the engine starts a TigerVNC/XFCE session on loopback when it is first needed and shows it in its interface. The `cua-computer` plugin gives the agent a `computer` tool on that display: screenshots, clicks, typing, launching programs, a browser.

Faro does not patch or fork the engine. It configures it and talks to it over its public protocol.

### faro-root and faro-sudo (`root/`)

The agent runs as an unprivileged account. When it needs root it runs:

```
faro-sudo apt-get install -y ffmpeg
```

`faro-sudo` sends the command (an argument vector, never a shell string) to `faro-root` over a Unix socket that only the agent's group may open. `faro-root` is the one process that runs as root. It does not decide anything: it asks `faro-core` over a second Unix socket, which only `faro-core`'s account and root can open, and executes the command without a shell only if the answer is yes. Output and the exit status are passed back.

`faro-core` answers yes in three cases, checked in this order:

1. a trust window is active (one hour, or until the owner turns it off);
2. the owner has always-allowed that exact command;
3. the owner approves the request from a signed-in device within 5 minutes.

Both programs are plain JavaScript with no dependencies.

### Updates

`faro-core` compares the commit recorded in `/opt/faro/VERSION` with the newest commit on GitHub (cached for 30 minutes). When the owner presses **Update now**, it writes `/run/faro/update-requested`. A root-owned systemd path unit watches that file and starts `faro-update.service`, which pulls `/opt/faro/src` and re-runs the installer. `faro-core` gains no privileges for this: it can only raise the flag.

## Data

| Path | Owner | Contents |
|---|---|---|
| `/var/lib/faro/faro.sqlite` | `faro` | Passkey public keys, hashed sessions, enrollment codes, names, root rules and audit log |
| `/var/lib/faro-agent/` | `faro-agent` | The engine's state: configuration, model credentials, conversations, the agent's workspace, the desktop session |
| `/etc/faro/faro.env` | root | Non-secret settings: origin, ports, default names |
| `/etc/faro/engine.env` | root, 0600 | The engine's local password for its internal clients |
| `/opt/faro/` | root | Node, the engine, `faro-core`, Faro's pages, `faro-root`, the source checkout used for updates |

Passkey private keys never leave your devices. Model credentials are held by the engine, not by `faro-core`.
