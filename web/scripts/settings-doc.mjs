#!/usr/bin/env node
/**
 * Rewrites docs/reference/settings.md from the control definitions (`npm run docs:settings`).
 * The page is built inside vitest because the controls need a DOM (jsdom); tests/settingsDoc.test.ts
 * checks that the committed page matches.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const r = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/settingsDoc.test.ts'], {
  cwd, stdio: 'inherit', env: { ...process.env, WRITE_SETTINGS_DOC: '1' },
});
process.exit(r.status ?? 1);
