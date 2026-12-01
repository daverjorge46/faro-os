# Contributing to Faro OS

Thank you for looking. Faro OS is at a very early stage, so the most useful contributions right now are:

- **Running the installer on a real server** and reporting exactly what happened.
- **Reading the security-sensitive code** (`root/`, `core/src/bridge.ts`, `core/src/root.ts`, `core/src/app.ts`) and telling us what is wrong with it.
- **Bug reports** with steps to reproduce.

Issues and pull requests are welcome in English or Spanish.

## How this project is built

Most of the code is written by Claude, Anthropic's AI model, under the direction and review of the project owner. Human contributions and human review are valued precisely because of that. You are equally welcome to contribute with or without AI assistance; if a change was AI-assisted, say so in the pull request.

## Development setup

Requires Node 24.16 or newer.

```bash
git clone https://github.com/daverjorge46/faro-os.git
cd faro-os

cd core && npm install && npm test && npm run typecheck
cd ../shell && npm install && npm test && npm run build
```

Run it locally:

```bash
cd core
export FARO_ORIGIN=http://localhost:8787 FARO_DEV=1 FARO_DATA_DIR=./.data FARO_SHELL_DIR=../shell/dist
npm start                  # terminal 1
node src/cli.ts enroll     # terminal 2: prints a setup link
```

`FARO_DEV=1` allows plain HTTP on localhost. Without an agent engine running on `127.0.0.1:18789` the interface signs in and shows "Reconnecting"; to talk to an agent, run OpenClaw locally with the configuration in `install/templates/openclaw.json`.

## Ground rules

- **Say what you tested.** A pull request should state how the change was verified. "Not tested" is an acceptable answer; an unstated one is not.
- **Keep the privileged code small.** `root/` has no dependencies and should stay that way. Changes there, and to authentication or the bridge, need a test.
- **No new runtime dependencies in `core/`** without a strong reason.
- **Don't weaken a default.** Anything that makes the system more permissive must be opt-in and explained to the owner in the interface.
- **Interface text** goes in `shell/src/i18n.ts`, in both English and Spanish.
- **Code and comments** are in English.

## Reporting security problems

Please do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
