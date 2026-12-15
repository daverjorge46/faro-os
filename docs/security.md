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
- **The agent has it, so anyone who talks to the agent can ask about it.** The brain is exported to the agent as a skill, so every conversation of the agent knows it. A member's single-box task is sent without the brain, and the brain's pages and API are closed to members, but a member chatting with the agent can still ask it what the brain says. Until each person has an agent of their own, treat the brain as visible to everyone you add.
- **What is accepted.** Only `context/`, `memory/` and `skills/` files with plain lowercase names ending in `.md`; links inside the repository are not followed; the repository name is checked before it reaches Git.
- **Agent skills.** Folders under `agent-skills/` in the repository are copied at each synchronisation to `/var/lib/faro-skills`, which the engine loads skills from. The engine runs their scripts as `faro-agent`, so whoever can push to the repository can make the agent run code: keep it private and its collaborators few. Only plain files under well-formed names are copied, links are not followed, and the agent can read and run them but not change them.

Tests: `core/test/brain.test.ts`, against a repository on disk. In use against GitHub on the live server.

## Sign in with Google (optional)

Off by default. It is turned on from the server console with `sudo faro google`, which names one administrator address and stores the Google OAuth client. The passkey door stays as it is and is the way back in if Google or its settings fail.

- **Who gets in.** Only addresses on the list kept on this server, and only when Google states the address is verified. Having a Google account is not enough. The administrator adds and removes people in **Faro → People**; the administrator itself is changed only from the console.
- **What a member can do.** Ask the agent through Faro's single box, in a thread of their own. Not: open Faro's chat or the engine's interface (the engine refuses their pages and live connection), approve root commands, see or change the key vault, manage devices or people, change settings, update. The server refuses those requests; hiding the buttons is only cosmetic.
- **What a member still shares with you: the agent.** There is one agent, with one workspace, one memory and one set of sign-ins. A member cannot read your conversations or open the Library or Plans, but through the box they can ask the agent about anything it knows (your brain, your mail summary, your cloud storage) or to change anything the agent's account can reach. **An agent of their own for each person is not built yet. Add only people you would hand the agent to.**
- **How the sign-in is checked.** Authorization-code flow with PKCE, a `state` bound to the browser by a cookie, and a nonce. The ID token is read from Google's token endpoint over TLS in exchange for the client secret, and its issuer, audience, expiry, nonce and `email_verified` are checked; its signature is not, which OpenID Connect allows for a token received that way.
- **The client secret** is sealed in the vault under a reserved name that the web interface can neither list nor change.
- **Trusting Google.** Whoever controls an account on the list, or Google itself, can sign in as that person. That is the trade for not needing a passkey on every device.

Tests: `core/test/hub.test.ts` (the `google:` tests). Not yet exercised against Google itself.

## The chat

Faro's chat is a client of the engine's own WebSocket, through the same bridge as the engine's interface: `faro-core` checks the Faro session and the origin before anything reaches the engine, and states who is asking. The chat adds no new way in. Answers are rendered as React elements from a small Markdown subset, never as HTML, and links open only `http(s)` addresses in a new tab without a referrer.

Tests: `shell/test/chat-state.test.ts`, with event shapes recorded from a live engine.

- **Attachments** go to `/var/lib/faro-inbox`, which the agent can read; nothing else on the internet can. A file is written as it arrives, up to 200 MB. Days older than 30 are cleared.
- **Files shown in the chat** are fetched by the browser from the engine with the signed-in session and opened as local blobs; the Content-Security-Policy allows `blob:` for that and nothing from other sites. The 3D viewer and PDF.js run from Faro's own files.

## Secrets the agent reads

Some passwords cannot go through the engine's secret store, which only adds a secret to web requests to named hosts and never hands it to the agent: a mail password for IMAP, a key a command-line tool reads. Faro lets the owner type those in **Key vault → Secrets the agent reads**, or in a card the agent asks with. Each is written to `/var/lib/faro-inbox/secrets/<NAME>` (mode 0640, the agent's group) and the API returns only names.

- They are not encrypted at rest: the agent has to read them. Anything that runs as `faro-agent` can read them too, including a steered agent.
- They never pass through a conversation, the engine's memory or a log, and the agent is told not to print them. That is an instruction to the agent, not a guarantee.
- Members cannot list, add or remove them.

## The shared browser

A Chrome running as `faro-agent`, with its DevTools endpoint on `127.0.0.1:9333`, which the owner sees in Faro and the agent drives with its browser tool.

- **Who can reach it.** Only processes on this machine, and the owner through faro-core. faro-core relays a page's DevTools connection only for an administrator session with the system's own `Origin`, re-checks the session every 30 seconds, and accepts only Chrome's page identifiers; members get a refusal. It opens only `http(s)` addresses through its own API.
- **What that connection can do.** DevTools on a page can read and change everything in that page, including its cookies and what is typed in it. That is the point (the owner drives the page), and it is why only the owner gets it.
- **Sign-ins stay.** What you sign in to there stays signed in, in the browser's profile under `/var/lib/faro-agent/faro-browser`, and the agent can use it. A steered agent can act on those sites as you. Sign in there only to what you want the agent to use, and sign out of what you no longer need.
- **Any process on the server running as `faro-agent`, or as root, can drive it** through the loopback endpoint. As with the engine, Faro OS assumes a single-purpose server.

## Cloud storage

Google Drive, Dropbox and OneDrive are connected with rclone by the agent, with the owner signing in in the shared browser. The sign-in tokens are kept in the agent's own `~/.config/rclone/rclone.conf`, readable by anything running as `faro-agent`.

- The agent is told to ask before deleting, overwriting, renaming or syncing, and deleted files go to each service's trash. That is an instruction to the agent, not an enforced rule: a steered agent with the token can do whatever the token allows.
- To cut access, remove the app's access in the service's security settings, or ask the agent to run `rclone config delete <remote>`.

## Phones (the engine's own app)

Faro Phone now covers location, calendar and the camera itself (on request, never in the background), so the OpenClaw app is no longer needed; this section stays for servers where it is still linked. The OpenClaw app for Android pairs with the engine as a node and lets the agent use the phone's location, notifications, calendar, contacts and camera. It has no screen control; that is Faro Phone's job (next section). Such an app has no Faro session, and in trusted-proxy mode the engine gives it no lasting credential of its own: the proxy must vouch for it on every connection. Faro does that through a **private address per phone**.

- **Off by default.** Nothing gets in until the owner turns on **Menu → Phones → Allow the phone app to connect**; turning it off closes every phone's connection within 30 seconds.
- **The private address.** "Connect a phone" asks Faro for a random 256-bit key (stored hashed; the newest 20 are kept) and puts `wss://<domain>/faro-phone/<key>` in the engine's one-time pairing code in place of the plain address. A connection to that address is relayed to the engine as the owner, as a signed-in browser would be; the key itself never reaches the engine. Any other upgrade without a Faro session and the system's `Origin` is refused.
- **The engine still checks the phone.** It verifies the phone's signed device identity, and a new phone waits for the owner's approval (twice: as a device and as a node) in Faro.
- **What the key is.** A bearer secret inside the app and in the pairing code: whoever has it reaches the engine as the owner. It is shown only to the owner, once, and is not logged by Faro. **Menu → Phones → Close every phone address** revokes all of them.
## Faro Phone (the agent uses the phone's apps)

Faro Phone is a small Android app in `phone/`. It is an accessibility service: it can read the screen, take screenshots, tap, swipe, type and open apps, and it does so only on commands from the owner's own Faro server.

- **Built on the owner's server, signed with the owner's key.** No one publishes it. `faro-phone-build` runs as its own account (`faro-build`), boxed in by systemd: it sees none of Faro's data, the agent's files or `/etc/faro`, because it runs code downloaded from Google and Gradle. The signing key and its password stay in `/var/lib/faro-build/keys` (0700). Android refuses an update signed with another key, so nobody else can replace the app.
- **Only after the owner asks.** The first build downloads Google's Android SDK, whose licence the owner accepts in **Menu → Phones** before Faro asks for the build. The installer rebuilds it afterwards only when that was done and the source changed.
- **One outbound connection.** The app connects to `wss://<domain>/faro-phone-app/<key>` and nothing else. The key (256 random bits, stored hashed, newest 20 kept) comes from a link the owner makes in Faro; it is the app's only credential, and it reaches Faro, not the engine. The phones switch and **Close every phone address** apply to it too, within 30 seconds.
- **The agent's side is local.** The agent sends commands through `/var/lib/faro-inbox/phone.sock`, which only the agent's group can open; screenshots come back as files in `/var/lib/faro-inbox/phone-shots` (the newest 40 kept). From the owner's screen Faro only lets the owner look (screenshot, info), never touch.
- **Linking needs the owner's yes.** The app connects to the server named in the link it was given. A `farophone://` link can come from any page or app, so the app never links (or re-links to another server) without a dialog naming the server; whoever runs that server could use the phone.
- **Calls.** In a call the phone records what the owner says and sends the audio over the same connection; faro-core turns it into text on the server (`faro-stt`, faster-whisper, local) and gives it to the agent as the owner's chat message. The answer comes back as audio made by the engine's voice (`tts.speak`, the voice chosen in Faro, so its text goes to Microsoft's public Edge speech service). Calls work without the accessibility service (the app then opens a connection only to talk, and the agent is told it cannot use the phone). So the phone link can also send messages to the agent: keep it as private as the phone itself, and close it in Faro if the phone is lost.
- **The phone's assistant.** The app can be chosen as the digital assistant (a voice interaction service, bound only by Android). Holding the power button starts a call. Android also requires an assistant to bring a speech recognizer: the app's passes each request to the phone's own (Google's), and Android checks the calling app's microphone permission first.
- **Questions, teaching and notifications.** `confirm` shows a yes/no card over any app (a spoken "sí"/"no" in a call counts); only a yes goes ahead, and no answer is a no. `point` draws a ring and caption without touching. Notifications are read from accessibility events, kept in the app's memory only (the latest 30, gone on restart), never from the private apps below.
- **Screenshots** stay in `/var/lib/faro-inbox/phone-shots` (the newest 40 kept). The agent is told not to copy them into its workspace, and to delete any it showed the owner.
- **Inside the app.** Faro's pages run in a web view that loads only the linked server; other links open outside. The page can call a few app functions (start or end a call, mute, open Maps/Waze/music/the dialer, keep the screen on, save a download); each checks that the page is the linked Faro. A download started in the app opens when it finishes; for a Faro Phone update that means Android's installer (the app holds "install unknown apps" only for that, and Android asks the owner once).
- **What the app refuses.** It never reports the text of password fields and refuses to type into them; it does not look at or use authenticator, password-manager, wallet or banking apps (a fixed list plus package names containing bank, wallet, authenticator or password); it answers nothing while paused. Its notification shows that the agent can use the phone, the last command, and a Pause button.
- **What is still possible.** Anything else on screen: messages, photos, mail, other apps. A steered agent could read or tap them. The `faro-phone` skill tells the agent to ask before anything that sends, posts, buys, pays, deletes or changes settings, but a skill is guidance, not a lock. Pause it, or turn it off in Accessibility, when not needed.
- **Sideloaded.** Android 13 and later hide accessibility for sideloaded apps until the owner chooses **App info → ⋮ → Allow restricted settings**. That is Android protecting the owner from exactly this kind of app; it is expected.

## My documents

- Each document is sealed at rest (AES-256-GCM) in Faro's own data folder, which the agent's account cannot read. Titles and categories are listed; the file itself is served only after a fresh check of the owner's fingerprint or PIN (WebAuthn with user verification), and only for a few minutes, to that session.
- A passkey device opens them with its own passkey. The administrator signed in with Google opens them only on a phone where Faro Phone made a **documents key**: a passkey whose origin must be Faro Phone's signing key (`android:apk-key-hash:`), so a stolen Google session in a browser cannot make one. It opens the documents and nothing else (it is not a sign-in credential and not a device). One key at a time; a new one replaces it. Members never see the documents.
- The agent can only hand copies in, through a drop folder Faro empties after sealing; it has no way to read them back.

## Library deletions

faro-core cannot reach the agent's workspace. A deletion is a request file faro-core writes to `/var/lib/faro-inbox/trash-requests`; `faro-trash`, running as `faro-agent` with no network and a read-only system, moves the file to the workspace's `.trash/<day>/`, which is emptied after 30 days. It accepts only a plain file inside the workspace, resolved without following links, and refuses the agent's identity files, `faro/` (Plans) and `skills/`. Only an administrator session can ask.

## API keys and the single box

- **Keys are sealed at rest.** Each key in the vault is encrypted with AES-256-GCM under a master key kept in `/var/lib/faro/vault.key`, readable only by `faro-core`'s account. The agent's account cannot read that directory.
- **Keys do not come back.** The API returns only the last four characters. `faro-core` makes the calls to the provider itself, so a key never reaches a browser after it is stored.
- **What this does not cover.** Root on this machine can read the master key. A backup that contains both `faro.sqlite` and `vault.key` contains the keys.
- **Tasks sent to a provider leave this machine.** A task routed to xAI or Google is sent to that company with your key. The box shows where each task went and why.
- **The phone's hands send the screen to the chosen provider.** With a fast model chosen for the phone's hands, what is on the phone's screen during a task (the list of texts and buttons, and a screenshot when it asks for one) goes to Google or Anthropic. Its instructions treat what is on screen as data, ask the owner before sending, buying or booking, and forbid typing passwords; the phone refuses password fields and private apps whatever it is told. Choose the agent in Settings → Voice to keep tasks with the agent's provider only.
- **Contacts.** With the Contacts permission, Faro Phone looks up a name only when the agent asks for it (to write or call someone), and sends back just the matching names and numbers; the address book is never uploaded. Messages are sent only with an explicit send, which the agent and the voice do after the owner says yes.
- **Calls with the realtime voice go to Google.** With a Gemini key in the vault, a Faro Phone call streams your voice to Gemini Live, with the agent's `SOUL.md`, `USER.md` and `MEMORY.md` in its instructions, and gets back its voice and transcripts; what it asks the agent, and the agent's answers, go to Google too. Its instructions tell it never to say passwords, keys or codes, and to leave anything that sends, buys or deletes to the agent, which confirms with you as usual. Set `FARO_REALTIME_VOICE=off` to keep calls on this machine and the agent's provider.
- **Translations leave this machine too.** Some things the engine writes only in English (the agent's dreams, skill descriptions, its notes on scheduled tasks) are shown in Faro's language by sending them to the provider in the vault (Gemini first, else xAI) with your key. Dreams summarise your conversations, so their text goes to that company. Without a provider in the vault nothing is sent and they stay in English. Each translation is kept in `faro.sqlite`, so a text is sent once.
- **The agent's task endpoint.** The single box hands tasks to the agent through the engine's OpenAI-compatible HTTP endpoint, which the installer turns on. It gives full operator access to the engine, and is reachable the same way as the rest of the engine: on loopback, through `faro-core`, by a signed-in device.

Tests: `core/test/hub.test.ts`.

## Limits you should know

- **Approved commands are fully trusted.** If you approve `faro-sudo bash -c '...'`, that script runs as root. Read what you approve. The approval dialog arms its buttons after a short pause so that a second tap cannot approve a command you have not seen.
- **There is no "always trust".** A trust window lasts at most a day (an hour from the web); a "trust forever" saved by an older version counts as ask.
- **An always-allowed command is matched exactly**, argument for argument, **in the same folder**, and **with the same files**: faro-root takes the SHA-256 of every file the command names that the agent could write (not owned by root, or writable by others) and the rule holds only while they are unchanged. faro-root checks them again just before running, so a script changed while you decided is refused. Rules saved by older versions (command only) were dropped and are asked again once.
- **The agent's desktop and browser act on the internet as it.** Pages it opens can try to steer it (prompt injection). Its desktop and the shared browser are not signed in to your accounts unless you sign them in; once you do, the agent can act there as you.
- **The engine's interface is an administrator surface.** Behind Faro's door only your devices reach it, and it can change the engine's configuration, run commands and approve the engine's own tool requests.
- **Non-root commands run without asking.** The agent can read and send anything its own account can reach, including the model credentials the engine stores for it. An agent that has been steered can leak those or misuse your connected accounts without ever needing root.
- **The engine trusts faro-core to say who is asking.** It listens on loopback only, and a firewall rule (nftables, `faro-engine-guard`) lets only faro-core, the agent's own account (the engine's internal clients) and root connect to its port: speech to text, the app builder or a login of yours on the server cannot. The agent's own account can still reach it, as it always could through its own password.
- **The engine's local password** (`/etc/faro/engine.env`) is inherited by the agent's own processes, so the agent can manage the engine. It gives no root: root still goes through `faro-sudo`.
- **Root requests need the interface open.** There are no push notifications yet; a request you do not see expires after 5 minutes and is refused.
- **A stolen unlocked device is a signed-in device** until you remove it (`Menu → Devices`, or `sudo faro revoke` over SSH).
- **Updating runs the repository's code as root.** "Update now" pulls the `main` branch of the repository the server was installed from and runs its installer as root. Whoever can push to that repository can run code on servers whose owners press the button. Updates never start by themselves, and the agent cannot start one: the request needs a passkey session.
- **The installer trusts** the Ubuntu, Caddy and npm package sources and nodejs.org (checksum verified, signature not verified).
- **Voice.** In the browser, speech recognition is the browser's own (Chrome, Edge and Safari normally send audio to their vendor). In Faro Phone, recognition runs on your server. Answers are spoken with the engine's Microsoft neural voice through Microsoft's public Edge speech service, which receives the text of each spoken answer; the device's own voice is only a fallback.
- **Model providers see your conversations.** Whatever model account you connect receives the prompts and the content the agent reads.
- **One agent for everyone you add.** See [Sign in with Google](#sign-in-with-google-optional). Members ask through Faro's single box, each in a thread of their own, and cannot open the engine (pages or live connection), where the owner's conversations are. The agent they talk to is still the owner's, with its files, memory, brain and sign-ins.

## Tests

`npm test` in `core/` covers: enrollment codes (single use, expiry), session lifetime and revocation, rate limiting, origin checks, authentication gates, static file traversal, the bridge (unauthenticated and cross-site upgrades are refused, the owner identity is set by the core and not the browser), and the root flow end to end (a denied command does not run, an approved one runs and its exit status is recorded).

## Reporting a vulnerability

See [SECURITY.md](../SECURITY.md).

## WhatsApp family

Faro → Settings → **Family (WhatsApp)** keeps who may talk with the agent on the owner's own WhatsApp: the owner's number and a list of people (name, number, a note). It writes the engine's configuration: the allow list (`channels.whatsapp.allowFrom`: everyone else is never answered, contacts included), a conversation of their own for each family member (a route binding with `session.dmScope: per-channel-peer`; the owner's stays the main one), and the WhatsApp prompt (answer a family member only when they call the agent by name or ask it directly; never share the owner's private things with them; anyone else gets no answer). A block in `USER.md` tells the agent never to write to them unless the owner explicitly asks. Their messages no longer show in the owner's chat or reach a call with the owner.

## One device, one phone

Faro is one person's: it signs in on **one device** (a passkey) and works with **one phone** (Faro Phone). Linking a new device (Settings → Devices → Change device) signs the old one out as soon as the new passkey is saved: its passkey and sessions are deleted. Likewise, when a newly linked Faro Phone connects, every other phone's key stops working and any other phone is disconnected.
Nobody else can be given access either: Settings → People no longer adds anyone (the server refuses it), and shows only while someone added before is still on the list, so they can be removed.

## Nothing goes out without the owner seeing it

Sending a WhatsApp or SMS message and calling always show, on the phone, who and what with big Yes/No buttons, whoever asked for it (a call with the agent, the agent, the phone's hands). It goes only on Yes; no answer in 30 seconds is a no. While the phone's hands do a task, the bubble shows Stop in place of Close. Faro Phone's web view loads only Faro's own pages over https (no http, no mixed content, no phone files by path), and only those pages may use the app's functions.

## Usage and limits

Settings → **Usage** shows, day by day, the minutes of realtime voice (Gemini Live, paid by the minute), the tasks of the phone's hands with their steps (each step is a call to a model) and the requests to the agent from the phone, kept 90 days. Optional limits a day: past the voice minutes, calls go on with the server's own voice; past the hands' tasks, the agent does them step by step. Both start again the next day.

## Signed updates

Every change on main that passes all the checks (core tests, shell build, installer syntax, the Android build with lint) is published by CI as the release `latest-release`: a small `release.json` naming the commit, signed with the CI workflow's own identity through Sigstore (no private key exists to be stolen). Faro offers only that release in **Updates**, and the update step verifies the signature with `cosign` (installed with a pinned checksum) against this repository's `ci.yml` on `main` before fetching exactly that commit. A release whose signature is not good is not installed; the result of each check is kept in `/var/lib/faro/update-signature.json` and shown in **Updates**. (`FARO_UPDATE_SIGNATURE=report` in `/etc/faro/faro.env` only records it, for a server being moved to signed updates.) A development server can follow `main` unsigned on purpose with `FARO_UPDATE_UNSIGNED=yes` in `/etc/faro/faro.env`.
