import type { Metrics, SimResult } from '../types';
import { el, fmt } from './dom';
import { cleanFitNote } from './fit';

type Better = 'up' | 'down' | 'neutral';

interface TileSpec {
  key: keyof Metrics;
  label: string;
  format: (v: number) => string;
  better: Better;
  deltaFormat?: (d: number) => string;
  note?: string;
}

const compact = (v: number) =>
  Math.abs(v) >= 10_000 ? `${(v / 1000).toFixed(Math.abs(v) >= 100_000 ? 0 : 1)}K` : fmt.int(v);

const TILES: TileSpec[] = [
  { key: 'homes', label: 'Homes', format: compact, better: 'up', deltaFormat: (d) => fmt.signed(d) },
  { key: 'jobs', label: 'Jobs (est.)', format: compact, better: 'up', deltaFormat: (d) => fmt.signed(d) },
  { key: 'greenHa', label: 'Green & open space', format: (v) => `${fmt.int(v)} ha`, better: 'up',
    deltaFormat: (d) => `${fmt.signed(d)} ha` },
  { key: 'greenPerResident', label: 'Green per resident', format: (v) => `${fmt.int(v)} m\u00b2`, better: 'up',
    deltaFormat: (d) => `${fmt.signed(d)} m\u00b2`, note: 'Falls as population grows even when green space is added.' },
  { key: 'densityDuAc', label: 'Homes per acre', format: (v) => v.toFixed(1), better: 'up',
    deltaFormat: (d) => `${d >= 0 ? '+' : '\u2212'}${Math.abs(d).toFixed(1)}`, note: 'Gross, over developable land.' },
  { key: 'imperviousShare', label: 'Impervious cover', format: fmt.pct, better: 'down',
    deltaFormat: (d) => `${d >= 0 ? '+' : '\u2212'}${Math.abs(d * 100).toFixed(1)} pts` },
  { key: 'developedHa', label: 'Developed land', format: (v) => `${fmt.int(v)} ha`, better: 'down',
    deltaFormat: (d) => `${fmt.signed(d)} ha`, note: 'Hectares in urban use: the city\u2019s footprint. Less land for the same people means less sprawl.' },
  { key: 'jobsPerHome', label: 'Jobs per home', format: (v) => v.toFixed(2), better: 'neutral',
    deltaFormat: (d) => `${d >= 0 ? '+' : '\u2212'}${Math.abs(d).toFixed(2)}`,
    note: 'About 1.5 is a balanced community; far above means in-commuting, far below a bedroom suburb.' },
];

const METERS: { key: keyof Metrics; label: string; hint: string }[] = [
  { key: 'walkShedShare', label: '5-minute walk to a center', hint: 'Residents within 400 m on the street network of a chosen center.' },
  { key: 'transitShare', label: 'Near a bus stop', hint: 'Residents within 400 m of a stop.' },
  { key: 'nearGreenShare', label: 'Near green space', hint: 'Residents within 400 m of a park or open space.' },
];

const RISKS: { key: keyof Metrics; label: string; format: (v: number) => string; better: Better }[] = [
  { key: 'floodResidents', label: 'Residents in 100-yr floodplain', format: fmt.int, better: 'down' },
  { key: 'fireResidents', label: 'Residents on wildfire-exposed land', format: fmt.int, better: 'down' },
  { key: 'nuisanceResidents', label: 'Residents near nuisances', format: fmt.int, better: 'down' },
  { key: 'bufferFloorArea', label: 'New floor area in creek & lake setbacks', format: (v) => `${fmt.int(v)} m\u00b2`, better: 'down' },
  { key: 'viewConflicts', label: 'Cells breaking a view corridor', format: fmt.int, better: 'down' },
  { key: 'hilltopHomes', label: 'Homes on prominences', format: fmt.int, better: 'down' },
];

/** Right-hand metrics panel: hero population, stat tiles, access meters, risk table. */
export class MetricsPanel {
  readonly root: HTMLElement;
  private hero = el('div', { class: 'hero-value' });
  private heroDelta = el('div', { class: 'hero-delta' });
  private tiles = el('div', { class: 'tiles' });
  private meters = el('div', { class: 'meters' });
  private risks = el('table', { class: 'risks' });
  private transit = el('div', { class: 'transit-line' });
  private status = el('div', { class: 'run-status' });
  private title = el('div', { class: 'panel-title' }, 'Proposed vs. today');

  constructor(private baselineNote: string) {
    this.root = el('aside', { class: 'panel metrics', 'aria-live': 'polite' },
      this.title,
      el('div', { class: 'hero' }, el('div', { class: 'hero-label' }, 'Population'), this.hero, this.heroDelta),
      this.tiles,
      el('div', { class: 'section-label' }, 'Access'),
      this.meters,
      this.transit,
      el('div', { class: 'section-label' }, 'Hazard & landscape exposure'),
      this.risks,
      el('p', { class: 'footnote' }, this.baselineNote),
      this.status,
    );
  }

  update(r: SimResult): void {
    const b = r.baseline, p = r.proposed;
    this.title.textContent = r.plan === 'clean' ? 'Clean slate vs. today' : 'Repaired vs. today';
    this.hero.textContent = fmt.int(p.population);
    this.heroDelta.replaceChildren(
      delta(p.population - b.population, 'up', fmt.signed),
      el('span', { class: 'muted' }, ` from ${fmt.int(b.population)} today`),
    );

    this.tiles.replaceChildren(...TILES.map((t) => el('div', { class: 'tile', title: t.note ?? '' },
      el('div', { class: 'tile-label' }, t.label),
      el('div', { class: 'tile-value' }, t.format(p[t.key])),
      delta(p[t.key] - b[t.key], t.better, t.deltaFormat ?? fmt.signed),
    )));

    this.meters.replaceChildren(...METERS.map((m) => {
      const before = b[m.key], after = p[m.key];
      const bar = el('div', { class: 'meter-track' },
        el('div', { class: 'meter-fill', style: `width:${(after * 100).toFixed(1)}%` }),
        el('div', { class: 'meter-tick', style: `left:${(before * 100).toFixed(1)}%`, title: `Today: ${fmt.pct(before)}` }));
      return el('div', { class: 'meter', title: m.hint },
        el('div', { class: 'meter-head' }, el('span', {}, m.label),
          el('span', { class: 'meter-val' }, fmt.pct(after), el('span', { class: 'muted' }, ` (${fmt.pct(before)})`))),
        bar);
    }));

    const n = r.centers.length;
    this.transit.textContent = n
      ? `${p.transitSupportiveCenters} of ${n} centers reach 15 homes/acre, enough for frequent bus (${b.transitSupportiveCenters} today).`
      : 'No centers chosen.';

    this.risks.replaceChildren(
      el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Today'), el('th', {}, 'Proposed'))),
      el('tbody', {}, ...RISKS.map((k) => el('tr', {},
        el('th', { scope: 'row' }, k.label),
        el('td', {}, k.format(b[k.key])),
        el('td', {}, k.format(p[k.key]), ' ', deltaIcon(p[k.key] - b[k.key], k.better)),
      ))),
    );
    const fit = cleanFitNote(r);
    this.status.textContent = r.shortfall > 1
      ? `Capacity ran out: ${fmt.int(r.shortfall)} residents unplaced \u00b7 ${r.ms.toFixed(0)} ms`
      : fit ? `${fit} \u00b7 ${r.ms.toFixed(0)} ms` : `Model run ${r.ms.toFixed(0)} ms`;
    this.status.classList.toggle('warn', r.shortfall > 1);
  }
}

function direction(d: number, better: Better): 'good' | 'bad' | 'flat' {
  if (Math.abs(d) < 1e-6 || better === 'neutral') return 'flat';
  return (d > 0) === (better === 'up') ? 'good' : 'bad';
}

function delta(d: number, better: Better, f: (v: number) => string): HTMLElement {
  // A change too small to show in the tile's own format is no change ("-0" reads as a loss).
  if (!/[1-9]/.test(f(d))) return el('div', { class: 'delta flat' }, 'same as today');
  const dir = direction(d, better);
  const arrow = Math.abs(d) < 1e-6 ? '\u2013' : d > 0 ? '\u25b2' : '\u25bc';
  const word = dir === 'good' ? 'better' : dir === 'bad' ? 'worse' : 'no change';
  return el('div', { class: `delta ${dir}`, title: word },
    el('span', { class: 'delta-icon', 'aria-hidden': 'true' }, arrow), `${f(d)}`,
    el('span', { class: 'sr-only' }, ` (${word})`));
}

function deltaIcon(d: number, better: Better): HTMLElement {
  const dir = direction(d, better);
  if (dir === 'flat') return el('span', { class: 'delta flat' }, '');
  return el('span', { class: `delta ${dir}`, title: dir === 'good' ? 'better' : 'worse' },
    el('span', { class: 'delta-icon' }, d > 0 ? '\u25b2' : '\u25bc'),
    el('span', { class: 'sr-only' }, dir === 'good' ? 'better' : 'worse'));
}
