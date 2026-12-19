/**
 * Writes the inventory of user-facing settings (results/inventory.csv and out/inventory.json) from
 * lib/inventory.ts, which web/tests/sensitivityInventory.test.ts keeps in step with controls.ts.
 *   npx tsx analysis/sensitivity/inventory.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CITIES, OUT, baseParams } from './lib/common';
import { SETTINGS, defaultOf } from './lib/inventory';
import { loadCity } from './lib/load';

const HERE = dirname(fileURLToPath(import.meta.url));
const rows: Record<string, unknown>[] = [];
const cities = CITIES.map((c) => ({ c, d: loadCity(c) }));
for (const s of SETTINGS) {
  const defaults: Record<string, unknown> = {};
  const exists: Record<string, boolean> = {};
  for (const { c, d } of cities) {
    const pop = d.manifest.baseline.population;
    defaults[c] = defaultOf(s, baseParams(d, 'repair', 'optimistic_courtyard_city'), pop);
    exists[c] = !s.needs || s.needs(d);
  }
  rows.push({
    id: s.id, label: s.label, panel: s.panel, kind: s.kind, min: s.min ?? '', max: s.max ?? '', step: s.step ?? '',
    levels: s.levels ? s.levels.join('|') : '', beyond: (s.beyond ?? []).join('|'), plans: s.plans.join('|'), hidden_in_ui: (s.hiddenIn ?? []).join('|'),
    has_control: s.hidden ? 0 : 1, layer: s.layer ?? 'land', context: s.contextNote ?? '',
    default: defaults.boulder, default_tempe: defaults.tempe, default_madison: defaults.madison,
    cities: Object.entries(exists).filter(([, v]) => v).map(([k]) => k).join('|'),
  });
}
mkdirSync(join(HERE, 'results'), { recursive: true });
mkdirSync(OUT, { recursive: true });
const cols = Object.keys(rows[0]);
const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
writeFileSync(join(HERE, 'results', 'inventory.csv'), [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n');
writeFileSync(join(OUT, 'inventory.json'), JSON.stringify(rows));
console.log(`${rows.length} settings written`);
