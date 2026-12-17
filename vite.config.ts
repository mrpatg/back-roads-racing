import { defineConfig } from 'vite';

// Relative base so the build works at https://<user>.github.io/back-roads-racing/
// and inside a Capacitor/Tauri wrapper later.
export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify((process.env.GITHUB_SHA ?? 'dev').slice(0, 7)),
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
});
