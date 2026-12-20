// Screenshots: today's overlay from the running app (vite on :5208) and the transitive.js render (static server on :5209).
//   NODE_PATH=$(npm root -g) node shots.cjs [city ...]
const { chromium } = require('playwright');
const path = require('node:path');
const OUT = path.join(__dirname, 'shots');
const cities = process.argv.slice(2).length ? process.argv.slice(2) : ['boulder', 'cambridge', 'tempe'];
const GENS = ['fourstep', 'slime', 'ot'];

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const city of cities) {
    // today's overlay
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.addInitScript(() => {
      localStorage.setItem('citymorph.level', 'advanced');
      for (const l of ['beginner', 'intermediate', 'advanced']) localStorage.setItem(`citymorph.tour.${l}`, '1');
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
    await page.goto(`http://localhost:5208/?city=${city}`);
    await page.waitForFunction(() => document.body.classList.contains('ready'), null, { timeout: 180000 });
    await page.getByRole('button', { name: 'Plan view' }).click();
    await page.addStyleTag({ content: '#app > *:not(#stage) { display: none !important; }' });
    for (const g of GENS) {
      await page.evaluate((gen) => {
        const app = window.citymorph;
        app.params.network.generator = gen;
        app.controls.sync();
        app.redesignNetwork();
      }, g);
      await page.waitForFunction((gen) => {
        const app = window.citymorph;
        return app.network && app.network.generator === gen && !app.stale.has(gen);
      }, g, { timeout: 120000 });
      await page.waitForTimeout(1800); // camera animation and redraw
      await page.screenshot({ path: path.join(OUT, `${city}-${g}-app.jpg`), type: 'jpeg', quality: 62 });
      console.log('app', city, g);
    }
    await ctx.close();
    // transitive.js
    const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
    for (const g of GENS) {
      await p2.goto(`http://127.0.0.1:5209/index.html?city=${city}&gen=${g}&style=custom`);
      await p2.waitForSelector('body.ready', { timeout: 30000 });
      await p2.waitForTimeout(400);
      const ms = await p2.evaluate(() => window.__renderMs);
      await p2.screenshot({ path: path.join(OUT, `${city}-${g}-schematic.jpg`), type: 'jpeg', quality: 85 });
      console.log('schematic', city, g, Math.round(ms), 'ms');
    }
    await ctx2.close();
  }
  await browser.close();
})();
