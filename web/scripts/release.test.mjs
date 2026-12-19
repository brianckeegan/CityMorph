// Not type-checked (no Node types in this project); run by vitest with the other tests.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(web, '..');
const script = join(web, 'scripts', 'fetch-data.mjs');
const tmp = mkdtempSync(join(tmpdir(), 'civicmorph-release-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const run = (args) => {
  try {
    return { code: 0, out: execFileSync('node', [script, ...args], { encoding: 'utf8', stdio: 'pipe' }) };
  } catch (e) {
    const err = e;
    return { code: err.status, out: err.stdout + err.stderr };
  }
};

describe('versions', () => {
  it('web/package.json and pipeline/pyproject.toml agree', () => {
    const pkg = JSON.parse(readFileSync(join(web, 'package.json'), 'utf8')).version;
    const py = /^version\s*=\s*"([^"]+)"/m.exec(readFileSync(join(root, 'pipeline', 'pyproject.toml'), 'utf8'))?.[1];
    expect(pkg).toMatch(/^\d+\.\d+\.\d+$/);
    expect(py).toBe(pkg);
  });

  it('the changelog has an Unreleased section and an entry for the current version', () => {
    const pkg = JSON.parse(readFileSync(join(web, 'package.json'), 'utf8')).version;
    const log = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
    expect(log).toContain('## [Unreleased]');
    expect(log).toContain(`## [${pkg}]`);
  });
});

describe('fetch-data', () => {
  it('does nothing when web/data-version is absent', () => {
    const dir = join(tmp, 'none');
    const r = run(['--pin', join(tmp, 'missing-pin'), '--dir', dir]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Nothing to do');
    expect(existsSync(dir)).toBe(false);
  });

  // Build a tiny release folder with the system tar, then fetch it from there.
  const release = join(tmp, 'release');
  const make = () => {
    const src = join(tmp, 'src');
    mkdirSync(join(src, 'alpha'), { recursive: true });
    writeFileSync(join(src, 'alpha', 'manifest.json'), '{"slug":"alpha"}');
    mkdirSync(release, { recursive: true });
    execFileSync('tar', ['-czf', join(release, 'alpha.tar.gz'), '-C', src, 'alpha']);
    writeFileSync(join(release, 'cities.json'), '{"cities":[{"slug":"alpha"}]}');
    const sums = ['alpha.tar.gz', 'cities.json']
      .map((n) => `${createHash('sha256').update(readFileSync(join(release, n))).digest('hex')}  ${n}\n`)
      .join('');
    writeFileSync(join(release, 'SHA256SUMS'), sums);
  };
  const pin = join(tmp, 'data-version');
  writeFileSync(pin, 'data-2026-12-19\n');

  it('downloads, verifies and unpacks a pinned release, then skips on rerun', () => {
    make();
    const dir = join(tmp, 'out');
    const r = run(['--pin', pin, '--dir', dir, '--source', release]);
    expect(r.code).toBe(0);
    expect(readFileSync(join(dir, 'alpha', 'manifest.json'), 'utf8')).toContain('alpha');
    expect(existsSync(join(dir, 'cities.json'))).toBe(true);
    expect(run(['--pin', pin, '--dir', dir, '--source', release]).out).toContain('already in place');
  });

  it('refuses a file whose checksum does not match', () => {
    make();
    writeFileSync(join(release, 'cities.json'), '{"cities":[]}');
    const dir = join(tmp, 'bad');
    const r = run(['--pin', pin, '--dir', dir, '--source', release]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('checksum mismatch');
    expect(existsSync(join(dir, 'cities.json'))).toBe(false);
  });
});
