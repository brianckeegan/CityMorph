import { defineConfig } from 'vitest/config';
import base from './vite.config';

// Speed budgets (tests/perf): one file at a time, so no other test competes for the CPU.
export default defineConfig({
  ...base,
  test: { include: ['tests/perf/**/*.perf.test.ts'], fileParallelism: false },
});
