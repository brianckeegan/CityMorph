/// <reference types="vitest/config" />
import { configDefaults } from 'vitest/config';
import { defineConfig } from 'vite';

// `base` is relative so the built site works from any sub-path (e.g. GitHub Pages).
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  // Speed budgets run on their own (vitest.perf.config.ts, `npm run test:perf`), not alongside the suite.
  test: { exclude: [...configDefaults.exclude, 'tests/perf/**'] },
});
