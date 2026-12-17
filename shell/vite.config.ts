import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The face models for recognising the family on the animated screen (only when the owner turns it
 * on): copied from the library into the build, so Faro serves them itself and nothing is fetched
 * from anyone else.
 */
const FACE_MODELS = ['blazeface', 'facemesh', 'faceres'];
function faceModels(): Plugin {
  const from = path.resolve('node_modules/@vladmandic/human/models');
  return {
    name: 'faro-face-models',
    apply: 'build',
    writeBundle(options) {
      // Named with the library's version: a newer one never meets an old copy kept by the phone.
      const to = path.join(options.dir ?? 'dist', 'models', `human-${JSON.parse(fs.readFileSync('node_modules/@vladmandic/human/package.json', 'utf8')).version}`);
      fs.mkdirSync(to, { recursive: true });
      for (const model of FACE_MODELS) for (const ext of ['json', 'bin']) fs.copyFileSync(path.join(from, `${model}.${ext}`), path.join(to, `${model}.${ext}`));
    },
  };
}

// In development the shell is served by Vite and talks to a local faro-core.
export default defineConfig({
  // Faro lives under /faro/; everything else on the domain is the agent's own interface.
  base: '/faro/',
  plugins: [react(), faceModels()],
  server: {
    port: 5173,
    proxy: {
      '/faro/api': 'http://127.0.0.1:8787',
    },
  },
  build: { target: 'es2022', sourcemap: false },
});
