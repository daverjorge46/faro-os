# Roadmap

Faro OS is young. This is the intended order of work, not a schedule. Each item is done when it has been verified on a real server, not when the code exists.

## Done, in daily use

- Faro's own chat as the front door, built for a phone: conversations, models, attachments, files, media and 3D models in the chat, slash skills, questions aside to Grok and Gemini.
- Voice: dictation, and spoken conversation in the chat with the microphone as a switch.
- The panes: a shared browser shaped to the phone, the agent's desktop, Plans (goals, ideas, notes, scheduled tasks), Library, the agent's sheet with its mail summary.
- Secrets the agent reads, typed by the owner outside the conversation.
- Cloud storage through rclone, connected by the owner in the shared browser.
- Updates from the interface; light and dark themes.

## Now

- **A clean install on a fresh machine**, so anyone can install the current version, and a check of the guide against it.
- **Data kept apart for each person.** Today everyone you add shares one agent. Next: an agent of their own for each person (workspace, memory, conversations, schedules), Faro taking each person to theirs, no access to the owner's brain or cloud, and optionally a separate Linux account so their agent cannot read the owner's files.
- **Checking what was just built** in real use: the browser bringing the owner to the agent's page, deleting files, running and deleting scheduled tasks, the 3D viewer.

## Next

- **Notifications.** Web push so a root request or a finished task reaches a locked phone.
- **Payments with approval.** A limited virtual card in the vault, used only for domains the owner allows, with a card in the chat to approve each purchase.
- **Creator tools from the original plan:** spend tracking, a 100-day tracker, digital products, a thumbnail studio, an office view of what each agent is doing.
- **The agent improving Faro.** A checkout the agent can change, propose and roll back, for Faro's own pages and settings.

## Later

- **Cost-aware model routing.** Choose a model per kind of task and budget, instead of one fixed chain.
- **Connectors.** External services through the Model Context Protocol.
- **Sandboxing for untrusted work.** Run risky commands in an isolated environment.
- **Snapshots and undo** before risky root commands.
- **More languages** in the interface (today: English and Spanish).

## Not planned

- A custom Linux distribution or ISO. Faro OS installs on stock Ubuntu.
- A hosted service. Faro OS is for a machine you own.
