# Security model

Faro OS gives an AI agent a path to root on a machine that is reachable from the internet. This page says what protects that, and what does not.

No part of Faro OS has had an independent security audit. The code is written by an AI model under human direction (see the README). Treat the claims below as the design intent plus the tests listed, not as guarantees.

## What an attacker on the internet sees

Only Caddy on ports 80 and 443, and SSH. `faro-core`, the agent engine and `faro-root` listen on loopback or Unix sockets.

- **Sign-in** is passkey only, with user verification. There is no password to guess or phish.
- **Enrollment codes** carry 80 bits, are single use and expire (30 minutes from the console, 5 minutes from a device).
- **Rate limiting**: endpoints that check a code or a passkey allow 10 attempts per client per 10 minutes.
- **Cross-site requests**: every state-changing request and every WebSocket upgrade must carry the system's own `Origin`; the session cookie is `SameSite=Strict`.
- **Headers**: a Content-Security-Policy that allows scripts only from the system itself, `frame-ancestors 'none'`, HSTS.
- **SSH**: key only once the installer finds an authorized key; `fail2ban` watches it.

## What the agent can and cannot do

The agent is the part of the system you should trust least, because it reads untrusted content (web pages, files, messages) that can try to steer it. This is prompt injection, and no model is immune to it.

| | |
|---|---|
| Runs as | `faro-agent`, an account with no sudo, password or shell |
| Can do freely | Anything that account can: its own files, network access, user-level tools, running code |
| Can do with your approval | Anything at all, as root, through `faro-sudo` |
| Cannot do | Approve its own root requests; read `faro-core`'s database or settings; change the code that runs as root |

How the last row is enforced:

- The approval dialog over the agent's interface ignores clicks that are not from a real user, so a script in the page cannot approve.
- `faro-root` executes only after `faro-core` says yes, and asks over `/run/faro/core.sock`, which is mode `0600` inside a directory the agent's account cannot enter.
- The only way to say yes is the web API, which requires a passkey session.
- `/opt/faro` is owned by root and not writable by the agent. `/var/lib/faro` and `/etc/faro` are hidden from the engine's service.
- `faro-root` runs the argument vector directly, with no shell and a fixed environment, so the command executed is the command shown.

## The brain

The owner's context, memory and skills are Markdown files in a private Git repository of theirs. `faro-core` keeps a checkout under `/var/lib/faro/brain`, which the agent's account cannot read.

- **Access to the repository** is a deploy key generated on this server and added by the owner to that one repository. No account-wide GitHub credential is stored. The first connection records GitHub's host key; later ones must match it.
- **Where the text goes.** It is sent with each of the owner's tasks to whichever AI the task goes to, including xAI and Google when a task is routed there. Do not put in the brain what you would not send to those companies.
- **Members never get it.** A member's task goes without the brain, and the brain's pages and API are closed to them. Otherwise they could simply ask for it.
- **What is accepted.** Only `context/`, `memory/` and `skills/` files with plain lowercase names ending in `.md`; links inside the repository are not followed; the repository name is checked before it reaches Git.
- **Agent skills.** Folders under `agent-skills/` in the repository are copied at each synchronisation to `/var/lib/faro-skills`, which the engine loads skills from. The engine runs their scripts as `faro-agent`, so whoever can push to the repository can make the agent run code: keep it private and its collaborators few. Only plain files under well-formed names are copied, links are not followed, and the agent can read and run them but not change them.
- **Not covered yet.** The agent's own interface does not load the brain; only tasks sent through the single box carry it.

Tests: `core/test/brain.test.ts`, against a repository on disk. Not yet exercised against GitHub.

## Sign in with Google (optional)

Off by default. It is turned on from the server console with `sudo faro google`, which names one administrator address and stores the Google OAuth client. The passkey door stays as it is and is the way back in if Google or its settings fail.

- **Who gets in.** Only addresses on the list kept on this server, and only when Google states the address is verified. Having a Google account is not enough. The administrator adds and removes people in **Faro → People**; the administrator itself is changed only from the console.
- **What a member can do.** Talk to the agent and use the single box, with their own task history. Not: approve root commands, see or change the key vault, manage devices or people, change settings, update. The server refuses those requests; hiding the buttons is only cosmetic.
- **What a member can still cause.** A member talks to the same agent, and the agent runs commands on this machine as `faro-agent`. A member can ask it to read or change anything that account can. They reach the engine as a second identity with read and write permissions only, but the engine does not separate members' conversations from the owner's. **Add only people you would hand the agent to.**
- **How the sign-in is checked.** Authorization-code flow with PKCE, a `state` bound to the browser by a cookie, and a nonce. The ID token is read from Google's token endpoint over TLS in exchange for the client secret, and its issuer, audience, expiry, nonce and `email_verified` are checked; its signature is not, which OpenID Connect allows for a token received that way.
- **The client secret** is sealed in the vault under a reserved name that the web interface can neither list nor change.
- **Trusting Google.** Whoever controls an account on the list, or Google itself, can sign in as that person. That is the trade for not needing a passkey on every device.

Tests: `core/test/hub.test.ts` (the `google:` tests). Not yet exercised against Google itself.

## The chat

Faro's chat is a client of the engine's own WebSocket, through the same bridge as the engine's interface: `faro-core` checks the Faro session and the origin before anything reaches the engine, and states who is asking. The chat adds no new way in. Answers are rendered as React elements from a small Markdown subset, never as HTML, and links open only `http(s)` addresses in a new tab without a referrer.

Tests: `shell/test/chat-state.test.ts`, with event shapes recorded from a live engine.

## API keys and the single box

- **Keys are sealed at rest.** Each key in the vault is encrypted with AES-256-GCM under a master key kept in `/var/lib/faro/vault.key`, readable only by `faro-core`'s account. The agent's account cannot read that directory.
- **Keys do not come back.** The API returns only the last four characters. `faro-core` makes the calls to the provider itself, so a key never reaches a browser after it is stored.
- **What this does not cover.** Root on this machine can read the master key. A backup that contains both `faro.sqlite` and `vault.key` contains the keys.
- **Tasks sent to a provider leave this machine.** A task routed to xAI or Google is sent to that company with your key. The box shows where each task went and why.
- **The agent's task endpoint.** The single box hands tasks to the agent through the engine's OpenAI-compatible HTTP endpoint, which the installer turns on. It gives full operator access to the engine, and is reachable the same way as the rest of the engine: on loopback, through `faro-core`, by a signed-in device.

Tests: `core/test/hub.test.ts`.

## Limits you should know

- **Approved commands are fully trusted.** If you approve `faro-sudo bash -c '...'`, that script runs as root. Read what you approve. The approval dialog arms its buttons after a short pause so that a second tap cannot approve a command you have not seen.
- **"Always trust" is unattended root.** With it, anything that manages to steer the agent gets root without you seeing a request. Prefer the one-hour window.
- **An always-allowed command is matched exactly**, argument for argument. That is safe against variations, but a rule such as `bash /home/.../script.sh` is only as safe as the file it names, which the agent can edit.
- **The agent's desktop and browser act on the internet as it.** Pages it opens can try to steer it (prompt injection). Its desktop and browser are its own, not signed in to your accounts unless you sign them in.
- **The engine's interface is an administrator surface.** Behind Faro's door only your devices reach it, and it can change the engine's configuration, run commands and approve the engine's own tool requests.
- **Non-root commands run without asking.** The agent can read and send anything its own account can reach, including the model credentials the engine stores for it. An agent that has been steered can leak those or misuse your connected accounts without ever needing root.
- **The engine trusts the local machine.** Any process on the server that can open a loopback connection can talk to the engine as the owner. Faro OS assumes a single-purpose server with no other users or untrusted services.
- **The engine's local password** (`/etc/faro/engine.env`) is inherited by the agent's own processes, so the agent can manage the engine. It gives no root: root still goes through `faro-sudo`.
- **Root requests need the interface open.** There are no push notifications yet; a request you do not see expires after 5 minutes and is refused.
- **A stolen unlocked device is a signed-in device** until you remove it (`Menu → Devices`, or `sudo faro revoke` over SSH).
- **Updating runs the repository's code as root.** "Update now" pulls the `main` branch of the repository the server was installed from and runs its installer as root. Whoever can push to that repository can run code on servers whose owners press the button. Updates never start by themselves, and the agent cannot start one: the request needs a passkey session.
- **The installer trusts** the Ubuntu, Caddy and npm package sources and nodejs.org (checksum verified, signature not verified).
- **Voice uses the browser's speech services.** Speech recognition in Chrome, Edge and Safari normally sends audio to the browser vendor. Answers are spoken by the device's own voice, or, if you choose a Microsoft neural voice, by Microsoft's public Edge speech service, which then receives the text of each spoken answer.
- **Model providers see your conversations.** Whatever you connect in Models and accounts receives the prompts and the content the agent reads.

## Tests

`npm test` in `core/` covers: enrollment codes (single use, expiry), session lifetime and revocation, rate limiting, origin checks, authentication gates, static file traversal, the bridge (unauthenticated and cross-site upgrades are refused, the owner identity is set by the core and not the browser), and the root flow end to end (a denied command does not run, an approved one runs and its exit status is recorded).

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).
