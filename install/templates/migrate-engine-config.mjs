// Brings an existing engine configuration up to what this version of Faro OS
// needs, without touching anything the owner or the agent has set.
// Usage: node migrate-engine-config.mjs <openclaw.json>
import fs from 'node:fs';

//        node migrate-engine-config.mjs <openclaw.json> --adopt <domain> <old-state-dir> <new-state-dir>
// --adopt is for a configuration imported from a stand-alone engine: its gateway
// faced the network with its own login, and its paths pointed at the old home.
import path from 'node:path';

const file = process.argv[2];
const config = JSON.parse(fs.readFileSync(file, 'utf8'));
const changes = [];

if (process.argv[3] === '--adopt') {
  const [domain, from, to] = process.argv.slice(4);
  if (!domain || !from || !to) throw new Error('--adopt needs <domain> <old-state-dir> <new-state-dir>');
  const template = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, 'openclaw.json'), 'utf8').replaceAll('__DOMAIN__', domain),
  );
  // The whole gateway block becomes Faro's: loopback only, and faro-core as the one trusted proxy.
  // Whatever login the old gateway had (token, password) stops being a way in.
  config.gateway = template.gateway;
  changes.push('gateway (replaced)');
  const moved = (value) => {
    if (typeof value === 'string') return value === from || value.startsWith(`${from}/`) ? to + value.slice(from.length) : value;
    if (Array.isArray(value)) return value.map(moved);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, moved(v)]));
    return value;
  };
  for (const key of Object.keys(config)) if (key !== 'gateway') config[key] = moved(config[key]);
  changes.push(`paths under ${from}`);
}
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
// Faro's single box hands tasks to the agent over the engine's HTTP endpoint. It is
// reachable on loopback only, through faro-core, like the rest of the engine.
const httpSurface = ensure(gateway, 'http', {}, 'gateway.http');
const endpoints = ensure(httpSurface, 'endpoints', {}, 'gateway.http.endpoints');
ensure(endpoints, 'chatCompletions', { enabled: true }, 'gateway.http.endpoints.chatCompletions');
// People signed in with Google who are not the administrator reach the engine as a second
// identity that can read and write conversations, and nothing else.
const MEMBER = 'member@faro.local';
const proxy = ensure(auth, 'trustedProxy', {}, 'gateway.auth.trustedProxy');
if (Array.isArray(proxy.allowUsers) && proxy.allowUsers.length > 0 && !proxy.allowUsers.includes(MEMBER)) {
  proxy.allowUsers.push(MEMBER);
  changes.push('gateway.auth.trustedProxy.allowUsers (member)');
}
const scopes = ensure(auth, 'identityScopes', {}, 'gateway.auth.identityScopes');
ensure(scopes, MEMBER, ['operator.read', 'operator.write'], 'gateway.auth.identityScopes (member)');
// New devices are approved with the member's permissions; the owner's come from the identity above.
if (proxy.deviceAutoApprove) ensure(proxy.deviceAutoApprove, 'scopes', ['operator.read', 'operator.write'], 'deviceAutoApprove.scopes');
// Skills from the owner's brain repository, put there by faro-core.
const SKILLS_DIR = '/var/lib/faro-skills';
const skillsLoad = ensure(ensure(config, 'skills', {}, 'skills'), 'load', {}, 'skills.load');
const extraDirs = ensure(skillsLoad, 'extraDirs', [], 'skills.load.extraDirs');
if (Array.isArray(extraDirs) && !extraDirs.includes(SKILLS_DIR)) {
  extraDirs.push(SKILLS_DIR);
  changes.push('skills.load.extraDirs (brain skills)');
}
const desktop = ensure(config, 'desktop', {}, 'desktop');
ensure(desktop, 'host', { enabled: true, managed: true }, 'desktop.host');
const plugins = ensure(config, 'plugins', {}, 'plugins');
const entries = ensure(plugins, 'entries', {}, 'plugins.entries');
ensure(entries, 'cua-computer', { enabled: true }, 'plugins.entries.cua-computer');
// Faro's own engine plugin (engine-plugins/faro-accounts): connects a Claude Pro/Max subscription.
const FARO_ACCOUNTS = '/opt/faro/engine-plugins/faro-accounts';
const pluginLoad = ensure(plugins, 'load', {}, 'plugins.load');
const pluginPaths = ensure(pluginLoad, 'paths', [], 'plugins.load.paths');
if (Array.isArray(pluginPaths) && !pluginPaths.includes(FARO_ACCOUNTS)) {
  pluginPaths.push(FARO_ACCOUNTS);
  changes.push('plugins.load.paths (faro-accounts)');
}
ensure(entries, 'faro-accounts', { enabled: true }, 'plugins.entries.faro-accounts');
// Old tool results (phone screens, pages, file listings) leave the agent's context once the
// prompt cache has expired: replies stay fast in long conversations, and nothing the owner
// said is lost.
const agentsConfig = ensure(config, 'agents', {}, 'agents');
const agentDefaults = ensure(agentsConfig, 'defaults', {}, 'agents.defaults');
ensure(agentDefaults, 'contextPruning', { mode: 'cache-ttl', ttl: '5m' }, 'agents.defaults.contextPruning');
// When the conversation is summarised, the last six exchanges stay word for word (the engine
// keeps three): the agent still has what was just said, and the rest stays searchable.
// The agent thinks before it answers: a powerful model answering without reasoning gives poor work.
// The owner changes it in Faro (Menu → AI models: Quick, Balanced, Thorough); this is only the start.
ensure(agentDefaults, 'thinkingDefault', 'medium', 'agents.defaults.thinkingDefault');
const compaction = ensure(agentDefaults, 'compaction', {}, 'agents.defaults.compaction');
ensure(compaction, 'recentTurnsPreserve', 6, 'agents.defaults.compaction.recentTurnsPreserve');

// The engine's tools for programmers (debuggers, terminal multiplexers, test spikes) only distract an
// assistant for people at home: off unless the owner (or the agent) has turned one on.
const skillEntries = ensure(config.skills, 'entries', {}, 'skills.entries');
for (const name of ['node-inspect-debugger', 'python-debugpy', 'tmux', 'spike', 'create-blobster', 'cloud-image-bake']) {
  ensure(skillEntries, name, { enabled: false }, `skills.entries.${name}`);
}

if (changes.length) {
  const temp = `${file}.faro-migrate`;
  fs.writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
  console.log(`Engine configuration updated: ${changes.join(', ')}`);
} else {
  console.log('Engine configuration already up to date');
}
