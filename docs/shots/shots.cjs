#!/usr/bin/env node
/**
 * Regenerates the documentation screenshots.
 *
 *   cd web && npm run docs:shots
 *
 * It starts a Vite dev server on port 5196, opens the app in headless Chromium (software WebGL),
 * drives it to each documented state and writes compressed JPEGs to docs/_static/shots/. The
 * server is stopped afterwards, even on failure.
 *
 * Adding a screenshot: add an entry to SHOTS below. `prepare(page)` drives the app to the state
 * (the app is exposed as `window.citymorph`; `app.params` holds the settings and `app.run()` re-runs
 * the model). `clip` crops to a region in CSS pixels, so a shot can show one panel at full width.
 * Keep entries deterministic: no timing-dependent hovers without a wait, no live data.
 *
 * Requires Playwright with Chromium (`npm i -g playwright` or a local install) and the prebuilt city
 * data in web/public/data (see the README, "Pinning the data").
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('Playwright is not installed. Run `npm i -g playwright && npx playwright install chromium`.');
  process.exit(1);
}

const PORT = 5196;
const WEB = path.resolve(__dirname, '..', '..', 'web');
const OUT = path.resolve(__dirname, '..', '_static', 'shots');
const VIEWPORT = { width: 1280, height: 800 };
const SCALE = 2; // device pixels per CSS pixel
const QUALITY = 60; // JPEG quality: small files, still crisp at 2x

/** Every documented state. `name` becomes docs/_static/shots/<name>.jpg. */
const SHOTS = [
  {
    name: 'boulder-default',
    alt: 'Boulder with the default settings: sprawl repair, +30,000 residents',
    city: 'boulder',
    prepare: async () => {},
  },
  {
    name: 'boulder-inspector',
    alt: 'The inspector card on a cell in Boulder',
    city: 'boulder',
    prepare: async (page) => {
      // Hover a point near the middle of the map and wait for the card.
      await page.mouse.move(VIEWPORT.width * 0.5, VIEWPORT.height * 0.55);
      await page.mouse.move(VIEWPORT.width * 0.5 + 6, VIEWPORT.height * 0.55 + 4);
      await page.waitForFunction(() => document.querySelector('.inspector')?.style.display !== 'none', null, { timeout: 10_000 });
      await page.waitForTimeout(300);
    },
  },
];

function startServer() {
  // Run Vite directly (not through npx) so killing the process stops the server.
  const proc = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: WEB,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Vite did not start within 60 s')), 60_000);
    const onData = (buf) => {
      if (String(buf).includes(`:${PORT}`)) {
        clearTimeout(timer);
        resolve(proc);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', (b) => process.stderr.write(b));
    proc.on('exit', (code) => reject(new Error(`Vite exited early (${code})`)));
  });
}

async function openCity(browser, city) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://localhost:${PORT}/?city=${city}`);
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120_000 });
  await page.waitForFunction(() => window.citymorph?.result?.proposed?.population > 0, null, { timeout: 120_000 });
  await page.waitForTimeout(2500); // let the camera settle and the terrain texture land
  return { context, page };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const only = process.argv.slice(2);
  const wanted = SHOTS.filter((s) => !only.length || only.includes(s.name));
  const server = await startServer();
  let browser;
  try {
    browser = await chromium.launch({
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
    for (const shot of wanted) {
      const { context, page } = await openCity(browser, shot.city);
      await shot.prepare(page);
      const file = path.join(OUT, `${shot.name}.jpg`);
      await page.screenshot({ path: file, type: 'jpeg', quality: QUALITY, ...(shot.clip ? { clip: shot.clip } : {}) });
      console.log(`${shot.name}: ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
