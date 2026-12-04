# Architecture

Faro OS is a small layer around an existing agent engine, [OpenClaw](https://github.com/openclaw/openclaw). The engine provides the agent and its interface; Faro provides the machine around it, the door in front of it and the parts that belong to the owner rather than to the agent. Each part has one job and the narrowest privileges that job allows.

```
phone / tablet / desktop browser, or the Faro Phone app (Android)
        │  HTTPS on your domain
        ▼
     Caddy ──► faro-core (loopback :8787, user "faro")
                  │  /faro/…  Faro's app and API
                  │  /faro/api/browser/cdp/…  one page of the shared browser, owner only
                  │  /faro-phone-app/<key>  Faro Phone's connection (commands, calls, notifications)
                  │  /…       relayed to the engine (HTTP and WebSocket), the owner's devices only
                  │        ▲
                  │        │ /run/faro/core.sock  (root decisions)
                  │   faro-root (user root)
                  │        ▲
                  │        │ /run/faro-root/exec.sock  (faro-sudo)
                  ▼        │
           agent engine (loopback :18789, user "faro-agent")
              ├─ managed desktop: TigerVNC + XFCE on loopback, driven by the agent's computer tool
              └─ schedules (cron), skills, conversations, the agent's workspace

           shared browser (faro-browser, user "faro-agent"): Chrome without a window,
              DevTools on 127.0.0.1:9333, used by the owner (through faro-core) and the agent

           faro-stt (user "faro-stt"): speech to text on the server (faster-whisper), for calls
           faro-phone-build (user "faro-build"): builds and signs Faro Phone on request
```

## Parts

### Caddy

Terminates TLS for your domain, obtains and renews the certificate, and forwards everything to `faro-core`. It replaces client-supplied `X-Forwarded-*` headers with the real peer address.

### faro-core (`core/`)

The only component the internet can reach. A Node 24 process that runs TypeScript directly, with two runtime dependencies (`@simplewebauthn/server`, `ws`) and SQLite from the Node standard library.

- **Sign-in.** WebAuthn passkeys with user verification required. There are no passwords.
- **Enrollment.** A device is added with a single-use code (80 bits, typed or scanned). `faro enroll` on the server creates one for the first device or for recovery; a signed-in device can create one for another device.
- **Sessions.** Random tokens stored hashed, delivered as `HttpOnly`, `SameSite=Strict`, `Secure` cookies. 30-day lifetime, 14-day idle limit. Removing a device ends its sessions.
- **Relay to the engine.** Every path outside `/faro/` is relayed to the engine, HTTP and WebSocket alike, only for a valid owner session (members use Faro's single box) and, for WebSockets, the system's own `Origin`. faro-core removes any identity headers the browser sent, states the owner's identity itself, and does not pass its own session cookie on. Pages get one script tag added: the Faro overlay. A live WebSocket is closed when its session ends. Without a session, pages redirect to `/faro/`.
- **Root decisions.** Holds the policy, the pending requests, the always-allow rules and the audit log for root access.
- **Updates.** Compares the installed commit with GitHub and, on the owner's request, raises a flag that a root-owned unit acts on.
- **Attachments.** Files attached in the chat (up to 200 MB) are written as they arrive to `/var/lib/faro-inbox/<day>/`, a folder the agent's group can read; the message then tells the agent their paths. Days older than 30 are cleared as new files arrive.
- **Secrets the agent reads.** Passwords a command-line tool needs (a mail app password, say) are typed by the owner in Faro and written to `/var/lib/faro-inbox/secrets/<NAME>` (0640, the agent's group). They are never written in a conversation.
- **The shared browser.** Lists, opens and closes the shared Chrome's tabs, and relays one page's DevTools connection to the signed-in owner (see below).
- **Library deletions.** Leaves a request in `/var/lib/faro-inbox/trash-requests/`; `faro-trash`, a one-shot unit running as `faro-agent`, moves the file to the workspace's `.trash/` and answers. faro-core never reaches the agent's workspace itself.
- **The brain.** Synchronises the owner's private repository and exports it to the agent as two skills (`faro-brain`, and the agent's own skills from it), plus Faro's own skills: `faro-chat` (showing files, secrets, goals, ideas, notes, mail) and `faro-cloud` (cloud storage with rclone).

### Faro's app and overlay (`shell/`)

- `/faro/`: Faro's app. React, built as static files served by faro-core, installable as an app.
  - **The chat**, a client of the engine's own WebSocket (through the same bridge as the engine's interface): conversations, streaming answers and the work behind them, model and thinking level, context, attachments, files and media shown in place (images, audio, video, PDF through PDF.js, text, 3D models through model-viewer, loaded only when opened), slash skills, questions aside to Grok or Gemini, the engine's requests (secrets, approvals) as cards.
  - **Voice.** In the browser, dictation and spoken conversation use the browser's speech recognition; the agent's answers are spoken through the engine's `tts.speak` (the Microsoft neural voice chosen in Faro) or, failing that, the device's own voice. In Faro Phone the call is native (see below).
  - **Modes.** Ways the agent talks, for fun (`core/src/modes.ts`, shared with the server). Each mode is a conversation of its own (`faro-mode-<id>`), opened with hidden instructions and the mode's memory (`faro/modes/<id>.md` in the workspace), and named after the mode.
  - **Car mode.** A large, dark view of the chat's call for a dashboard tablet or a phone in a holder.
  - **The panes**, at the bottom: Browser, Plans (goals, ideas, notes, expenses and 100-day challenges as JSON files in the agent's workspace, and the engine's schedules), Library (the workspace through the engine's file methods), and the agent's sheet (activity from the engine's audit log, mail from `faro/mail.json`, approvals, identity files).
  - **System pages**: devices, people, the key vault, voice, appearance, administrator access, updates.
- `overlay.js`: added to the engine's pages. A closed shadow root with a small button to Faro's pages and the dialog for root requests, so a request appears wherever the owner is. Its buttons ignore clicks that are not from a real user (`event.isTrusted`), so a script running in the page cannot approve.

### The agent engine

OpenClaw, pinned to a version by the installer, running as the unprivileged account `faro-agent` and bound to loopback.

- **Interface.** The engine's own web interface (Control UI): chat with attachments, rich messages, terminal and browser panels, changes, sessions, settings, the desktop viewer.
- **Authentication.** Trusted-proxy mode: it accepts a browser connection only when it comes from the local proxy and states the owner's identity in headers. Its own internal clients (its CLI, the agent managing itself) use a local password from `/etc/faro/engine.env` instead, since they do not pass through faro-core.
- **Desktop.** `desktop.host.managed`: the engine starts a TigerVNC/XFCE session on loopback when it is first needed and shows it in its interface. The `cua-computer` plugin gives the agent a `computer` tool on that display: screenshots, clicks, typing, launching programs, a browser.

Faro does not patch or fork the engine. It configures it and talks to it over its public protocol.

### The shared browser (`faro-browser`)

A Chrome started by systemd as `faro-agent`, with no window (`--headless=new`), a profile of its own in `/var/lib/faro-agent/faro-browser` (so sign-ins persist), and its DevTools endpoint on `127.0.0.1:9333` only. It presents itself as an ordinary desktop Chrome, since sites refuse browsers that say they are headless.

- **The owner** sees it in Faro's Browser pane. faro-core lists its tabs over HTTP and relays one page's DevTools WebSocket (`/faro/api/browser/cdp/<page>`) after checking the owner's session and the origin; it connects without an `Origin` header, which is how Chrome accepts DevTools clients on the same machine. The pane asks Chrome for a screencast of the page, shaped to the screen (on a phone: the phone's size, touch and its own user agent, so sites send their mobile version), and sends touch, mouse, wheel and text back. The shape belongs to that connection and ends with it.
- **The agent** reaches the same browser with its browser tool, through a profile pointed at `http://127.0.0.1:9333`. While the agent works, Faro's chat watches the tab list and, when a page opens or changes, brings the owner to it.
- **The desktop** is separate: the engine's managed XFCE session, watched through noVNC, still holds the agent's other programs.

### Cloud storage

[rclone](https://rclone.org), installed from Ubuntu. Each account is a remote in the agent's own `~/.config/rclone/rclone.conf`. The agent starts the sign-in, opens rclone's local sign-in page in the shared browser, and the owner signs in there. The `faro-cloud` skill tells the agent to ask before deleting, overwriting or syncing.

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

### Faro Phone (`phone/`, `core/src/phone.ts`, `core/src/phone-voice.ts`)

The Android app (Kotlin) is a web view of Faro, a native call, an accessibility service and a voice interaction service. It is built and signed on the server by `faro-phone-build` (Gradle in a boxed systemd unit, as `faro-build`) when the owner asks, and downloaded from Faro.

- **The phone channel.** The app keeps one WebSocket to `/faro-phone-app/<key>`. faro-core holds the phones (`PhoneChannel`): it relays the agent's commands (from the `faro-phone` helper, over `/var/lib/faro-inbox/phone.sock`) and their results, saves screenshots, and sends the phone notifications when the agent finishes or needs an approval.
- **Calls.** The phone records each phrase (voice activity detection on the phone, echo cancellation, Bluetooth routing) and sends it as WAV; faro-core has `faro-stt` turn it into text and gives it to the agent through `PhoneVoice`, a client of the engine's WebSocket, in the conversation the call talks to (the main one, or a mode). `PhoneVoice` follows the answer as it is written and sends each finished sentence back as audio from `tts.speak`, so the phone starts speaking early; it also turns the agent's `say`, `confirm` and teaching captions into the same voice. Each turn's timings are kept in **Menu → Phones** diagnostics.
- **The agent's commands.** `info`, `apps`, `open`, `tree`, `screenshot`, `tap`, `longpress`, `swipe`, `scroll`, `type`, `key`, `wait`, `notifications`, `confirm`, `point`, `say`, `done`. The `faro-phone` skill documents them for the agent.

### Updates

`faro-core` compares the commit recorded in `/opt/faro/VERSION` with the newest commit on GitHub (cached for 30 minutes). When the owner presses **Update now**, it writes `/run/faro/update-requested`. A root-owned systemd path unit watches that file and starts `faro-update.service`, which pulls `/opt/faro/src` and re-runs the installer. `faro-core` gains no privileges for this: it can only raise the flag.

## Data

| Path | Owner | Contents |
|---|---|---|
| `/var/lib/faro/faro.sqlite` | `faro` | Passkey public keys, hashed sessions, enrollment codes, names, people, the key vault, root rules and audit log |
| `/var/lib/faro/brain` | `faro` | Checkout of the owner's brain repository and its deploy key |
| `/var/lib/faro-inbox/` | `faro`, group `faro-agent` | Chat attachments by day, secrets the agent reads, Library deletion requests, the phone socket and phone screenshots |
| `/var/lib/faro-skills/` | `faro`, group `faro-agent` | Skills Faro gives the agent (the brain, Faro's own), read-only to it |
| `/var/lib/faro-agent/` | `faro-agent` | The engine's state: configuration, model credentials, conversations, schedules, the agent's workspace (with `faro/` for goals, ideas, notes, mail, expenses, 100-day challenges and the modes' memories, and `.trash/`), the desktop session, the shared browser's profile, rclone's configuration |
| `/etc/faro/faro.env` | root | Non-secret settings: origin, ports, default names |
| `/etc/faro/engine.env` | root, 0600 | The engine's local password for its internal clients |
| `/opt/faro/` | root | Node, the engine, `faro-core`, Faro's pages, `faro-root`, the source checkout used for updates |

Passkey private keys never leave your devices. Model credentials and cloud sign-ins are held by the engine and the agent's account, not by `faro-core`.

## Services

| Unit | Runs as | Job |
|---|---|---|
| `faro-core` | `faro` | The door, Faro's app and API |
| `faro-engine` | `faro-agent` | The agent engine |
| `faro-browser` | `faro-agent` | The shared browser |
| `faro-root` | root | Runs approved root commands |
| `faro-update.path` → `faro-update` | root | Pulls and reinstalls when the owner asks |
| `faro-trash.path` → `faro-trash` | `faro-agent` | Moves files deleted in the Library to the trash |
| `faro-stt` | `faro-stt` | Speech to text for Faro Phone's calls (local, on a Unix socket) |
| `faro-phone-build.path` → `faro-phone-build` | `faro-build` | Builds and signs Faro Phone when the owner asks or its source changed |
| `caddy` | `caddy` | HTTPS |
