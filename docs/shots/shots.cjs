#!/usr/bin/env node
/**
 * Regenerates the documentation screenshots.
 *
 *   cd web && npm run docs:shots            # every shot
 *   cd web && npm run docs:shots -- name…   # only the named shots
 *
 * It starts a Vite dev server on port 5196 (SHOTS_PORT overrides it), opens the app in headless Chromium (software WebGL),
 * drives it to each documented state and writes compressed JPEGs to docs/_static/shots/. The
 * server is stopped afterwards, even on failure.
 *
 * Adding a screenshot: add an entry to SHOTS below.
 *  - `name` becomes docs/_static/shots/<name>.jpg; `alt` is the text the page should use as its alt text.
 *  - `level` (default 'advanced') is the experience level the page opens at. `fresh: true` opens with no
 *    stored settings at all, as a first-time visitor sees it (the welcome appears). The tours are marked
 *    seen, so they never start by themselves, and units are metric.
 *  - `prepare(page, h)` drives the app to the state. The app is exposed as `window.citymorph`; `h` has
 *    helpers: `h.act(fn)` runs an action and waits for the model, `h.params(src)` edits the parameters
 *    (`p` is `app.params`), syncs the widgets and reruns, `h.openStep(n)`, `h.scrollTo(selector)`.
 *  - `clip` crops to a region in CSS pixels: a rectangle, or `(page) => rectangle`; use `h.box(selector)`.
 *    A panel at full width compresses far better than a whole screen.
 *  - `scale` (device pixels per CSS pixel, default 1.25) and `quality` (JPEG, default 55) trade size for crispness.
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

const PORT = Number(process.env.SHOTS_PORT) || 5196;
const WEB = path.resolve(__dirname, '..', '..', 'web');
const OUT = path.resolve(__dirname, '..', '_static', 'shots');
const VIEWPORT = { width: 1280, height: 800 };
const SCALE = 1.25; // device pixels per CSS pixel
const QUALITY = 55; // JPEG quality: small files, still crisp
const PANEL_SCALE = 2; // panels are small, so they can afford more pixels

// ------------------------------------------------------------------------------------ helpers

/** Wait until the model has produced a new result after `fn`, then let the networks and camera settle. */
async function act(page, fn) {
  await page.evaluate(() => { window.__before = window.citymorph.result; });
  await fn();
  await page.waitForFunction(() => window.citymorph.result !== window.__before, null, { timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(2500);
}

/** Edit `app.params` with a snippet (`p` is the params object), sync the widgets and rerun the model. */
const params = (page) => (src) => act(page, () => page.evaluate((s) => {
  const app = window.citymorph;
  new Function('p', s)(app.params);
  app.controls.sync();
  app.run();
}, src));

/** Open a numbered step panel and close the others, so the shot shows just that step. */
const openStep = (page) => (n) => page.evaluate((num) => {
  for (const d of document.querySelectorAll('details.step')) d.open = d.querySelector('.step-num')?.textContent === String(num);
}, n);

/** Scroll a panel so the element is at the top of the visible area. */
const scrollTo = (page) => async (selector) => {
  await page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'start' }), selector);
  await page.waitForTimeout(400);
};

/** Bounding box of an element, grown by `pad` and kept on screen. */
const box = (page) => async (selector, pad = 0) => {
  const r = await page.locator(selector).first().boundingBox();
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad);
  return {
    x, y, width: Math.min(VIEWPORT.width - x, r.width + 2 * pad), height: Math.min(VIEWPORT.height - y, r.height + 2 * pad),
  };
};

const click = (page) => async (text, scope = '') => {
  await page.locator(`${scope} button, ${scope} label`.trim()).filter({ hasText: new RegExp(`^\\s*${text}\\s*$`) }).first().click();
};

const level = (page) => async (name) => {
  await page.locator('.level-switch button', { hasText: name }).click();
  await page.waitForTimeout(500);
};

/** Pick a map color mode (the select above the map) by its menu text. */
const mapColors = (page) => async (label) => {
  await page.selectOption('select[aria-label="Map colors"]', { label });
  await page.waitForTimeout(1500);
};

const helpers = (page) => ({
  act: (fn) => act(page, fn), params: params(page), openStep: openStep(page), scrollTo: scrollTo(page), box: box(page),
  click: click(page), level: level(page), mapColors: mapColors(page),
});

/** Every documented state. */
const SHOTS = [
  // ---- getting started -------------------------------------------------------------------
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

  // ---- Beginner tutorial -----------------------------------------------------------------
  {
    name: 'beginner-welcome',
    alt: 'The welcome dialog, asking which experience level to start with',
    city: 'boulder', fresh: true, scale: PANEL_SCALE,
    clip: async (page) => box(page)('.welcome', 12),
    prepare: async (page) => { await page.waitForSelector('.welcome', { timeout: 10_000 }); await page.waitForTimeout(500); },
  },
  {
    name: 'beginner-tour',
    alt: 'The Beginner tour spotlighting the three scenario cards',
    city: 'boulder', fresh: true,
    prepare: async (page) => {
      await page.waitForSelector('.welcome');
      await page.locator('.welcome-start').click();
      await page.waitForSelector('.tour-callout', { timeout: 10_000 });
      await page.locator('.units-btn').filter({ hasText: 'Imperial' }).click({ force: true }).catch(() => {}); // metric, like the other shots
      for (let i = 0; i < 2; i++) { await page.locator('.tour-btn.primary').click(); await page.waitForTimeout(700); }
      await page.waitForTimeout(800);
    },
  },
  {
    name: 'beginner-scenarios',
    alt: 'The Beginner level: three scenario cards and three sliders',
    city: 'boulder', level: 'beginner', scale: PANEL_SCALE,
    clip: async (page) => box(page)('#panel-controls'),
    prepare: async () => {},
  },
  {
    name: 'beginner-safe-ground',
    alt: 'Boulder repaired with the Safe ground scenario, with the headline results on the right',
    city: 'boulder', level: 'beginner',
    prepare: async (page, h) => {
      await h.act(() => page.locator('.scenario-card[data-profile=safe_ground]').click());
    },
  },

  // ---- Intermediate tutorial -------------------------------------------------------------
  {
    name: 'intermediate-profile',
    alt: 'The Intermediate level: the scenario list, the growth slider and the Step 2 landscape settings',
    city: 'boulder', level: 'intermediate', scale: PANEL_SCALE,
    clip: async (page) => box(page)('#panel-controls'),
    prepare: async () => {},
  },
  {
    name: 'intermediate-green-weave',
    alt: 'Boulder repaired with the Green weave scenario',
    city: 'boulder', level: 'intermediate',
    prepare: async (page, h) => {
      await h.act(() => page.locator('.profile-card[data-profile=green_weave_first]').click());
    },
  },
  {
    name: 'intermediate-transit-corridors',
    alt: 'Boulder repaired with the Transit corridors scenario',
    city: 'boulder', level: 'intermediate',
    prepare: async (page, h) => {
      await h.act(() => page.locator('.profile-card[data-profile=transit_corridor_city]').click());
    },
  },
  {
    name: 'intermediate-floodplain',
    alt: 'Boulder with the floodplain weight at its maximum, showing where growth goes with the FEMA flood zones drawn',
    city: 'boulder', level: 'intermediate',
    prepare: async (page, h) => {
      await h.params('p.penalties.flood.weight = 1; p.penalties.flood.buffer = 100; p.penalties.stream.buffer = 60');
      await h.mapColors('Where growth goes');
      await page.locator('details.layers summary').click();
      await page.locator('.layers-menu label').filter({ hasText: 'FEMA flood zones' }).locator('input').check();
      await page.keyboard.press('Escape');
      await h.scrollTo('.feature:has(.slider)');
      await page.waitForTimeout(1500);
    },
  },
  {
    name: 'intermediate-layers',
    alt: 'The map toolbar with the Layers menu open',
    city: 'boulder', level: 'intermediate', scale: PANEL_SCALE,
    clip: { x: 400, y: 0, width: 520, height: 320 },
    prepare: async (page) => {
      await page.locator('details.layers summary').click();
      await page.waitForTimeout(400);
    },
  },

  // ---- Advanced tutorials ----------------------------------------------------------------
  {
    name: 'advanced-clean-slate',
    alt: 'Boulder as a clean slate: a new city for the same people on the same land',
    city: 'boulder',
    prepare: async (page, h) => { await h.act(() => h.click('Clean slate', '.plan-switch')); },
  },
  {
    name: 'advanced-growth-aggregation',
    alt: 'Boulder grown by directed aggregation at the default settings',
    city: 'boulder',
    prepare: async (page, h) => { await h.act(() => h.click('Growth', '.plan-switch')); },
  },
  {
    name: 'advanced-growth-annealing',
    alt: 'Boulder grown by simulated annealing at the default settings',
    city: 'boulder',
    prepare: async (page, h) => {
      await h.act(() => h.click('Growth', '.plan-switch'));
      await h.act(() => page.selectOption('#growth-model', 'annealing'));
    },
  },
  {
    name: 'advanced-growth-gravity',
    alt: 'Boulder grown by gravity attraction with spring repulsion at the default settings',
    city: 'boulder',
    prepare: async (page, h) => {
      await h.act(() => h.click('Growth', '.plan-switch'));
      await h.act(() => page.selectOption('#growth-model', 'gravity'));
    },
  },
  {
    name: 'advanced-transit-fourstep',
    alt: 'The four-step transit network on the repaired Boulder plan',
    city: 'boulder',
    prepare: async (page, h) => {
      await h.openStep(4);
      await h.act(() => h.click('Four-step', '.feature'));
      await h.scrollTo('details.step[open]');
    },
  },
  {
    name: 'advanced-transit-slime',
    alt: 'The slime mold transit network on the repaired Boulder plan',
    city: 'boulder',
    prepare: async (page, h) => {
      await h.openStep(4);
      await h.act(() => h.click('Slime mold', '.feature'));
      await h.scrollTo('details.step[open]');
    },
  },
  {
    name: 'advanced-network-table',
    alt: 'The table that compares the three transit network designs',
    city: 'boulder', scale: PANEL_SCALE,
    clip: async (page) => box(page)('#panel-metrics'),
    prepare: async (page, h) => {
      await h.scrollTo('.network');
    },
  },
  {
    name: 'advanced-retreat',
    alt: 'The hazards map with flood retreat set to the 100-year floodplain and 100% of residents moving',
    city: 'boulder',
    prepare: async (page, h) => {
      await h.openStep(6);
      await h.params('p.retreat.flood = 1; p.exposure.flood = "100yr"');
      await h.mapColors('Hazards & nuisances');
      await h.scrollTo('details.step[open]');
    },
  },
  {
    name: 'advanced-mitigation',
    alt: 'The flood mitigation settings: a channel measure with a 60% floodplain reduction',
    city: 'boulder', scale: PANEL_SCALE,
    clip: async (page) => box(page)('#panel-controls'),
    prepare: async (page, h) => {
      await h.openStep(6);
      await h.params('p.mitigation.measure = "channel"; p.mitigation.reduction = 0.6');
      await page.locator('.retreat-block', { hasText: 'Mitigate flooding' }).first().evaluate((e) => { e.scrollIntoView({ block: 'start' }); e.closest('.controls').scrollBy(0, -70); });
      await page.waitForTimeout(400);
    },
  },
  {
    name: 'advanced-compare',
    alt: 'The retreat versus mitigation table in the metrics panel',
    city: 'boulder', scale: PANEL_SCALE,
    clip: async (page) => box(page)('#panel-metrics'),
    prepare: async (page, h) => {
      await h.params('p.retreat.flood = 1; p.exposure.flood = "100yr"; p.mitigation.measure = "channel"; p.mitigation.reduction = 0.6');
      await h.scrollTo('.compare-block');
    },
  },
  {
    name: 'advanced-calibrate',
    alt: 'The Calibrate to Census switch on, with the header note giving the Census count',
    city: 'boulder', scale: PANEL_SCALE,
    clip: { x: 0, y: 140, width: 345, height: 500 },
    prepare: async (page, h) => {
      await h.act(() => page.locator('label.toggle', { hasText: 'Calibrate to Census' }).click());
    },
  },

  // ---- Other cities ----------------------------------------------------------------------
  {
    name: 'other-live-dialog',
    alt: 'The Load another US city dialog, with its explanation and a search box',
    city: 'boulder', level: 'beginner', scale: PANEL_SCALE,
    clip: async (page) => box(page)('.live-dialog', 12),
    prepare: async (page) => {
      const sel = page.locator('.brand select').first();
      const value = await sel.evaluate((s) => [...s.options].find((o) => /Load another/.test(o.textContent)).value);
      await sel.selectOption(value);
      await page.waitForSelector('.live-overlay');
      await page.waitForTimeout(500);
    },
  },
];

// ------------------------------------------------------------------------------------ driver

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

async function openCity(browser, shot) {
  const context = await browser.newContext({
    viewport: VIEWPORT, deviceScaleFactor: shot.scale ?? SCALE, locale: 'en-US',
  });
  if (!shot.fresh) {
    // Stored settings, as a returning visitor has them: a level, metric units, every tour already seen.
    await context.addInitScript(([lvl]) => {
      localStorage.setItem('citymorph.level', lvl);
      localStorage.setItem('citymorph.units', 'metric');
      for (const l of ['beginner', 'intermediate', 'advanced']) localStorage.setItem(`citymorph.tour.${l}`, '1');
    }, [shot.level ?? 'advanced']);
  }
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://localhost:${PORT}/?city=${shot.city}`);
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
      const { context, page } = await openCity(browser, shot);
      const h = helpers(page);
      await shot.prepare(page, h);
      const file = path.join(OUT, `${shot.name}.jpg`);
      const clip = typeof shot.clip === 'function' ? await shot.clip(page) : shot.clip;
      await page.screenshot({ path: file, type: 'jpeg', quality: shot.quality ?? QUALITY, ...(clip ? { clip } : {}) });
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
