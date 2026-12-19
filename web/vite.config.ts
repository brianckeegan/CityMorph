import { defineConfig } from 'vite';

// `base` is relative so the built site works from any sub-path (e.g. GitHub Pages).
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
