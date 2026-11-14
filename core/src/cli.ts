#!/usr/bin/env node
import { loadConfig } from './config.ts';
import { Store } from './store.ts';

const SETUP_TTL_MS = 30 * 60 * 1000;

const USAGE = `faro: local administration for Faro OS (run on the machine itself)

  faro enroll           Print a one-time code to enroll a device (first setup or recovery)
  faro devices          List enrolled devices
  faro revoke <id>      Remove a device and sign it out everywhere
  faro status           Show names, origin and enrollment state
`;

function main(argv: string[]): number {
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
      case 'status': {
        console.log(`System:  ${store.getMeta('system_name') ?? config.defaultSystemName}`);
        console.log(`Agent:   ${store.getMeta('agent_name') ?? config.defaultAgentName}`);
        console.log(`Origin:  ${config.origin}`);
        console.log(`Devices: ${store.countCredentials()}`);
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

process.exitCode = main(process.argv.slice(2));
