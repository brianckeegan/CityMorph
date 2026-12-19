import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { loadCity } from '../../analysis/sensitivity/lib/load';
import { PROFILES, applyProfile, defaultParams } from '../src/sim/presets';
import { runSimulation } from '../src/sim/model';

const hash = (a: ArrayLike<number>) => { let h = 0; for (let i = 0; i < a.length; i++) h = (h * 31 + Math.round(a[i] * 1000)) | 0; return h; };
it('baseline', () => {
  const out: Record<string, unknown> = {};
  for (const slug of ['boulder', 'tempe']) {
    const d = loadCity(slug);
    const pop = d.manifest.baseline.population;
    for (const key of ['default', ...Object.keys(PROFILES)]) {
      if (slug === 'tempe' && key !== 'default') continue;
      for (const plan of ['repair', 'clean', 'growth'] as const) {
        let p = defaultParams(d.manifest.blueLine, pop);
        if (key !== 'default') p = applyProfile(p, key, pop);
        p.plan = plan;
        const r = runSimulation(d, p);
        out[`${slug}/${key}/${plan}`] = { proposed: r.proposed, placed: r.placedResidents, zone: hash(r.zone), sector: hash(r.sector) };
      }
    }
  }
  writeFileSync(process.env.OUT!, JSON.stringify(out));
}, 900000);
