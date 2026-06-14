import { defineConfig } from 'vite';

// Single web build that runs on desktop and mobile/iPad touch in-browser.
// rapier3d-compat ships the WASM inlined, so no special plugin/headers are needed.
export default defineConfig({
  base: './',
  server: {
    host: true,
  },
  build: {
    target: 'es2020',
    sourcemap: true,
  },
});
