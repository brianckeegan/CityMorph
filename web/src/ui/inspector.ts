import type { CityBundle } from '../data/load';
import { UNREACHABLE } from '../sim/model';
import { DOMAIN_LABELS, SECTOR_LABELS, ZONE_LABELS } from '../scene/palette';
import {
  FLAG_FIRE, FLAG_FLOOD, FLAG_NATURAL, FLAG_NO_HOMES, FLAG_NUISANCE, FLAG_RETREAT, FLAG_VIEW_CAPPED, FLAG_VIEW_PARK,
  type SimResult,
} from '../types';
import { el, fmt } from './dom';

/** Hover card describing one 100 m cell: what it is, what protects it, what changes. */
export class Inspector {
  readonly root = el('div', { class: 'inspector', role: 'status' });

  constructor(private city: CityBundle) {
    this.hide();
  }

  hide(): void {
    this.root.style.display = 'none';
  }

  show(i: number, r: SimResult, sx: number, sy: number, popScale = 1): void {
    const f = this.city.cells.fields;
    if (i < 0 || f.city[i] < 0.5) return this.hide();
    const rows: [string, string][] = [];
    rows.push(['Today', `${DOMAIN_LABELS[r.domain[i]] ?? '\u2014'}`]);
    rows.push(['Residents', `${fmt.int(f.pop0[i] * popScale)} \u2192 ${fmt.int(r.residents[i])}`]);
    rows.push(['Elevation', `${fmt.int(f.elev[i])} m \u00b7 slope ${f.slope[i].toFixed(0)}\u00b0`]);
    const flood = f.flood_fw[i] > 0.05 ? 'floodway' : f.flood_100[i] > 0.05 ? '100-yr' : f.flood_500[i] > 0.05 ? '500-yr' : null;
    if (flood) rows.push(['Flood zone', flood]);
    if (f.d_stream_min[i] < 150) rows.push(['Creek', `${fmt.int(f.d_stream_min[i])} m away`]);
    if (f.tpi[i] > 6) rows.push(['Prominence', `${f.tpi[i].toFixed(0)} m above surroundings`]);
    if (f.view_cap[i] < 900) rows.push(['View corridor', `max ${Math.max(0, f.view_cap[i]).toFixed(0)} m tall`]);
    rows.push(['Penalty', fmt.pct(r.penalty[i])]);
    if (r.siting[i] > 0) rows.push(['Siting score', fmt.pct(r.siting[i])]);
    let best = UNREACHABLE, bestName = '';
    for (const c of r.centers) {
      const d = r.centerDist[c.index * this.city.cells.n + i];
      if (d < best) { best = d; bestName = c.name; }
    }
    if (best < UNREACHABLE) rows.push(['Nearest center', `${bestName}, ${fmt.int(best)} m walk`]);
    const flags: string[] = [];
    if (r.flags[i] & FLAG_NATURAL) flags.push('Natural by default (T1): floodway or prominence');
    if (r.flags[i] & FLAG_VIEW_PARK) flags.push('New public view park');
    if (r.flags[i] & FLAG_RETREAT) {
      const why = [[FLAG_FLOOD, 'flood'], [FLAG_FIRE, 'wildfire'], [FLAG_NUISANCE, 'nuisance']] as const;
      const reasons = why.filter(([b]) => r.flags[i] & b).map(([, w]) => w).join(', ');
      flags.push(`Managed retreat from ${reasons} (development rights transferred to the centers)`);
    }
    if (r.flags[i] & FLAG_NO_HOMES) {
      flags.push(r.flags[i] & FLAG_NUISANCE
        ? 'Nuisance buffer: jobs may grow here, homes may not'
        : 'Hazard land under managed retreat: no new homes');
    }
    if (r.flags[i] & FLAG_VIEW_CAPPED) flags.push('Height held down by view corridor');
    this.root.replaceChildren(
      el('div', { class: 'insp-head' },
        el('span', { class: 'insp-zone' }, ZONE_LABELS[r.zone[i]] ?? ''),
        el('span', { class: 'insp-sector' }, SECTOR_LABELS[r.sector[i]] ?? '')),
      ...(r.newFloor[i] > 0
        ? [el('div', { class: 'insp-change' }, `+${fmt.int(r.newFloor[i])} m\u00b2 new floor area, up to ${r.stories[i]} stories`)]
        : []),
      el('dl', {}, ...rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      ...flags.map((t) => el('div', { class: 'insp-flag' }, t)),
    );
    this.root.style.display = 'block';
    const w = 280;
    const x = sx + 18 + w > window.innerWidth ? sx - w - 18 : sx + 18;
    this.root.style.transform = `translate(${x}px, ${Math.max(8, sy - 20)}px)`;
  }
}
