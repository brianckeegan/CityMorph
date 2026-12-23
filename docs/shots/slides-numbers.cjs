#!/usr/bin/env node
/**
 * Writes docs/slides/numbers.json, every figure the slide decks quote, by driving the app and by reading the
 * saved validation results. Nothing in the file is typed by hand.
 *
 *   cd web && NUMBERS_PORT=5300 node ../docs/shots/slides-numbers.cjs     # Boulder, the decks' example
 *
 * Run it after any change to the model or the city data, then rebuild the decks (docs/slides/README.md).
 * Values are stored unrounded (SI units); the second item of each pair is how the deck build formats it.
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'docs', 'slides', 'numbers.json');
const CITY = process.env.SLIDES_CITY || 'boulder';
const PORT = Number(process.env.NUMBERS_PORT) || 5197;
const WEB = path.join(ROOT, 'web');
const URL_BASE = `http://localhost:${PORT}/`;
const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

// App helpers, the same as numbers.cjs's (kept here so that the two scripts change independently).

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
      moveNotes: [...document.querySelectorAll('.move-note')].map((e) => e.textContent).filter(Boolean),
      sliders: [...document.querySelectorAll('.scenario .slider')].map((e) => e.innerText.replace(/\s+/g, ' ')),
      baseline: r.baseline, proposed: r.proposed, growth: g, cluster: r.cluster, cleanFit: r.cleanFit,
      placed: r.placedResidents, shortfall: r.shortfall, retreated: r.retreatedResidents, retreat: r.retreat,
      consolidated: r.consolidatedResidents, consolidatedOpenHa: r.consolidatedOpenHa,
      centers: r.centers.length, networks: nets, budgetKm: app.params.network.budgetKm, target: app.params.targetResidents,
    };
  });
}

function startServer() {
  const proc = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--strictPort'], { cwd: WEB, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Vite did not start within 60 s')), 60_000);
    proc.stdout.on('data', (b) => { if (String(b).includes(String(PORT))) { clearTimeout(timer); resolve(proc); } });
    proc.stderr.on('data', (b) => process.stderr.write(b));
    proc.on('exit', (code) => reject(new Error(`Vite exited early (${code})`)));
  });
}

// The figures ------------------------------------------------------------------------------

const values = {};
const put = (key, v, format) => {
  if (v === undefined || v === null || (typeof v === 'number' && !Number.isFinite(v))) throw new Error(`no value for ${key}`);
  values[key] = [v, format];
};

/** The figures of one plan: what the metrics panel shows, plus who has to move. */
function plan(prefix, s) {
  const p = s.proposed;
  put(`${prefix}_population`, p.population, 'int');
  put(`${prefix}_homes`, p.homes, 'int');
  put(`${prefix}_jobs`, p.jobs, 'int');
  put(`${prefix}_green`, p.greenHa, 'acres');
  put(`${prefix}_developed`, p.developedHa, 'acres');
  put(`${prefix}_density`, p.densityDuAc, 'dec1');
  put(`${prefix}_walk`, p.walkShedShare, 'pct');
  put(`${prefix}_bus`, p.transitShare, 'pct');
  put(`${prefix}_neargreen`, p.nearGreenShare, 'pct');
  put(`${prefix}_flood`, p.floodResidents, 'about');
  put(`${prefix}_fire`, p.fireResidents, 'about');
  put(`${prefix}_moved`, s.retreated + s.consolidated, 'about');
  put(`${prefix}_shortfall`, s.shortfall, 'about');
}

async function gather(browser) {
  // Repair at each scenario card, as a first-time visitor picks them.
  const b = await open(browser, { level: 'beginner', city: CITY });
  const courtyard = await read(b.page);
  plan('repair', courtyard);
  const today = courtyard.baseline;
  put('today_population', today.population, 'int');
  put('today_homes', today.homes, 'int');
  put('today_jobs', today.jobs, 'int');
  put('today_green', today.greenHa, 'acres');
  put('today_developed', today.developedHa, 'acres');
  put('today_density', today.densityDuAc, 'dec1');
  put('today_walk', today.walkShedShare, 'pct');
  put('today_bus', today.transitShare, 'pct');
  put('today_neargreen', today.nearGreenShare, 'pct');
  put('today_flood', today.floodResidents, 'about');
  put('today_fire', today.fireResidents, 'about');
  put('target_residents', courtyard.target, 'int');
  put('target_share', courtyard.target / today.population, 'pct');
  for (const [prefix, id] of [['safe', 'safe_ground'], ['corridor', 'transit_corridor_city']]) {
    await click(b.page, `.scenario-card[data-profile=${id}]`);
    plan(prefix, await read(b.page));
  }
  // Who has to move: the hazard slider and consolidation on the default plan.
  await click(b.page, '.scenario-card[data-profile=optimistic_courtyard_city]');
  await set(b.page, 'p.retreat.flood = 1; p.retreat.fire = 1; p.retreat.nuisance = 1');
  const hazard = await read(b.page);
  plan('hazard', hazard);
  await set(b.page, 'p.retreat.flood = 0.25; p.retreat.fire = 0; p.retreat.nuisance = 0; p.consolidation = 0.2');
  plan('consolidate', await read(b.page));
  await b.context.close();

  // The three plans, and the three transit designs on the repaired one.
  const a = await open(browser, { city: CITY });
  const repair = await read(a.page);
  for (const [g, m] of Object.entries(repair.networks)) {
    put(`net_${g}_length`, m.km, 'miles');
    put(`net_${g}_stops`, m.stops, 'int');
    put(`net_${g}_coverage`, m.coverage, 'pct');
    put(`net_${g}_travel`, m.travelMin, 'int');
  }
  put('centers_count', repair.centers, 'int');
  await click(a.page, '.plan-switch button', 'Clean slate');
  plan('clean', await read(a.page));
  await click(a.page, '.plan-switch button', 'Growth');
  plan('growth', await read(a.page));

  // Constants of the model, read from the code so the equations slide cannot drift from it.
  const c = await a.page.evaluate(async () => {
    const m = await import('/src/sim/standards.ts');
    return { zones: m.ZONE_STANDARDS, housing: m.HOUSING, rings: m.RINGS };
  });
  const manifest = json(`web/public/data/${CITY}/manifest.json`);
  await a.context.close();
  for (const [z, s] of Object.entries(c.zones)) {
    if (z < 3) continue;
    put(`t${z}_far`, s.far, 'dec2');
    put(`t${z}_stories`, s.stories, 'int');
    put(`t${z}_coverage`, s.coverage, 'pct');
    put(`t${z}_residential`, s.resShare, 'pct');
  }
  for (const [tier, r] of Object.entries(c.rings)) {
    for (const k of ['t6', 't5', 't4', 'reach']) put(`ring_${tier}_${k}`, r[k], 'int');
  }
  put('unit_size', c.housing.unitSize, 'int');
  put('household_size', c.housing.householdSize, 'dec1');

  const src = fs.readFileSync(path.join(ROOT, 'web/src/sim/model.ts'), 'utf8');
  const w = src.match(/suitability\[i\] = ([\d.]+) \* access\[i\] \+ ([\d.]+) \* transit \+ ([\d.]+) \* potential \+ ([\d.]+) \* connectivity - ([\d.]+) \* penalty/);
  if (!w) throw new Error('the suitability formula in model.ts changed: update the planners deck and this script');
  ['access', 'transit', 'potential', 'connectivity', 'penalty'].forEach((n, i) => put(`w_${n}`, Number(w[i + 1]), 'dec2'));

  put('city_name', manifest.name, 'text');
  const cities = json('web/public/data/cities.json');
  put('city_count', (cities.cities ?? cities).length, 'int');
  put('census2020', manifest.census2020, 'int');

  // Saved validation results (docs/validation/*.json).
  const flood = json('docs/validation/flood.json')[CITY];
  put('flood_mapped', flood.mapped_share, 'pct');
  const est = Object.values(json('docs/validation/flood_estimate.json')).map((e) => e.recall).filter((r) => r > 0);
  put('est_recall_low', Math.min(...est), 'pct');
  put('est_recall_high', Math.max(...est), 'pct');
  const fire = Object.entries(json('docs/validation/wildfire.json')).find(([k]) => k.startsWith('Marshall'))[1];
  put('marshall_low_bp', fire.fire_bp_percentile_classes['Lowest 70% of cells'].burned_share, 'pct');
}

async function main() {
  const server = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    await gather(browser);
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
  }
  const out = {
    _about: 'Written by docs/shots/slides-numbers.cjs. Do not edit by hand.',
    values: Object.fromEntries(Object.keys(values).sort().map((k) => [k, values[k]])),
  };
  const lines = Object.entries(out.values).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  fs.writeFileSync(OUT, `{\n "_about": ${JSON.stringify(out._about)},\n "values": {\n${lines.join(',\n')}\n }\n}\n`);
  console.log(`Saved ${OUT} (${lines.length} values)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
