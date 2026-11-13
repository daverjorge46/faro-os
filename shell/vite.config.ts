import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the shell is served by Vite and talks to a local faro-core.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/gateway': { target: 'ws://127.0.0.1:8787', ws: true },
    },
  },
  build: { target: 'es2022', sourcemap: false },
});
