# Faro OS as a container (YoYoClaw)

This is how [YoYoClaw](https://yoyo-claw.com) runs a private Faro for each person (try it there: 7 days free, then $15/month).

One container per person. The image holds only code; everything the person owns lives in one
volume mounted at `/data`. A new version is a new image started on the same volume.

```bash
docker build -f docker/Dockerfile -t yoyoclaw-faro:<version> .

docker run -d --name faro-<person> \
  --cap-add NET_ADMIN \
  -e FARO_ORIGIN=https://<person>.yoyo-claw.com \
  -e FARO_AGENT_NAME=Norton \
  -p 127.0.0.1:<port>:8080 \
  -v faro-<person>:/data \
  --restart unless-stopped --stop-timeout 60 \
  yoyoclaw-faro:<version>

docker exec -it faro-<person> faro enroll   # first device (or recovery)
```

## What the host provides

| | |
|---|---|
| `FARO_ORIGIN` | Required. The https address the person opens. Sign-in passkeys are bound to this host name, so **each person needs a host name of their own** (a subdomain), not a path under a shared one. |
| `FARO_SYSTEM_NAME` | Default `YoYoClaw`. The person can rename it in Settings. |
| `FARO_AGENT_NAME` | Default `Lumen`. Used only when the volume is new. |
| `FARO_MANAGED_BY` | Default `YoYoClaw`. Settings shows "YoYoClaw installs updates for you" instead of an update button. |
| `FARO_MANAGED_URL` | Optional https address where the person gets a sign-in link (YoYoClaw: its /login). Shown on the sign-in page. |
| `FARO_GOOGLE_CLIENT_ID`, `FARO_GOOGLE_BROKER`, `FARO_GOOGLE_BROKER_TOKEN` | Optional: Connect with Google (Menu → Connections) through the host's Google project. Google answers at the host's one address (`<broker>/callback`), which sends the answer on to this Faro (the state starts with its name); the host adds its Google secret when the Faro trades for a token (`<broker>/token`), so the secret never enters the container. The start writes these to a file only the core reads and takes them out of the environment. An owner's own Google project, set on the server, comes first. |
| `FARO_HOUSE_AI_PROVIDER`, `FARO_HOUSE_AI_MODEL`, `FARO_HOUSE_AI_KEY`, `FARO_HOUSE_GEMINI_KEY` | Optional: the host's own AI for an owner with no account of their own (YoYoClaw: people the admin lets use it free). The core hands the key to the engine and, the first time only, makes that model the agent's; the owner can connect their own account and change the model later. The Gemini key becomes the vault's `gemini` key (the realtime voice of calls, pictures) unless the owner put their own there first. Kept in a file only the core reads, out of the environment. Without them, a key Faro added this way is removed. |
| `FARO_STT_MODEL` | Optional faster-whisper model (default `small`). |
| TLS | The host's proxy (nginx) terminates HTTPS and forwards to the container's port 8080, setting `X-Forwarded-For`. Publish 8080 on the host's loopback only. |
| `NET_ADMIN` | Lets the container guard the engine's port inside its own network (see below). Without it the container still runs, but speech to text stays off. |

Pass only these settings as environment variables: every service in the container inherits them.
Secrets are never passed in the environment; the engine's local password is created in the volume
on first start.

## Inside

supervisord runs the same services a server runs under systemd, each as its own account with
the same ids in every image (`faro` 990, `faro-agent` 991, `faro-stt` 992):

| Service | Account | Notes |
|---|---|---|
| `caddy` | caddy | Plain-HTTP door on :8080 (see below). |
| `faro-engine` | faro-agent | OpenClaw on loopback :18789. Started by `run-engine`, which reads the password as root and drops privileges, so no other service inherits it. |
| `faro-core` | faro | Sign-in, devices, the bridge. Loopback :8787. |
| `faro-root` | root | Runs owner-approved commands, as root **of this container** only. Packages it installs last until the next image. |
| `faro-browser` | faro-agent | Shared Chrome (amd64 images only), behind a small gate on 127.0.0.1:9333 (`docker/browser-gate.mjs`): Chrome starts when a page is opened or the agent attaches, and stops after `FARO_BROWSER_IDLE_MIN` minutes (15) unused, freeing 0.6–0.9 GB per idle Faro; sign-ins stay in its profile. Runs with `--no-sandbox`: a container cannot create the namespaces Chrome's own sandbox needs, so the container and the faro-agent account are its boundary. |
| `faro-stt` | faro-stt | Speech to text; models downloaded into the volume on first use. |
| `faro-trash`, `faro-engine-restart` | faro-agent, root | Stand in for the systemd path units. |

The public door is Caddy on :8080 in plain HTTP (`docker/Caddyfile`): it takes the client's
address from the host proxy (private ranges only) and forwards to faro-core.

The engine trusts the identity faro-core states, so only faro-core, the agent and root may open
its port: the entrypoint applies the same nftables rule as a server (`meta skuid`), in the
container's own network namespace. If it cannot (no `NET_ADMIN`), speech to text is not started,
because it would be the one other account able to reach the port.

## The volume

| Path | Owner | What |
|---|---|---|
| `/data/etc` | root 0700 | the engine's local password |
| `/data/faro` | faro 0700 | Faro's database: devices, settings, vault, usage |
| `/data/faro-agent` | faro-agent 0700 | the agent's home; `state/` is the engine's state (memory, sessions, workspace) |
| `/data/faro-skills`, `/data/faro-inbox` | faro:faro-agent | skills handed to the agent; files attached in chat |
| `/data/faro-stt` | faro-stt | speech models |

Backing up a person is backing up their volume (with the container stopped, or a snapshot).

## Differences from a server install

- No self-update: the image is the update. Settings says who installs updates.
- No Faro Phone build per container: one signed app for everyone (planned).
- No SSH, firewall or unattended upgrades inside: the host owns those.
- The CI job `container` builds the image and boots it twice on one volume (`docker/smoke-test.sh`).

## Replacing a container (new version)

Stop it gracefully first (`docker stop -t 60`, or `--stop-timeout 60` when it is created): the
engine then releases its lock on the volume. A container that is killed leaves the lock held, and
the next one waits up to 90 seconds before its engine starts.

## Notices from the host

The host can put a notice on top of the person's Faro (every view, the owner only), for example that the trial ends soon, with a button to its own page:

```bash
docker exec <container> faro notice '{"level":"warning","title":"Your trial ends in 2 days","body":"Keep your Faro for $15/month.","actionLabel":"Activate","actionUrl":"https://yoyo-claw.com/subscribe"}'
docker exec <container> faro notice clear
```

Plain text only; the button opens https pages only. The person can put it away for that visit; it shows again until the host clears it.
