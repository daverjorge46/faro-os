# Roadmap

Faro OS is at the very beginning. This is the intended order of work, not a schedule. Each item is done when it has been verified on a real server, not when the code exists.

## Now

- **First real install.** A first server is running; fix what real use turns up, including the update unit's first real run.
- **Voice with real devices.** The voice conversation exists; try it with a real microphone on phones and desktops and tune it.

## Next

- **Notifications.** Web push so a root request reaches a locked phone.
- **Approvals for ordinary commands.** Surface the engine's own per-command approvals in the interface, so the owner can choose how much the agent may do without asking even below root.
- **Files and workspaces.** Browse, preview, upload and download what the agent works on; separate workspaces with their own permissions.
- **The agent's activity.** Show which tools the agent is using while it works.
- **The agent's name in the engine.** Write the chosen name into the engine's identity so the agent knows it.

- **Voice, further.** Interrupting by speaking instead of tapping, server-side speech recognition for browsers without it (Firefox) and for privacy, higher-quality voices, and paid real-time voice as an option.

## Later

- **Cost-aware model routing.** Choose a model per kind of task and budget, instead of one fixed chain.
- **Cloud storage.** Google Drive, Dropbox and OneDrive as folders the agent can be granted, read-only or read-write.
- **Connectors.** External services through the Model Context Protocol.
- **Seeing what the agent sees.** Stream the agent's browser to the interface.
- **Sandboxing for untrusted work.** Run risky commands in an isolated environment.
- **Snapshots and undo** before risky root commands.
- **More languages** in the interface.

## Not planned

- A custom Linux distribution or ISO. Faro OS installs on stock Ubuntu.
- A hosted service. Faro OS is for a machine you own.
