# Security policy

Faro OS is in early development and has not had an independent security audit. It should not yet be trusted with data or systems you cannot afford to lose. The design and its known limits are described in [docs/security.md](docs/security.md).

## Supported versions

Only the latest commit on `main` is supported. There are no releases yet.

## Reporting a vulnerability

Please report vulnerabilities privately, not in a public issue:

- Use **Security → Report a vulnerability** on this repository (GitHub private vulnerability reporting).

Include what you found, how to reproduce it, and what an attacker could do with it. You will get an acknowledgement as soon as the report is seen. This is a small volunteer project, so there is no guaranteed response time and no bug bounty, but reports are taken seriously and credited if you wish.

Especially interesting:

- Any way for the agent's account (`faro-agent`) to run a command as root without the owner's approval.
- Any way to reach the agent engine or the API without a valid passkey session.
- Any way to enroll a device without a valid enrollment code.
- Cross-site attacks against a signed-in owner.
- Any way for a member, or anyone without the owner's session, to reach the shared browser's DevTools connection.
- Any way to make `faro-trash` move or delete a file outside the agent's workspace.
