/**
 * Generates docs/reference/settings.md from the code, so the page cannot drift from the app.
 *
 * It builds the real control panel in jsdom (Boulder's manifest, the default parameters) and reads what it
 * made: each slider's range and default, each toggle, select and segmented control, the help text behind
 * its "i" button, and the lowest experience level that shows it (the `data-level` tags that come from
 * CONTROL_LEVELS). Controls outside the panel (toolbar, legend, view cluster, metrics) are listed from
 * CONTROL_LEVELS with a one-line description kept in DISPLAY below; a control missing from DISPLAY makes
 * the generator throw, so adding a control to the table forces its documentation.
 *
 * Run `npm run docs:settings` (in web/) to rewrite the page. tests/settingsDoc.test.ts fails when the
 * committed page is out of date.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PROFILES, PROFILE_GROUPS, defaultParams } from '../src/sim/presets';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { sliderInfo } from '../src/ui/dom';
import { CONTROL_LEVELS, LEVELS, type Level, rank } from '../src/ui/levels';
import { PLANS, PLAN_NAMES, shownInPlan } from '../src/ui/plans';
import { setUnits } from '../src/ui/units';

/** Where the page is written, relative to web/ (the directory the tests and npm scripts run in). */
export const SETTINGS_PAGE = '../docs/reference/settings.md';

/** One line each for the controls that live outside the plan panel's own sliders, toggles and selects (panels, the toolbar, the view cluster and the metrics). */
const OUTSIDE = /^(metrics\.|view$|view\.|epoch$|mapColors|layers|legend|note\.|step\.)/;
const DISPLAY: Record<string, string> = {
  'note.level': 'A note above the scenarios that says when the plan on the map uses settings the current level hides.',
  'step.1': 'Step 1 panel: the repair domains.',
  'step.2': 'Step 2 panel: preservation and reservation.',
  'step.3': 'Step 3 panel: centers.',
  'step.4': 'Step 4 panel: transit.',
  'step.5': 'Step 5 panel: targets and form.',
  'step.6': 'Step 6 panel: managed retreat and mitigation.',
  'step.7': 'Step 7 panel: the sector map.',
  'metrics.hero': 'The headline population, with the change from today.',
  'metrics.homes': 'Homes, today and after the plan.',
  'metrics.jobs': 'Jobs, today and after the plan.',
  'metrics.greenHa': 'Green space, in hectares or acres.',
  'metrics.greenPerResident': 'Green space per resident.',
  'metrics.densityDuAc': 'Residential density, homes per acre.',
  'metrics.imperviousShare': 'Share of the city covered by hard surfaces.',
  'metrics.developedHa': 'Land in urban use.',
  'metrics.jobsPerHome': 'Jobs per home.',
  'metrics.access': 'The "near a ..." meters: residents near a bus stop and near green space (and, from Intermediate, within a 5-minute walk of a center).',
  'metrics.transitShare': 'Residents near a bus stop.',
  'metrics.frequentShare': 'Residents within a 5-minute walk of a line that runs every 20 minutes or better today.',
  'metrics.nearGreenShare': 'Residents near a park or green space.',
  'metrics.walkShedShare': 'Residents within a 5-minute walk of a center.',
  'metrics.fifteen': 'The 15-minute city headline: the share of residents who reach all six everyday functions within the chosen time, shown with the overlay off too.',
  'metrics.fifteenMore': 'The 15-minute city detail: each function, and the land of homes that lacks it.',
  'metrics.transitLine': 'The transit summary line for the active network.',
  'metrics.network': 'The table that compares the three transit network designs.',
  'metrics.streets': 'The street-pattern table (clean slate and growth).',
  'metrics.street': 'The street-space overlay\u2019s table: the benefits and, next to them, the costs. Shown only while the overlay is on.',
  'metrics.risks': 'Residents exposed to flood, wildfire, nuisances and noise.',
  'metrics.water': 'The Water group: design-storm runoff, storm storage and residents on flow paths (water-led overlay only).',
  'metrics.retreated': 'Residents who relocate by managed retreat.',
  'metrics.relocated': 'The relocation provocation\u2019s numbers: land freed, residents no longer exposed, jobs at the relocated sites and centers placed on the freed land. Shown only while a facility is relocated.',
  'metrics.who': 'Who the retreats move: the renter share, rent burden and median-income band of the residents moved and of those left exposed, next to the whole city (block-group estimates, shown when the bundle has them).',
  'metrics.rightsize': 'The right-sizing overlay\u2019s numbers: cells by tier, residents moved, land freed by use, and street and service area that could be decommissioned.',
  'metrics.compare': 'The retreat-versus-mitigation comparison table.',
  'metrics.footnote': 'The footnote on how the numbers are estimated.',
  epoch: 'The Today / Repaired switch above the map.',
  mapColors: 'The Map colors menu: transect zones, sector map, where growth goes, repair domains, penalty, suitability, siting score, hazards, street space (overlay), the water-led overlay\u2019s blue-green network, or terrain only.',
  layers: 'The Layers menu: FEMA flood zones, setback buffers, parks, streets, street names, 5-minute walk sheds, view corridors and the transit network.',
  legend: 'The legend panel, which explains the colors the map is showing.',
  view: 'The view panel: rotate, north, plan view and reset.',
  'view.tilt': 'The Tilt slider in the view panel.',
  'view.relief': 'The Terrain relief slider in the view panel.',
};

const NAMES: Record<Level, string> = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' };

const esc = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\$/g, '\\$').replace(/</g, '&lt;');

interface Row { name: string; range: string; dflt: string; level: Level; plan: string; effect: string }

/** The level that shows an element: the highest level any ancestor (or the element) requires. */
function levelOf(e: Element): Level {
  let best: Level = 'beginner';
  for (let n: Element | null = e; n; n = n.parentElement) {
    const need = (n as HTMLElement).dataset?.level as Level | undefined;
    if (need && rank(need) > rank(best)) best = need;
  }
  return best;
}

/** The plans a control acts in, from its `data-plans` tags (and its ancestors'). */
function planOf(e: Element): string {
  const on = PLANS.filter((pl) => shownInPlan(e, pl));
  return on.length === PLANS.length ? 'All' : on.map((pl) => PLAN_NAMES[pl]).join(', ');
}

/** The explanation behind a control's "i" button, without its source citation. */
function helpOf(host: Element | null): string {
  const ex = host?.querySelector(':scope > .explain, .explain');
  if (!ex) return '';
  const copy = ex.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.source, .h-beginner').forEach((s) => s.remove());
  return esc(copy.textContent ?? '');
}

/** The feature heading a control sits under ("Floodplains (FEMA)"), to tell the many "Weight" sliders apart. */
function featureOf(e: Element): string {
  const f = e.closest('.feature');
  const name = f?.querySelector(':scope > .feature-name');
  if (!name) return '';
  const copy = name.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('button').forEach((b) => b.remove());
  return (copy.textContent ?? '').trim();
}

function walk(root: Element, rows: Row[]): void {
  for (const node of [...root.children]) {
    const e = node as HTMLElement;
    if (e.classList.contains('slider')) {
      const info = sliderInfo.get(e);
      if (!info) continue;
      const label = e.querySelector('label')?.textContent ?? '';
      const feat = featureOf(e);
      rows.push({
        name: feat && !label.toLowerCase().includes(feat.toLowerCase().slice(0, 6)) ? `${feat}: ${label}` : label,
        range: `${info.format(info.min)} to ${info.format(info.max)} (step ${info.step})`,
        dflt: e.querySelector('output')?.textContent ?? '',
        level: levelOf(e), plan: planOf(e), effect: helpOf(e),
      });
    } else if (e.classList.contains('toggle-row') || (e.tagName === 'LABEL' && e.classList.contains('toggle'))) {
      const box = e.tagName === 'LABEL' ? e : e.querySelector('label.toggle')!;
      const input = box.querySelector('input')!;
      const feat = featureOf(e);
      const text = (box.textContent ?? '').trim();
      rows.push({
        name: feat && feat !== text ? `${feat}: ${text}` : text, range: 'On or off', dflt: input.checked ? 'On' : 'Off',
        level: levelOf(e), plan: planOf(e), effect: helpOf(e),
      });
    } else if (e.tagName === 'SELECT' || (e.classList.contains('segmented') && e.getAttribute('role') === 'radiogroup')) {
      const label = e.getAttribute('aria-label') ?? '';
      let options: string[], dflt: string;
      if (e.tagName === 'SELECT') {
        const sel = e as unknown as HTMLSelectElement;
        const opts = [...sel.options];
        options = opts.map((o) => o.textContent ?? '');
        dflt = opts.find((o) => o.value === sel.value)?.textContent ?? '';
        if (label === 'Scenario') { options = ['One of the ten scenarios'] ; }
      } else {
        const buttons = [...e.querySelectorAll('button')];
        options = buttons.map((b) => b.textContent ?? '');
        dflt = buttons.find((b) => b.classList.contains('on'))?.textContent ?? '';
      }
      // The explanation sits in the field head just before the control.
      let help = '';
      for (let p = e.previousElementSibling; p && !help; p = p.previousElementSibling) if (p.classList.contains('field-head')) help = helpOf(p);
      const feat = featureOf(e);
      rows.push({
        name: feat && feat !== label ? `${feat}: ${label}` : label, range: options.join(', '), dflt,
        level: levelOf(e), plan: planOf(e), effect: help,
      });
    } else if (e.classList.contains('scenario-cards')) {
      rows.push({
        name: 'Scenario cards', range: [...e.querySelectorAll('.scenario-card')].map((c) => c.querySelector('.card-title')?.textContent ?? '').join(', '),
        dflt: 'Courtyard city', level: levelOf(e), plan: 'All', effect: 'Three plain-language ways to repair the city. Each card is one of the ten repair profiles.',
      });
    } else walk(e, rows);
  }
}

function manifestOfBoulder(): Manifest {
  return JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/boulder/manifest.json'), 'utf8')) as Manifest;
}

function table(rows: Row[]): string {
  const out = ['| Setting | Range | Default | Level | Applies to | What it does |', '|---|---|---|---|---|---|'];
  for (const r of rows)
    out.push(`| ${esc(r.name)} | ${esc(r.range)} | ${esc(r.dflt)} | ${NAMES[r.level]} | ${r.plan} | ${r.effect} |`);
  return out.join('\n');
}

function scalarsOf(p: (typeof PROFILES)[string]): string {
  const s = p.scalars;
  return `intensity ${s.intensity}, green ${s.green}, transit ${s.transit}, streets ${s.streetConversion}, terrain ${s.terrainSensitivity}`;
}

function tweakOf(p: (typeof PROFILES)[string]): string {
  const t = p.tweak;
  const bits: string[] = [];
  if (t.regionalCores != null) bits.push(`${t.regionalCores} ${t.regionalCores === 1 ? 'core' : 'cores'}`);
  if (t.townCenters != null) bits.push(`${t.townCenters} ${t.townCenters === 1 ? 'town' : 'towns'}`);
  if (t.neighborhoodCenters != null) bits.push(`${t.neighborhoodCenters} neighborhoods`);
  if (t.maxStories != null) bits.push(`${t.maxStories} stories`);
  if (t.viewParks != null) bits.push(`${t.viewParks} view ${t.viewParks === 1 ? 'park' : 'parks'}`);
  if (t.retreat) bits.push(`retreat ${Object.entries(t.retreat).map(([k, v]) => `${k} ${Math.round((v as number) * 100)}%`).join(', ')}`);
  if (t.penalties) bits.push(`penalties ${Object.entries(t.penalties).map(([k, v]) => `${k} weight ${(v as { weight?: number }).weight ?? ''}${(v as { buffer?: number }).buffer != null ? `, ${(v as { buffer?: number }).buffer} m` : ''}`).join('; ')}`);
  if (t.natural) bits.push('floodways and prominences natural');
  if (t.network) bits.push(`network ${Object.entries(t.network).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (t.budget != null) bits.push(`line budget \u00d7${t.budget}`);
  return bits.join('; ');
}

/** The whole page, as text. */
export function buildSettingsDoc(): string {
  setUnits('metric');
  const manifest = manifestOfBoulder();
  const params = defaultParams(manifest.blueLine ?? null, manifest.baseline.population);
  const panel = new ControlPanel(params, manifest, () => {}, () => {});
  document.body.append(panel.root);

  const sections: { title: string; rows: Row[] }[] = [];
  for (const child of [...panel.root.children]) {
    const rows: Row[] = [];
    let title: string;
    if (child.classList.contains('scenario')) title = 'Scenario and plan';
    else if (child.classList.contains('overlays-section')) title = 'Overlays';
    else {
      const num = child.querySelector('.step-num')?.textContent ?? '';
      title = num === '+' ? (child.querySelector('.step-title')?.textContent ?? '') : `Step ${num}: ${child.querySelector('.step-title')?.textContent ?? ''}`;
    }
    walk(child, rows);
    if (rows.length) sections.push({ title, rows });
  }
  document.body.innerHTML = '';

  const lines: string[] = [];
  lines.push('<!-- Generated by `npm run docs:settings` in web/ from the control panel, help text and CONTROL_LEVELS. Do not edit by hand. -->', '');
  lines.push('# Settings reference', '');
  lines.push(
    'Every setting in the plan panel, with its range, its default, the lowest [experience level](../howto/levels-and-tours.md) that shows it, ' +
    'which plans it applies to, and what it does. This page is generated from the app\u2019s own control definitions, so it matches the code. ' +
    'Ranges are shown in metric units; the app can switch to US customary units, which changes labels and steps but never the plan. ' +
    'A level only hides controls: every setting keeps its value when its control is hidden.', '');
  lines.push(
    `Defaults are those of ${manifest.name} with the Courtyard city scenario and the default plan (sprawl repair). Picking another scenario resets ` +
    'most settings to that scenario\u2019s values (see [Scenarios](#scenarios)). The growth target scales with the city: ' +
    'the slider runs from 20% to 200% of today\u2019s residents, and the default is about a quarter.', '');
  for (const s of sections) {
    lines.push(`## ${s.title}`, '', table(s.rows), '');
  }

  lines.push('## Scenarios', '');
  lines.push('Each scenario (repair profile) sets the five scalars below and a few other settings; everything it does not name returns to the defaults. ' +
    'The three Beginner cards are Courtyard city, Transit corridors and Safe ground.', '');
  lines.push('| Scenario | Group | Aim | Scalars | Other settings |', '|---|---|---|---|---|');
  for (const g of PROFILE_GROUPS)
    for (const p of Object.values(PROFILES).filter((x) => x.group === g))
      lines.push(`| ${esc(p.label)} | ${g.replace('&', 'and')} | ${esc(p.goal)} | ${esc(scalarsOf(p))} | ${esc(tweakOf(p))} |`);
  lines.push('');

  lines.push('## Display, panels and readouts', '');
  lines.push('These controls and readouts sit outside the plan panel’s sliders and switches: step panels, the toolbar, the legend, the view panel and the metrics. The level is the lowest one that shows the control.', '');
  lines.push('| Control | Level | What it is |', '|---|---|---|');
  for (const [id, level] of Object.entries(CONTROL_LEVELS).filter(([id]) => OUTSIDE.test(id))) {
    const text = DISPLAY[id];
    if (!text) throw new Error(`Add a description for "${id}" to DISPLAY in web/scripts/settingsDoc.ts`);
    lines.push(`| \`${id}\` | ${NAMES[level as Level]} | ${esc(text)} |`);
  }
  lines.push('');

  lines.push('## What each level shows', '');
  for (const l of LEVELS) {
    const ids = Object.entries(CONTROL_LEVELS).filter(([, lv]) => lv === l).map(([id]) => `\`${id}\``);
    lines.push(`**${NAMES[l]}** adds ${ids.length} entries: ${ids.join(', ')}.`, '');
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}
