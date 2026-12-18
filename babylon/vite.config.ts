import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Babylon.js build of the game. Served at /back-roads-racing/babylon/ next to the Three.js build,
// so it builds into dist/babylon and must not wipe the main build's dist/.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  publicDir: false,
  define: {
    __APP_VERSION__: JSON.stringify((process.env.GITHUB_SHA ?? 'dev').slice(0, 7)),
  },
  server: { host: true },
  build: {
    target: 'es2022',
    outDir: fileURLToPath(new URL('../dist/babylon', import.meta.url)),
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
  },
});
