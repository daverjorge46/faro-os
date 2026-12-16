#!/usr/bin/env node
import { loadConfig } from './config.ts';
import readline from 'node:readline';
import { Store } from './store.ts';
import { Vault } from './vault.ts';
import { Users, normalizeEmail } from './users.ts';
import { parseManagedNotice, writeManagedNotice } from './managed-notice.ts';

const SETUP_TTL_MS = 30 * 60 * 1000;

const USAGE = `faro: local administration for Faro OS (run on the machine itself)

  faro enroll [--json]  Print a one-time code to enroll a device (first setup or recovery)
  faro devices          List enrolled devices
  faro revoke <id>      Remove a device and sign it out everywhere
  faro status           Show names, origin and enrollment state
  faro google           Set up sign-in with Google and name the administrator
  faro google off       Turn Google sign-in off and sign everyone out
  faro users            List the people who may sign in with Google
  faro notice '<json>'  Show a notice from the host on top of Faro (title, body, level, actionLabel, actionUrl)
  faro notice clear     Remove it
`;

/** Asks on the terminal. A secret is not echoed, so it stays out of the scrollback. */
function ask(question: string, secret = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (secret) (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = (text) => {
      if (text.includes(question)) process.stdout.write(question);
    };
    rl.question(question, (answer) => {
      rl.close();
      if (secret) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

async function main(argv: string[]): Promise<number> {
  const [command, arg] = argv;
  if (!command || command === 'help' || command === '--help') {
    process.stdout.write(USAGE);
    return 0;
  }
  const config = loadConfig();
  const store = new Store(config.dataDir);
  try {
    switch (command) {
      case 'enroll': {
        const { code, expiresAt } = store.createEnrollment(SETUP_TTL_MS);
        // For the host that provisions this Faro (YoYoClaw): one line it hands to the signed-in account owner.
        if (arg === '--json') {
          console.log(JSON.stringify({ url: `${config.origin}/faro/#enroll=${code}`, code, expiresAt }));
          return 0;
        }
        const minutes = Math.round((expiresAt - Date.now()) / 60000);
        console.log(`\n  Open   ${config.origin}/faro/#enroll=${code}`);
        console.log(`  or go to ${config.origin}/faro/ and type the code:  ${code}`);
        console.log(`\n  Single use, valid for ${minutes} minutes.\n`);
        return 0;
      }
      case 'devices': {
        const devices = store.listCredentials();
        if (devices.length === 0) console.log('No devices enrolled. Run `faro enroll`.');
        for (const d of devices) {
          const last = d.lastUsedAt ? new Date(d.lastUsedAt).toISOString() : 'never';
          console.log(`${d.id}  ${d.deviceName}  added ${new Date(d.createdAt).toISOString()}  last sign-in ${last}`);
        }
        return 0;
      }
      case 'revoke': {
        if (!arg) {
          console.error('Usage: faro revoke <device id>');
          return 2;
        }
        // Unlike the web UI, the console may remove the last device: SSH access is the recovery path.
        if (!store.deleteCredential(arg)) {
          console.error('No device with that id.');
          return 1;
        }
        console.log('Device removed.');
        return 0;
      }
      case 'notice': {
        if (!arg) {
          console.error("Usage: faro notice '<json>' | faro notice clear");
          return 2;
        }
        writeManagedNotice(store, arg === 'clear' ? null : parseManagedNotice(arg));
        console.log(arg === 'clear' ? 'Notice cleared.' : 'Notice set.');
        return 0;
      }
      case 'status': {
        console.log(`System:  ${store.getMeta('system_name') ?? config.defaultSystemName}`);
        console.log(`Agent:   ${store.getMeta('agent_name') ?? config.defaultAgentName}`);
        console.log(`Origin:  ${config.origin}`);
        console.log(`Devices: ${store.countCredentials()}`);
        const people = new Users(store, new Vault(store, config.dataDir));
        console.log(`Google:  ${people.googleReady() ? `on, administrator ${people.adminEmail()}` : 'off'}`);
        return 0;
      }
      case 'users': {
        const people = new Users(store, new Vault(store, config.dataDir));
        if (!people.googleReady()) console.log('Google sign-in is off. Run `faro google`.');
        for (const u of people.list()) {
          console.log(`${u.role.padEnd(6)}  ${u.email}  last sign-in ${u.lastSignInAt ? new Date(u.lastSignInAt).toISOString() : 'never'}`);
        }
        return 0;
      }
      case 'google': {
        const people = new Users(store, new Vault(store, config.dataDir));
        if (arg === 'off') {
          people.disableGoogle();
          console.log('Google sign-in is off. Everyone who signed in with Google has been signed out.');
          return 0;
        }
        console.log(`\nIn Google Cloud Console, create an OAuth client of type "Web application" with this redirect URI:\n\n  ${config.origin}/faro/api/google/callback\n`);
        const adminEmail = normalizeEmail(await ask(`Administrator's Google address${people.adminEmail() ? ` [${people.adminEmail()}]` : ''}: `)) ?? people.adminEmail();
        if (!adminEmail) {
          console.error('That is not a valid email address.');
          return 2;
        }
        const clientId = (await ask(`Client ID${people.clientId() ? ' [keep current]' : ''}: `)) || people.clientId() || '';
        const clientSecret = (await ask(`Client secret${people.clientSecret() ? ' [keep current]' : ''} (not shown): `, true)) || people.clientSecret() || '';
        try {
          people.configureGoogle({ adminEmail, clientId, clientSecret });
        } catch (error) {
          console.error(error instanceof Error ? error.message : String(error));
          return 2;
        }
        console.log(`\nGoogle sign-in is on. Administrator: ${adminEmail}`);
        console.log('Add other people from Faro > People, signed in as the administrator.\n');
        return 0;
      }
      default:
        process.stderr.write(USAGE);
        return 2;
    }
  } finally {
    store.close();
  }
}

process.exitCode = await main(process.argv.slice(2));
