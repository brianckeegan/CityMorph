import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { loadCity } from '../../analysis/sensitivity/lib/load';
import { defaultParams } from '../src/sim/presets';
import { runSimulation } from '../src/sim/model';
import type { Params } from '../src/types';

const sig = (r: any) => `placed=${Math.round(r.placedResidents)} short=${Math.round(r.shortfall)} dev=${r.proposed.developedHa?.toFixed?.(1)} homes=${Math.round(r.proposed.homes)} z=${r.zone.reduce((a: number, v: number, i: number) => (a + v * ((i % 7) + 1)) % 1e9, 0)}`;
it('probe', () => {
  const out: string[] = [];
  for (const slug of ['boulder', 'tempe', 'madison']) {
    const d = loadCity(slug);
    const f = d.fields.noise_av;
    if (f) {
      const h = new Map<number, number>();
      for (let i = 0; i < d.n; i++) if (d.fields.city[i] >= 0.5) { const v = Math.round(f[i]); h.set(v, (h.get(v) ?? 0) + 1); }
      out.push(slug + ' noise values: ' + [...h.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}:${v}`).join(' '));
    } else out.push(slug + ' no noise field');
  }
  const d = loadCity('boulder');
  const base = defaultParams(d.manifest.blueLine ?? 0, d.manifest.baseline.population);
  for (const plan of ['repair', 'clean', 'growth'] as const)
    for (const tgt of [30000, 120000]) for (const inten of [0.3, 0.6, 0.9, 1.1, 1.25, 1.4, 1.6]) {
      const p = structuredClone(base); p.plan = plan; p.profile.intensity = inten; p.targetResidents = tgt;
      out.push(`${plan} target=${tgt} intensity=${inten} ${sig(runSimulation(d, p))}`);
    }
  writeFileSync('/tmp/claude-0/s/837932175234/scratchpad/probe2.txt', out.join('\n'));
}, 600000);
