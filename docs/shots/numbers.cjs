#!/usr/bin/env node
/**
 * Gathers the numbers the documentation quotes, so that a docs refresh writes from a run and not from memory.
 *
 *   cd web && node ../docs/shots/numbers.cjs                   # every section
 *   cd web && node ../docs/shots/numbers.cjs beginner transit  # only the named sections
 *
 * It starts a Vite dev server on port 5197 (NUMBERS_PORT overrides it), opens the app in headless Chromium, applies
 * each page's "Settings to reproduce" and saves what the app shows (the metrics panel and notes as text, plus the
 * model's figures) as JSON in NUMBERS_OUT (default: citymorph-numbers.json in the system's temporary folder).
 * Sections for the concept and reference pages run the model directly in the page. Each section is named for the
 * page or table it feeds. Requires Playwright with Chromium, like shots.cjs.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORT = Number(process.env.NUMBERS_PORT) || 5197;
const WEB = path.resolve(__dirname, '..', '..', 'web');
const OUT = process.env.NUMBERS_OUT || path.join(os.tmpdir(), 'citymorph-numbers.json');
const URL_BASE = `http://localhost:${PORT}/`;

// ------------------------------------------------------------------------------------ app helpers

async function open(browser, { level = 'advanced', city = 'boulder' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' });
  await context.addInitScript((l) => {
    localStorage.setItem('citymorph.level', l);
    localStorage.setItem('citymorph.units', 'metric');
    for (const x of ['beginner', 'intermediate', 'advanced']) localStorage.setItem(`citymorph.tour.${x}`, '1');
  }, level);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${URL_BASE}?city=${city}`);
  await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 120_000 });
  await settle(page);
  return { context, page };
}

/** Wait until the model, the averaged growth runs and the three transit networks are up to date. */
async function settle(page) {
  await page.waitForTimeout(500);
  await page.waitForFunction(() => {
    const a = window.citymorph;
    const r = a.result;
    if (!r || a.sim.busy || a.sim.pending || r.plan !== a.params.plan) return false;
    if (r.plan === 'growth' && a.params.growth.runs > 1 && !r.growth.ensemble?.done) return false;
    if (r.growth?.ensemble && r.growth.ensemble.done < r.growth.ensemble.runs) return false;
    return a.stale.size === 0;
  }, null, { timeout: 180_000 });
  await page.waitForTimeout(800);
}

/** Change `app.params` with a snippet (`p`), rerun and wait. */
async function set(page, src) {
  await page.evaluate((s) => {
    const app = window.citymorph;
    new Function('p', s)(app.params);
    app.controls.sync();
    app.run();
  }, src);
  await settle(page);
}

async function click(page, selector, text) {
  await page.locator(selector).filter(text ? { hasText: text } : {}).first().click();
  await settle(page);
}

/** What the page says now, and the model's figures behind it. */
async function read(page) {
  return page.evaluate(() => {
    const app = window.citymorph;
    const r = app.result;
    const text = (s) => document.querySelector(s)?.innerText.replace(/\n{2,}/g, '\n') ?? '';
    const nets = {};
    for (const [g, n] of Object.entries(app.networks)) nets[g] = { ...n.metrics, fallbacks: n.fallbacks, scaffold: n.scaffold };
    const g = r.growth && { ...r.growth, ensemble: r.growth.ensemble && { ...r.growth.ensemble, probability: undefined } };
    return {
      metricsPanel: text('#panel-metrics'),
      moveNotes: [...document.querySelectorAll('.move-note, .calibrate-note')].map((e) => e.textContent).filter(Boolean),
      sliders: [...document.querySelectorAll('.scenario .slider')].map((e) => e.innerText.replace(/\s+/g, ' ')),
      baseline: r.baseline, proposed: r.proposed, growth: g, cluster: r.cluster, cleanFit: r.cleanFit,
      placed: r.placedResidents, shortfall: r.shortfall, retreated: r.retreatedResidents, retreat: r.retreat,
      consolidated: r.consolidatedResidents, consolidatedOpenHa: r.consolidatedOpenHa,
      centers: r.centers.length, networks: nets, budgetKm: app.params.network.budgetKm, target: app.params.targetResidents,
    };
  });
}

/** Run the model directly in the page, for tables across cities and settings. `jobs` are {city, edit, noCivic}. */
async function model(page, jobs) {
  return page.evaluate(async (list) => {
    const { loadCity } = await import('/src/data/load.ts');
    const { runSimulation } = await import('/src/sim/model.ts');
    const presets = await import('/src/sim/presets.ts');
    const { calibratesByDefault } = await import('/src/sim/calibrate.ts');
    window.__cities ??= {};
    const out = [];
    for (const job of list) {
      const bundle = (window.__cities[job.city] ??= await loadCity(job.city, () => {}));
      const m = bundle.manifest;
      const cal = calibratesByDefault(m);
      const p = presets.defaultParams(m.blueLine, cal ? m.census2020 : m.baseline.population);
      p.calibrateCensus = cal;
      if (job.edit) new Function('p', job.edit)(p);
      const cells = job.noCivic ? { ...bundle.cells, fields: { ...bundle.cells.fields, civic: undefined, civic_kind: undefined } } : bundle.cells;
      const r = runSimulation(cells, p);
      let civicCells = 0, civicPop = 0;
      const f = bundle.cells.fields;
      if (f.civic) for (let i = 0; i < f.civic.length; i++) if (f.city[i] > 0.5 && f.civic[i] >= 0.5) { civicCells++; civicPop += f.pop0[i]; }
      let newFloor = 0;
      for (const v of r.newFloor) newFloor += v;
      out.push({
        ...job, population: r.proposed.population, baseline: r.baseline, proposed: r.proposed, newFloor, civicCells, civicPop,
        placed: r.placedResidents, shortfall: r.shortfall, retreat: r.retreat, retreated: r.retreatedResidents,
        relocated: r.relocated, cluster: r.cluster, street: r.street?.stats, cleanFit: r.cleanFit,
        centers: r.centers.length, supportive: r.proposed.transitSupportiveCenters,
      });
    }
    return out;
  }, jobs);
}

// ------------------------------------------------------------------------------------ sections

const PROFILE = (id) => `[data-profile=${id}]`;
const GROWTH = "p.plan = 'growth';";
const CITIES = ['boulder', 'ann-arbor', 'cambridge', 'berkeley', 'madison', 'chapel-hill', 'pasadena', 'fort-collins', 'tempe', 'eugene', 'new-haven', 'baton-rouge'];

const SECTIONS = {
  async beginner(browser) {
    const { page, context } = await open(browser, { level: 'beginner' });
    const out = { courtyard: await read(page) };
    for (const id of ['safe_ground', 'transit_corridor_city']) {
      await click(page, `.scenario-card${PROFILE(id)}`);
      out[id] = await read(page);
    }
    await click(page, `.scenario-card${PROFILE('optimistic_courtyard_city')}`);
    await set(page, 'p.consolidation = 0.2');
    out.consolidation20 = await read(page);
    await set(page, 'p.consolidation = 0; p.retreat.flood = 0.5; p.retreat.fire = 0.5; p.retreat.nuisance = 0.5');
    out.hazard50 = await read(page);
    await context.close();
    return out;
  },

  async intermediate(browser) {
    const { page, context } = await open(browser, { level: 'intermediate' });
    const out = { courtyard: await read(page) };
    for (const id of ['green_weave_first', 'transit_corridor_city', 'optimistic_courtyard_city']) {
      await click(page, `.profile-card${PROFILE(id)}`);
      out[id] = await read(page);
    }
    await set(page, 'p.penalties.flood.weight = 1; p.penalties.flood.buffer = 100');
    out.protected = await read(page);
    await context.close();
    return out;
  },

  async plans(browser) {
    const { page, context } = await open(browser);
    const out = { repair: await read(page) };
    await click(page, '.plan-switch button', 'Clean slate');
    out.clean = await read(page);
    await click(page, '.plan-switch button', 'Growth');
    out.aggregation = await read(page);
    const variants = {
      directed0: "p.growth.model = 'aggregation'; p.growth.directedness = 0",
      directed1: "p.growth.directedness = 1; p.growth.sticking = 1",
      annealing: "p.growth.directedness = 0.35; p.growth.sticking = 0.8; p.growth.model = 'annealing'",
      cold: 'p.growth.temperature = 0.05',
      hot: 'p.growth.temperature = 1.5',
      gravity: "p.growth.temperature = 0.3; p.growth.model = 'gravity'",
      stiff: 'p.growth.spring = 1',
      strong: 'p.growth.spring = 0.3; p.growth.gravity = 1',
    };
    for (const [name, src] of Object.entries(variants)) {
      await set(page, src);
      out[name] = await read(page);
    }
    await set(page, "p.plan = 'repair'");
    await click(page, 'label.toggle', 'Calibrate to Census');
    out.calibrated = await read(page);
    await context.close();
    return out;
  },

  async transit(browser) {
    const { page, context } = await open(browser);
    const out = { repair: await read(page) };
    await set(page, 'p.scaffold.keep = true');
    out.keep = await read(page);
    out.keepNote = await page.evaluate(() => [...document.querySelectorAll('.move-note')].map((e) => e.textContent).filter(Boolean));
    await set(page, `p.scaffold.keep = false; ${GROWTH}`);
    out.growth = await read(page);
    await context.close();
    for (const city of ['cambridge', 'tempe']) {
      const c = await open(browser, { city });
      out[city] = await c.page.evaluate(() => Object.fromEntries(Object.entries(window.citymorph.networks).map(([g, n]) => [g, { km: n.metrics.km }])));
      out[`${city}Legend`] = await c.page.evaluate(() => document.querySelector('.legend')?.innerText);
      for (const g of ['fourstep', 'slime', 'ot']) {
        await set(c.page, `p.network.generator = '${g}'`);
        out[`${city}-${g}`] = await c.page.evaluate(() => document.querySelector('.legend')?.innerText);
      }
      await c.context.close();
    }
    const b = await open(browser);
    for (const g of ['fourstep', 'slime', 'ot']) {
      await set(b.page, `p.network.generator = '${g}'`);
      out[`boulder-${g}`] = await b.page.evaluate(() => document.querySelector('.legend')?.innerText);
    }
    await b.context.close();
    return out;
  },

  async hazards(browser) {
    const { page, context } = await open(browser);
    const out = { defaults: await read(page) };
    await set(page, 'p.retreat.flood = 1; p.exposure.flood = "100yr"');
    out.retreat = await read(page);
    await set(page, 'p.retreat.flood = 0.25; p.exposure.flood = "floodway"; p.mitigation.measure = "channel"; p.mitigation.reduction = 0.6');
    out.mitigation = await read(page);
    await set(page, 'p.retreat.flood = 0');
    out.mitigationNoRetreat = await read(page);
    await set(page, 'p.retreat.flood = 1; p.exposure.flood = "100yr"');
    await page.waitForTimeout(3000);
    out.both = await read(page);
    out.compare = await page.evaluate(() => document.querySelector('.compare-block')?.innerText);
    await context.close();
    return out;
  },

  /** concepts/: hazards provocations and relocation, clustering, street space, the civic table and other cities. */
  async concepts(browser) {
    const { page, context } = await open(browser);
    const share = (v) => `p.retreat.flood = ${v}; p.retreat.fire = ${v}; p.retreat.nuisance = ${v}`;
    const jobs = [];
    for (const city of ['boulder', 'tempe']) for (const v of [0.5, 1]) jobs.push({ city, edit: share(v), tag: `hazard${v}` });
    jobs.push({ city: 'boulder', edit: 'p.relocate.airport = true', tag: 'airport' });
    for (const v of [-1, 0, 1]) jobs.push({ city: 'boulder', edit: `p.cluster.pull = ${v}`, tag: `cluster${v}` });
    for (const city of ['boulder', 'tempe', 'madison'])
      for (const mode of ['filters', 'superblocks']) jobs.push({ city, edit: `p.street.on = true; p.street.mode = '${mode}'`, tag: mode });
    for (const city of ['boulder', 'tempe', 'madison']) jobs.push({ city, tag: 'plain' });
    jobs.push({ city: 'boulder', edit: "p.plan = 'clean'", tag: 'clean' });
    const out = { runs: await model(page, jobs) };
    await context.close();
    return out;
  },

  async civic(browser) {
    const { page, context } = await open(browser);
    const out = {};
    for (const city of CITIES) {
      const jobs = [];
      for (const noCivic of [true, false]) {
        jobs.push({ city, noCivic, tag: 'default' });
        jobs.push({ city, noCivic, tag: 'buildout', edit: "p.growthMode = 'buildout'" });
      }
      out[city] = await model(page, jobs);
      await page.evaluate((c) => { delete window.__cities[c]; }, city);
    }
    await context.close();
    return out;
  },
};

// ------------------------------------------------------------------------------------ driver

function startServer() {
  const proc = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Vite did not start within 60 s')), 60_000);
    proc.stdout.on('data', (b) => { if (String(b).includes(String(PORT))) { clearTimeout(timer); resolve(proc); } });
    proc.stderr.on('data', (b) => process.stderr.write(b));
    proc.on('exit', (code) => reject(new Error(`Vite exited early (${code})`)));
  });
}

async function main() {
  const only = process.argv.slice(2);
  const names = Object.keys(SECTIONS).filter((n) => !only.length || only.includes(n));
  const all = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  const server = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    for (const name of names) {
      const t = Date.now();
      all[name] = await SECTIONS[name](browser);
      fs.writeFileSync(OUT, JSON.stringify(all, null, 1));
      console.log(`${name}: ${((Date.now() - t) / 1000).toFixed(0)} s`);
    }
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
  console.log(`Saved ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
