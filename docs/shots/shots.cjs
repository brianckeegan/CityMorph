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
 *  - `units`, `viewport` and `file` (a path under docs/) override the defaults; the README picture uses all three.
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

/** Wait until the model, the averaged growth runs and the three transit networks are up to date. */
async function settle(page) {
  await page.waitForTimeout(500);
  await page.waitForFunction(() => {
    const a = window.citymorph;
    const r = a.result;
    if (!r || a.sim.busy || a.sim.pending || r.plan !== a.params.plan) return false;
    if (r.plan === 'growth' && a.params.growth.runs > 1 && !r.growth.ensemble) return false;
    if (r.growth?.ensemble && r.growth.ensemble.done < r.growth.ensemble.runs) return false;
    return a.stale.size === 0;
  }, null, { timeout: 180_000 });
}

/** Wait until the model has produced a new result after `fn`, then let the networks and camera settle. */
async function act(page, fn) {
  await page.evaluate(() => { window.__before = window.citymorph.result; });
  await fn();
  await page.waitForFunction(() => window.citymorph.result !== window.__before, null, { timeout: 60_000 }).catch(() => {});
  await settle(page);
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

/** Minimize the legend, for shots where it would cover the city being shown. */
const hideLegend = (page) => async () => {
  await page.locator('button.min-btn[aria-label="Minimize Legend" i]').click();
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(0, 0);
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
  hideLegend: hideLegend(page),
});

/** Every documented state. */
const SHOTS = [
  // ---- the README picture ----------------------------------------------------------------
  {
    name: 'readme',
    file: 'screenshot.jpg',
    alt: 'City Morph showing where growth goes in Boulder',
    city: 'boulder', units: 'imperial', viewport: { width: 1600, height: 1000 }, scale: 2, quality: 75,
    prepare: async (page, h) => {
      await h.openStep(2);
      await h.mapColors('Where growth goes');
    },
  },
  // ---- getting started -------------------------------------------------------------------
  {
    name: 'boulder-default',
    alt: 'Boulder with the default settings: sprawl repair, +25,000 residents',
    city: 'boulder',
    prepare: async () => {},
  },
  {
    name: 'boulder-inspector',
    alt: 'The inspector card on a cell in Boulder',
    city: 'boulder',
    prepare: async (page) => {
      await page.evaluate(() => {
        const app = window.citymorph, c = app.result.centers.find((x) => x.name === 'Pearl St');
        if (!c) throw new Error('no Pearl St center');
        app.lookAt(c.x, c.y, 2200, 200, 45);
      });
      await page.waitForTimeout(3000);
      // Hover built-up cells until one with residents and new building gives a card that fits on screen (some spots are labels or empty land).
      const fits = () => page.evaluate(() => {
        const card = document.querySelector('.inspector');
        if (!card || card.style.display === 'none') return false;
        const r = card.getBoundingClientRect();
        return r.bottom <= window.innerHeight - 4 && /Residents\s*[1-9]/.test(card.innerText) && /New use/.test(card.innerText);
      });
      let found = false;
      for (let y = 0.2; y <= 0.6 && !found; y += 0.02) {
        for (let x = 0.5; x <= 0.7 && !found; x += 0.01) {
          await page.mouse.move(VIEWPORT.width * x, VIEWPORT.height * y);
          await page.waitForTimeout(60);
          found = await fits();
        }
      }
      if (!found) throw new Error('no cell for the inspector shot');
      await page.waitForTimeout(300);
    },
  },

  {
    name: 'trace-figure',
    alt: 'The explanation of a figure, with the data and settings behind it',
    city: 'boulder', scale: PANEL_SCALE,
    clip: async (page) => {
      const a = await box(page)('.tip'), b = await box(page)('#panel-metrics');
      const x = Math.min(a.x, b.x), y = 0;
      return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: a.y + a.height + 12 - y };
    },
    prepare: async (page, h) => {
      await h.params('p.profile.intensity = 0.9; p.maxStories = 5;');
      await page.click('button.info[aria-label="About Developed land"]');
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
    alt: 'The Intermediate level: the ten scenario cards, grouped by what each aims for',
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
      await h.params('p.penalties.flood.weight = 1; p.penalties.flood.buffer = 100');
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
    prepare: async (page, h) => {
      await h.act(() => h.click('Clean slate', '.plan-switch'));
      await h.hideLegend();
    },
  },
  {
    name: 'advanced-growth-aggregation',
    alt: 'Boulder grown by directed aggregation at the default settings',
    city: 'boulder',
    prepare: async (page, h) => {
      await h.act(() => h.click('Growth', '.plan-switch'));
      await h.hideLegend();
    },
  },
  {
    name: 'advanced-growth-annealing',
    alt: 'Boulder grown by simulated annealing at the default settings',
    city: 'boulder',
    prepare: async (page, h) => {
      await h.act(() => h.click('Growth', '.plan-switch'));
      await h.act(() => page.selectOption('#growth-model', 'annealing'));
      await h.hideLegend();
    },
  },
  {
    name: 'advanced-growth-gravity',
    alt: 'Boulder grown by gravity attraction with spring repulsion at the default settings',
    city: 'boulder',
    prepare: async (page, h) => {
      await h.act(() => h.click('Growth', '.plan-switch'));
      await h.act(() => page.selectOption('#growth-model', 'gravity'));
      await h.hideLegend();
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
      await h.hideLegend();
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
      await h.hideLegend();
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
  {
    name: 'building-replacement',
    alt: 'Blocks near Pearl Street in Boulder: green new buildings along the streets, red ghosts of the houses they replace, and gray existing buildings that stay',
    city: 'boulder', viewport: { width: 1200, height: 750 },
    prepare: async (page, h) => {
      await h.mapColors('Terrain only');
      await mapOnly(page);
      await page.evaluate(() => {
        const app = window.citymorph;
        const c = app.result.centers.find((x) => x.name === 'Pearl St');
        if (!c) throw new Error('no Pearl St center');
        app.lookAt(c.x - 150, c.y + 60, 480, 200, 45);
      });
      await page.waitForTimeout(3500);
    },
  },
  // ---- slide decks (docs/slides) ---------------------------------------------------------
  {
    name: 'slides-before',
    alt: 'South Broadway in Boulder today: parking lots, strip buildings and detached homes beside a creek',
    city: 'boulder', units: 'imperial', viewport: { width: 1200, height: 750 }, quality: 70,
    prepare: southBroadway('today'),
  },
  {
    name: 'slides-after',
    alt: 'The same view repaired: rows of new green buildings fill the shopping area and nearby blocks, the buildings they replace are striped red, and a few homes in the floodway are tinted light red',
    city: 'boulder', units: 'imperial', viewport: { width: 1200, height: 750 }, quality: 70,
    prepare: southBroadway('proposed'),
  },
  {
    name: 'slides-repair',
    alt: 'Map of Boulder repaired, colored by building intensity, with a new transit network',
    city: 'boulder', viewport: { width: 1100, height: 800 }, quality: 70,
    clip: async () => CITY_CLIP,
    prepare: cityPlan(),
  },
  {
    name: 'slides-clean',
    alt: 'Map of Boulder as a clean slate: compact neighborhoods laid out anew, with open land around them',
    city: 'boulder', viewport: { width: 1100, height: 800 }, quality: 70,
    clip: async () => CITY_CLIP,
    prepare: cityPlan('Clean slate'),
  },
  {
    name: 'slides-growth',
    alt: 'Map of Boulder grown by a simple rule: one dense, branching city on the flat ground',
    city: 'boulder', viewport: { width: 1100, height: 800 }, quality: 70,
    clip: async () => CITY_CLIP,
    prepare: cityPlan('Growth'),
  },
];

// Helpers for the slide-deck shots above (function declarations, so the entries can use them).

/** Hide every panel, so a slide shot is the map alone (the panels' small type would not survive a projector). */
async function mapOnly(page) {
  await page.addStyleTag({ content: '.panel { display: none !important; }' });
}

/** One place, South Broadway, seen from the same spot before and after: terrain colors only, so only buildings and lines differ. */
function southBroadway(epoch) {
  return async (page, h) => {
    await h.mapColors('Terrain only');
    await mapOnly(page);
    await page.evaluate((e) => {
      const app = window.citymorph;
      document.querySelector(`[data-epoch=${e}]`).click();
      const c = app.result.centers.find((x) => x.name === 'South Broadway');
      if (!c) throw new Error('no South Broadway center');
      app.lookAt(c.x, c.y, 800, 200, 38);
    }, epoch);
    await page.waitForTimeout(3500);
  };
}

/** The built-up city in the 1100 x 800 view, so a map stays legible at a third of a slide. */
const CITY_CLIP = { x: 250, y: 185, width: 590, height: 560 };

/** The city under one plan, map only and without place names, which would be too small to read. */
function cityPlan(plan) {
  return async (page, h) => {
    if (plan) await h.act(() => h.click(plan, '.plan-switch'));
    await mapOnly(page);
    await page.addStyleTag({ content: '.center-label { display: none !important; }' });
    await page.waitForTimeout(1500);
  };
}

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
    viewport: shot.viewport ?? VIEWPORT, deviceScaleFactor: shot.scale ?? SCALE, locale: 'en-US',
  });
  if (!shot.fresh) {
    // Stored settings, as a returning visitor has them: a level, metric units, every tour already seen.
    await context.addInitScript(([lvl, units]) => {
      localStorage.setItem('citymorph.level', lvl);
      localStorage.setItem('citymorph.units', units);
      for (const l of ['beginner', 'intermediate', 'advanced']) localStorage.setItem(`citymorph.tour.${l}`, '1');
    }, [shot.level ?? 'advanced', shot.units ?? 'metric']);
  }
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://localhost:${PORT}/?city=${shot.city}`);
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120_000 });
  await page.waitForFunction(() => window.citymorph?.result?.proposed?.population > 0, null, { timeout: 120_000 });
  await settle(page);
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
      const file = shot.file ? path.resolve(OUT, '..', '..', shot.file) : path.join(OUT, `${shot.name}.jpg`);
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
