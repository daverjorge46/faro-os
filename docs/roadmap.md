# Roadmap

Faro OS is young. This is the intended order of work, not a schedule. Each item is done when it has been verified on a real server, not when the code exists.

## Done, in daily use

- Faro's own chat as the front door, built for a phone: conversations, models, attachments, files, media and 3D models in the chat, slash skills, questions aside to Grok and Gemini.
- Voice: dictation, and spoken conversation in the chat with the microphone as a switch.
- **Faro Phone**: Faro as an Android app with a native call (speech to text on the server, the agent's own voice, barge-in, mute, Bluetooth), the agent using the phone (with yes/no questions on the phone, a teaching mode and notifications), the phone's assistant on the power button, Android 10 and newer.
- Modes (ways the agent talks), each with its own conversation and memory; car mode (built, not yet tried on a car tablet).
- Plans: expenses and 100-day challenges, by touch or by voice.
- The panes: a shared browser shaped to the phone, the agent's desktop, Plans (goals, ideas, notes, expenses, 100-day challenges, scheduled tasks), Library, the agent's sheet with its mail summary.
- Secrets the agent reads, typed by the owner outside the conversation.
- Cloud storage through rclone, connected by the owner in the shared browser.
- Updates from the interface; light and dark themes.

## Now

- **A clean install on a fresh machine**, so anyone can install the current version, and a check of the guide against it.
- **Data kept apart for each person.** Today people you add only use the single box, and talk to the owner's agent. Next: an agent of their own for each person (workspace, memory, conversations, schedules), Faro taking each person to theirs, no access to the owner's brain or cloud, and optionally a separate Linux account so their agent cannot read the owner's files.
- **Checking what was just built** in real use: car mode on a car tablet, the phone's yes/no questions and teaching mode, the browser bringing the owner to the agent's page, deleting files, running and deleting scheduled tasks, the 3D viewer.
- **Faster calls**, measured turn by turn (the timings are now recorded), and speaking while writing in the browser's call too.

## Next

- **Notifications in the browser.** Web push so a root request or a finished task reaches a locked phone without Faro Phone (the app already gets them).
- **Payments with approval.** A limited virtual card in the vault, used only for domains the owner allows, with a card in the chat to approve each purchase.
- **Creator tools from the original plan:** digital products, a thumbnail studio, an office view of what each agent is doing.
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
