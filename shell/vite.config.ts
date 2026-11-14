import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the shell is served by Vite and talks to a local faro-core.
export default defineConfig({
  // Faro lives under /faro/; everything else on the domain is the agent's own interface.
  base: '/faro/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/faro/api': 'http://127.0.0.1:8787',
    },
  },
  build: { target: 'es2022', sourcemap: false },
});
