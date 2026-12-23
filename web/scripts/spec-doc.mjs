#!/usr/bin/env node
/**
 * Rewrites spec/graph.json and docs/reference/model/ from spec/*.json and the code (`npm run docs:spec`). Like settings-doc.mjs, it runs
 * inside vitest; tests/spec.test.ts checks that the committed files match.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const r = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/spec.test.ts'], {
  cwd, stdio: 'inherit', env: { ...process.env, WRITE_SPEC: '1' },
});
process.exit(r.status ?? 1);
