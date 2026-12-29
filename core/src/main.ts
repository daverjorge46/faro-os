import { loadConfig } from './config.ts';
import { createApp } from './app.ts';

const config = loadConfig();
const app = createApp(config);

app.server.listen(config.port, config.host, () => {
  console.log(`[faro-core] listening on http://${config.host}:${config.port} for ${config.origin}`);
  if (app.store.countCredentials() === 0) {
    console.log('[faro-core] no device enrolled yet: run `faro enroll` on this machine to get a setup code');
  }
});

// A promise that fails with nobody waiting for it is a bug to log, not a reason to stop Faro: a
// restart drops every call and connection (a background check failing every 20 s once restarted
// faro-core all day, and the agent's calls started over and over).
process.on('unhandledRejection', (reason) => {
  console.error('[faro-core] unhandled:', reason instanceof Error ? reason.stack ?? reason.message : reason);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
