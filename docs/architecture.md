# Architecture

Faro OS is four small parts around an existing agent engine. Each part has one job and the narrowest privileges that job allows.

```
phone / tablet / desktop browser
        │  HTTPS on your domain
        ▼
     Caddy ──► faro-core (loopback :8787, user "faro")
                  │        ▲
                  │        │ /run/faro/core.sock  (decision requests)
                  │   faro-root (user root)
                  │        ▲
                  │        │ /run/faro-root/exec.sock  (faro-sudo)
                  ▼        │
           agent engine (loopback :18789, user "faro-agent")
```

## Parts

### Caddy

Terminates TLS for your domain, obtains and renews the certificate, and forwards everything to `faro-core`. It replaces client-supplied `X-Forwarded-*` headers with the real peer address.

### faro-core (`core/`)

The only component the internet can reach. A Node 24 process that runs TypeScript directly, with two runtime dependencies (`@simplewebauthn/server`, `ws`) and SQLite from the Node standard library.

- **Sign-in.** WebAuthn passkeys with user verification required. There are no passwords.
- **Enrollment.** A device is added with a single-use code (80 bits, typed or scanned). `faro enroll` on the server creates one for the first device or for recovery; a signed-in device can create one for another device.
- **Sessions.** Random tokens stored hashed, delivered as `HttpOnly`, `SameSite=Strict`, `Secure` cookies. 30-day lifetime, 14-day idle limit. Removing a device ends its sessions.
- **Bridge.** `/gateway` is a WebSocket that is relayed to the engine only after the session cookie and the `Origin` header check out. A live bridge is closed when its session ends.
- **Root decisions.** Holds the policy, the pending requests, the always-allow rules and the audit log for root access, and exposes them to signed-in devices.
- **Static files.** Serves the built shell with a strict Content-Security-Policy.

### The shell (`shell/`)

A React PWA. It talks to `faro-core` over a small JSON API for sign-in, devices, settings and root approvals, and speaks the engine's own protocol through the bridge for everything the agent does: conversation, history, connecting model accounts, model priority.

The browser never holds an engine credential.

**Voice.** Voice is the same chat with a flag, not a separate system. The browser listens with the Web Speech API. A spoken message is sent as an ordinary message with a short note appended that asks the agent for one to three spoken sentences without lists, markdown or URLs; the note is hidden in the conversation. When the run ends, the shell takes the last answer, strips tables, code and notation, cuts it at about 700 characters, and reads it in the voice chosen for that language: a voice of the device (`speechSynthesis`) or a Microsoft neural voice synthesized by the engine (`talk.speak`), falling back to the device's. Listening resumes only after speaking has finished, so the agent never hears itself. Dictation is the same listener writing into the message box without sending.

### The agent engine

[OpenClaw](https://github.com/openclaw/openclaw), pinned to a version by the installer. It runs as the unprivileged account `faro-agent`, binds to loopback, and is configured in *trusted-proxy* mode: it accepts a connection only when it comes from the local proxy and states the owner's identity in headers. A direct connection without those headers is refused.

Faro OS does not patch or fork the engine. It configures it and talks to it over its public protocol.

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

Both programs are plain JavaScript with no dependencies, so the privileged surface is short enough to read in one sitting.

### Updates

`faro-core` compares the commit recorded in `/opt/faro/VERSION` with the newest commit on GitHub (cached for 30 minutes). When the owner presses **Update now**, it writes `/run/faro/update-requested`. A root-owned systemd path unit watches that file and starts `faro-update.service`, which pulls `/opt/faro/src` and re-runs the installer. `faro-core` gains no privileges for this: it can only raise the flag.

## Data

| Path | Owner | Contents |
|---|---|---|
| `/var/lib/faro/faro.sqlite` | `faro` | Passkey public keys, hashed sessions, enrollment codes, names, root rules and audit log |
| `/var/lib/faro-agent/` | `faro-agent` | The engine's state: configuration, model credentials, conversations, the agent's workspace |
| `/etc/faro/faro.env` | root | Non-secret settings: origin, ports, default names |
| `/opt/faro/` | root | Node, the engine, `faro-core`, the shell, `faro-root` |

Passkey private keys never leave your devices. Model credentials are held by the engine, not by `faro-core`.

## Names

The system name and the agent's name are settings chosen at first enrollment and editable later. The defaults are "Faro OS" and "Norton".

## Protocol notes

- `faro-core` → engine: WebSocket to `ws://127.0.0.1:18789` with `x-forwarded-user`, `x-forwarded-proto`, `x-forwarded-host` and `x-forwarded-for`. Frames are relayed unchanged in both directions.
- `faro-sudo` → `faro-root`: one JSON line `{argv, cwd}`; replies are JSON lines `{t:"out"|"err", d:<base64>}`, then `{t:"exit", code}` or `{t:"denied", reason}`.
- `faro-root` → `faro-core`: HTTP over the Unix socket, `POST /request` (blocks until decided) and `POST /result`.
