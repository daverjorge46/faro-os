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

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
