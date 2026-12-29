# The copy in Google Drive

Menu → Connections → Google → **Copy in your Google Drive**. Once it is on, every night between 2 and 5 (and
whenever the owner taps *Copy now*) Faro keeps a folder in the owner's Drive:

| Folder | What it holds |
| --- | --- |
| `Faro – <agent>/Copias cifradas` (*Encrypted copies*) | The whole Faro in one file: core (vault, documents, settings), the agent (memory, conversations, workspace), its skills and inbox. Sealed with the owner's key. Kept: the 7 newest days, then one a week for 4 weeks. |
| `Faro – <agent>/Legible` (*Readable*) | Conversations and Plans as Markdown, and the agent's workspace as it is. Kept in step: only changed files are sent; files gone from the Faro leave Drive too. Never the private documents (those are only in the encrypted copy). |

## How it works

- `faro-core` leaves a request (`/run/faro/backup-requested`).
- A root unit packs everything, because the agent's files belong to the agent:
  - in the container, the `faro-backup` program;
  - on a server, `faro-backup.path`.
- It runs `docker/bin/faro-backup-pack`: tar and gzip, sealed by `docker/backup/faro-seal.mjs` with AES-256-GCM, plus `faro-readable.mjs` for the readable folder.
- `faro-core` then sends both with Drive's resumable uploads, in 8 MB pieces. It uses only Google's `drive.file` permission: Faro sees the files it made, nothing else in the owner's Drive. Google classes that permission as non-sensitive.
- The key lives in `/var/lib/faro/drive-backup.key` (0600). The owner sees it **once**, as a recovery code, when the copy is turned on. *New code* makes a new key: copies from then on open with the new code, older ones still need the old code.
- Caches, dependencies (`node_modules`), the server's own settings (`/etc/faro`, including the service's keys) and the copies themselves are never packed.

**Setup for the Google project.** Add the `https://www.googleapis.com/auth/drive.file` scope to the OAuth consent screen of the project Faro signs in with. That means YoYoClaw's project, or the owner's own if they set one. People already connected tap *Allow the copy in Drive* once to grant it.

## Opening a copy (with the recovery code)

On any computer with Node.js 20 or later, with `faro-seal.mjs` from this repository:

```bash
node faro-seal.mjs open ABCD-EFGH-…  < faro-copia-2026-12-31-0317.faro > faro-copia.tar.gz
tar xzf faro-copia.tar.gz        # faro/  faro-agent/  faro-skills/  faro-inbox/
```

A wrong code, or a copy that was changed or cut, is refused with a message; nothing half-decrypted is kept as good.

To bring a Faro back from it: stop the Faro, put each folder back in place, then start it again.
- In the container, the folders go under `/data`.
- On a server, they go under `/var/lib`, owned by `faro`, `faro-agent`, `faro`, `faro` (as `install.sh` makes them).
