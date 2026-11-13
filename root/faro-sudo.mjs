#!/usr/bin/env node
/**
 * faro-sudo: how the agent runs a command as root on Faro OS.
 *
 *   faro-sudo apt-get install -y htop
 *
 * The owner sees the exact command on their device and approves or denies it
 * (unless they already allowed it or turned on a trust window). Output and the
 * exit status are passed through. There is no stdin: use non-interactive flags.
 */
import net from 'node:net';

const SOCKET = process.env.FARO_ROOT_LISTEN ?? '/run/faro-root/exec.sock';
const argv = process.argv.slice(2);

if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
  console.error('Usage: faro-sudo <command> [args...]\nRuns the command as root after the owner approves it. No shell, no stdin.\nFor pipes or redirection: faro-sudo bash -c \'...\'');
  process.exit(argv.length === 0 ? 2 : 0);
}

const socket = net.connect(SOCKET);
let buffer = '';
let exitCode = 1;
let answered = false;

const waiting = setTimeout(() => {
  if (!answered) console.error("faro-sudo: waiting for the owner's approval (up to 5 minutes)…");
}, 800);

socket.on('connect', () => socket.write(JSON.stringify({ argv, cwd: process.cwd() }) + '\n'));
socket.on('error', (error) => {
  clearTimeout(waiting);
  console.error(`faro-sudo: cannot reach the root service (${error.code ?? error.message})`);
  process.exit(125);
});
socket.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  let newline;
  while ((newline = buffer.indexOf('\n')) !== -1) {
    const frame = JSON.parse(buffer.slice(0, newline));
    buffer = buffer.slice(newline + 1);
    answered = true;
    if (frame.t === 'out') process.stdout.write(Buffer.from(frame.d, 'base64'));
    else if (frame.t === 'err') process.stderr.write(Buffer.from(frame.d, 'base64'));
    else if (frame.t === 'exit') exitCode = frame.code;
    else if (frame.t === 'denied') {
      console.error(`faro-sudo: not allowed: ${frame.reason}. Do not retry or work around this; tell the owner what you needed and why.`);
      exitCode = 126;
    }
  }
});
socket.on('close', () => {
  clearTimeout(waiting);
  process.exitCode = exitCode;
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => socket.destroy());
