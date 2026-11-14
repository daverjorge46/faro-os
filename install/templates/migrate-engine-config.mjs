// Brings an existing engine configuration up to what this version of Faro OS
// needs, without touching anything the owner or the agent has set.
// Usage: node migrate-engine-config.mjs <openclaw.json>
import fs from 'node:fs';

const file = process.argv[2];
const config = JSON.parse(fs.readFileSync(file, 'utf8'));
const changes = [];
const ensure = (object, key, value, label) => {
  if (object[key] === undefined) {
    object[key] = value;
    changes.push(label);
  }
  return object[key];
};

const gateway = ensure(config, 'gateway', {}, 'gateway');
const auth = ensure(gateway, 'auth', {}, 'gateway.auth');
// The engine's own internal clients (its CLI, the agent's self-management) do not
// pass through faro-core; they authenticate with a local password instead.
ensure(auth, 'password', '${OPENCLAW_GATEWAY_PASSWORD}', 'gateway.auth.password');
const desktop = ensure(config, 'desktop', {}, 'desktop');
ensure(desktop, 'host', { enabled: true, managed: true }, 'desktop.host');
const plugins = ensure(config, 'plugins', {}, 'plugins');
const entries = ensure(plugins, 'entries', {}, 'plugins.entries');
ensure(entries, 'cua-computer', { enabled: true }, 'plugins.entries.cua-computer');

if (changes.length) {
  const temp = `${file}.faro-migrate`;
  fs.writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
  console.log(`Engine configuration updated: ${changes.join(', ')}`);
} else {
  console.log('Engine configuration already up to date');
}
