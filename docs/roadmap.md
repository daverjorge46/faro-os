# Roadmap

Faro OS is at the very beginning. This is the intended order of work, not a schedule. Each item is done when it has been verified on a real server, not when the code exists.

## Now

- **Prove the new approach on the live server.** The agent's interface behind the passkey door, the desktop it drives and you watch, root approvals over it, the agent changing its own identity and avatar.
- **A model that is good with tools.** The agent is only as capable as its model; measure the free options against a subscription model on real tasks and document what works.

## Next

- **The control panel.** The single box and the key vault exist and are tested against stand-in providers; verify them on the live server with real keys. Then: a shared brain (context, memory and skills in a private Git repository), spend tracking, and the creator tools.
- **Notifications.** Web push so a root request reaches a locked phone.
- **Voice that feels natural.** Use or extend the engine's own talk mode, in Spanish and English.
- **The agent improving Faro.** A checkout the agent can change, propose and roll back, for Faro's own pages and settings.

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
