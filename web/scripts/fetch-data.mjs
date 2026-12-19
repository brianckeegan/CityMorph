// Download the pinned data release into web/public/data, checking every file's SHA-256.
//
//   npm run fetch-data
//
// The pin is the one line in web/data-version (for example "data-2026-12-19"). When that
// file is absent the data is still committed to the repository, so this does nothing.
//
// Options (mostly for tests): --dir <folder>   where to put the data (default public/data)
//                             --source <url|folder>  where the release assets are
//                             --pin <file>     the pin file (default data-version)
// Environment: CITYMORPH_REPO overrides the OWNER/NAME of the repository (CIVICMORPH_REPO, its
// pre-rename spelling, is still read for compatibility).

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};

const pinFile = resolve(webDir, opt('pin', 'data-version'));
const dataDir = resolve(webDir, opt('dir', 'public/data'));
const repo = process.env.CITYMORPH_REPO || process.env.CIVICMORPH_REPO || 'brianckeegan/CivicMorph';
const MARKER = '.data-version';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const fail = (msg) => {
  console.error(`fetch-data: ${msg}`);
  process.exit(1);
};

if (!existsSync(pinFile)) {
  console.log('fetch-data: web/data-version not found, so the city data in web/public/data is used as committed. Nothing to do.');
  process.exit(0);
}
const tag = readFileSync(pinFile, 'utf8').trim();
if (!/^data-\d{4}-\d{2}-\d{2}$/.test(tag)) fail(`web/data-version must hold a tag like data-2026-12-19, got "${tag}"`);

if (existsSync(join(dataDir, MARKER)) && readFileSync(join(dataDir, MARKER), 'utf8').trim() === tag) {
  console.log(`fetch-data: ${tag} is already in place. Nothing to do.`);
  process.exit(0);
}

const source = opt('source', `https://github.com/${repo}/releases/download/${tag}`);
const isUrl = /^https?:\/\//.test(source);

async function get(name) {
  if (!isUrl) return readFileSync(join(source, name));
  const res = await fetch(`${source}/${name}`, { redirect: 'follow' });
  if (!res.ok) fail(`${source}/${name} returned ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const sums = (await get('SHA256SUMS')).toString('utf8');
const expected = new Map();
for (const line of sums.split('\n')) {
  const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim());
  if (m) expected.set(m[2], m[1]);
}
if (!expected.has('cities.json')) fail('SHA256SUMS does not list cities.json');

const names = ['cities.json', ...[...expected.keys()].filter((n) => n.endsWith('.tar.gz')).sort()];
const work = mkdtempSync(join(tmpdir(), 'citymorph-data-'));
try {
  for (const name of names) {
    if (/[\\/]/.test(name)) fail(`unexpected file name in SHA256SUMS: ${name}`);
    const buf = await get(name);
    const got = sha256(buf);
    if (got !== expected.get(name)) fail(`checksum mismatch for ${name}: expected ${expected.get(name)}, got ${got}`);
    writeFileSync(join(work, name), buf);
    console.log(`fetch-data: verified ${name} (${(buf.length / 1048576).toFixed(1)} MB)`);
  }
  mkdirSync(dataDir, { recursive: true });
  for (const name of names.filter((n) => n.endsWith('.tar.gz'))) {
    rmSync(join(dataDir, name.replace(/\.tar\.gz$/, '')), { recursive: true, force: true });
    execFileSync('tar', ['-xzf', join(work, name), '-C', dataDir]);
  }
  writeFileSync(join(dataDir, 'cities.json'), readFileSync(join(work, 'cities.json')));
  writeFileSync(join(dataDir, MARKER), `${tag}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`fetch-data: ${tag} installed in ${dataDir}`);
