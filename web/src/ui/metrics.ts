import { GENERATOR_COLORS, GENERATOR_LABELS } from '../scene/palette';
import { GENERATORS, type Generator, type TransitMetrics, type TransitNetwork } from '../sim/transport';
import type { Metrics, SimResult } from '../types';
import { attachTip, el, explainBlock, fmt, infoButton } from './dom';
import { traceBlock } from './trace';
import { onUnits, perLand, perRoad } from './units';
import { HELP, type HelpKey } from './help';
import { planFitNote, retreatedLine } from './fit';
import type { CompareColumn, CompareFigures, FloodComparison } from '../sim/compare';
import { MEASURE_LABELS } from '../sim/mitigate';
import { type ControlId, lv, tour } from './levels';
import { accessBlock } from './accessMetrics';
import { whoBlock } from './whoRetreats';

type Better = 'up' | 'down' | 'neutral';

/** The figures every result has (the water-led overlay's three are optional, and have their own table below). */
type MetricKey = { [K in keyof Metrics]-?: undefined extends Metrics[K] ? never : K }[keyof Metrics];

interface TileSpec {
  key: MetricKey & HelpKey;
  label: string;
  format: (v: number) => string;
  better: Better;
  deltaFormat?: (d: number) => string;
}

const compact = (v: number) =>
  Math.abs(v) >= 10_000 ? `${(v / 1000).toFixed(Math.abs(v) >= 100_000 ? 0 : 1)}K` : fmt.int(v);

const TILES: TileSpec[] = [
  { key: 'homes', label: 'Homes', format: compact, better: 'up', deltaFormat: (d) => fmt.signed(d) },
  { key: 'jobs', label: 'Jobs (est.)', format: compact, better: 'up', deltaFormat: (d) => fmt.signed(d) },
  { key: 'greenHa', label: 'Green & open space', format: (v) => fmt.area(v), better: 'up',
    deltaFormat: (d) => fmt.area(d, true) },
  { key: 'greenPerResident', label: 'Green per resident', format: (v) => fmt.floor(v), better: 'up',
    deltaFormat: (d) => fmt.floor(d, true) },
  { key: 'densityDuAc', label: 'Homes per acre', format: (v) => v.toFixed(1), better: 'up',
    deltaFormat: (d) => `${d >= 0 ? '+' : '\u2212'}${Math.abs(d).toFixed(1)}` },
  { key: 'imperviousShare', label: 'Impervious cover', format: fmt.pct, better: 'down',
    deltaFormat: (d) => `${d >= 0 ? '+' : '\u2212'}${Math.abs(d * 100).toFixed(1)} pts` },
  { key: 'developedHa', label: 'Developed land', format: (v) => fmt.area(v), better: 'down',
    deltaFormat: (d) => fmt.area(d, true) },
  { key: 'jobsPerHome', label: 'Jobs per home', format: (v) => v.toFixed(2), better: 'neutral',
    deltaFormat: (d) => `${d >= 0 ? '+' : '\u2212'}${Math.abs(d).toFixed(2)}` },
];

const METERS: { key: (MetricKey & HelpKey) | 'frequentShare'; label: string }[] = [
  { key: 'walkShedShare', label: '5-minute walk to a center' },
  { key: 'transitShare', label: 'Near a bus stop' },
  // Only for a bundle with today's frequent transit (#159): the metric is absent otherwise.
  { key: 'frequentShare', label: 'Near today\u2019s frequent transit' },
  { key: 'nearGreenShare', label: 'Near green space' },
];

/** Flood mitigation rows show only while the Step 6 measures remove land from the floodplain. */
const mitigating = (p: Metrics) => p.mitigatedHa > 0 || p.leveeAgainResidents > 0 || p.mitigationCost > 0;

const RISKS: { key: MetricKey & HelpKey; label: string; format: (v: number) => string; better: Better; when?: (p: Metrics) => boolean }[] = [
  { key: 'floodResidents', label: 'Residents in 100-yr floodplain', format: fmt.int, better: 'down' },
  { key: 'floodResidentsBefore', label: 'Before mitigation: in 100-yr floodplain', format: fmt.int, better: 'down', when: mitigating },
  { key: 'mitigatedResidents', label: 'Residents on mitigated land (residual risk)', format: fmt.int, better: 'down', when: mitigating },
  { key: 'mitigatedProtected', label: 'Residents protected (left the 100-yr floodplain)', format: fmt.int, better: 'up', when: mitigating },
  { key: 'fillExposedResidents', label: 'Residents newly exposed (displaced by fill)', format: fmt.int, better: 'down', when: (p) => p.fillM3 > 0 },
  { key: 'fillExposedHa', label: 'Land pushed into the 100-yr floodplain by fill', format: (v) => fmt.area(v), better: 'down', when: (p) => p.fillM3 > 0 },
  { key: 'mitigatedNewHomes', label: 'New homes on mitigated land', format: fmt.int, better: 'down', when: mitigating },
  { key: 'mitigatedHa', label: 'Land mitigated', format: (v) => fmt.area(v), better: 'neutral', when: mitigating },
  { key: 'mitigationAchieved', label: 'Reduction achieved (of the amount asked)', format: fmt.pct, better: 'up', when: (p) => p.mitigationCost > 0 },
  { key: 'detentionHa', label: 'Land given to detention basins', format: (v) => fmt.area(v), better: 'neutral', when: (p) => p.detentionHa > 0 },
  { key: 'greenwayHa', label: 'Greenway gained (stream restoration)', format: (v) => fmt.area(v), better: 'up', when: (p) => p.greenwayHa > 0 },
  { key: 'fillM3', label: 'Fill placed', format: (v) => fmt.volume(v), better: 'neutral', when: (p) => p.fillM3 > 0 },
  { key: 'mitigationCost', label: 'Mitigation cost index (points, indicative)', format: fmt.int, better: 'down', when: (p) => p.mitigationCost > 0 },
  { key: 'leveeAgainResidents', label: 'Residents exposed again (levee failure)', format: fmt.int, better: 'down', when: (p) => p.leveeAgainResidents > 0 },
  { key: 'fireResidents', label: 'Residents on wildfire-exposed land', format: fmt.int, better: 'down' },
  { key: 'fireBufferedResidents', label: 'Residents within the wildfire buffer', format: fmt.int, better: 'down' },
  { key: 'nuisanceResidents', label: 'Residents near nuisances', format: fmt.int, better: 'down' },
  { key: 'noiseResidents', label: 'Residents in aviation noise', format: fmt.int, better: 'down' },
  { key: 'bufferFloorArea', label: 'New floor area in creek & lake setbacks', format: (v) => fmt.floor(v), better: 'down' },
  { key: 'viewConflicts', label: 'New buildings breaking a view corridor', format: fmt.int, better: 'down' },
  { key: 'quasiNewHomes', label: 'New homes next to hospitals & emergency stations', format: fmt.int, better: 'down', when: (p) => p.quasiNewHomes > 0 || p.schoolHomes > 0 },
  { key: 'schoolHomes', label: 'Homes near a school', format: fmt.int, better: 'up', when: (p) => p.schoolHomes > 0 },
  { key: 'hilltopHomes', label: 'Homes on prominences', format: fmt.int, better: 'down' },
];

/** The Water group (issue #127): shown only while the water-led overlay is on (the figures are absent otherwise). */
const WATER: { key: 'runoffIndex' | 'stormStorageM3' | 'pluvialResidents'; label: string; format: (v: number) => string; better: Better }[] = [
  { key: 'runoffIndex', label: 'Design-storm runoff (index)', format: fmt.pct, better: 'down' },
  { key: 'stormStorageM3', label: 'Storm storage held', format: (v) => fmt.volume(v), better: 'up' },
  { key: 'pluvialResidents', label: 'Residents on flow paths and low points', format: fmt.int, better: 'down' },
];

/** Rows of the transit comparison: how each generator's network does on the same plan. */
const NET_ROWS: { key: keyof TransitMetrics; label: string; format: (v: number) => string; better: Better }[] = [
  { key: 'km', label: 'Line length', format: fmt.dist, better: 'down' },
  { key: 'stops', label: 'Stops', format: fmt.int, better: 'neutral' },
  { key: 'coverage', label: 'Residents near a stop', format: fmt.pct, better: 'up' },
  { key: 'travelMin', label: 'Center to center', format: (v) => `${v.toFixed(0)} min`, better: 'down' },
  { key: 'crosstownMin', label: 'Crosstown (hub to hub)', format: (v) => (v > 0 ? `${v.toFixed(0)} min` : '\u2013'), better: 'down' },
  { key: 'throughCore', label: 'Crosstown trips via the core', format: fmt.pct, better: 'neutral' },
  { key: 'vulnerability', label: 'Slowdown if a link fails', format: (v) => `+${(v * 100).toFixed(0)}%`, better: 'down' },
  { key: 'coreVulnerability', label: 'Slowdown if a core link fails', format: (v) => `+${(v * 100).toFixed(0)}%`, better: 'down' },
  { key: 'gini', label: 'Traffic concentration', format: (v) => v.toFixed(2), better: 'neutral' },
  { key: 'branching', label: 'Branch points', format: fmt.pct, better: 'neutral' },
];

/** Right-hand metrics panel: hero population, stat tiles, access meters, risk table. */
export class MetricsPanel {
  readonly root: HTMLElement;
  private hero = el('div', { class: 'hero-value' });
  private heroDelta = el('div', { class: 'hero-delta' });
  private tiles = el('div', { class: 'tiles' });
  private meters = el('div', { class: 'meters' });
  private fifteen = el('div', { class: 'fifteen' });
  private risks = el('table', { class: 'risks' });
  private waterHead = el('div', { class: 'section-label' }, 'Water (blue-green overlay)');
  private water = el('table', { class: 'risks water-stats' });
  private transit = el('div', { class: 'transit-line' });
  private retreated = el('p', { class: 'retreat-line' });
  private who = el('div', { class: 'who-retreats' });
  private rsHead = el('div', { class: 'section-label' }, 'Right-sizing');
  private rs = el('table', { class: 'risks right-sizing' });
  private rlHead = el('div', { class: 'section-label' }, 'Relocated facilities');
  private rl = el('table', { class: 'risks relocated' });
  private rlNote = el('p', { class: 'net-note' });
  private compare = el('div', { class: 'compare-block' });
  private lastCompare: FloodComparison | null = null;
  private network = el('div', { class: 'network' });
  private streetHead = el('div', { class: 'section-label' }, 'Street network');
  private streets = el('table', { class: 'risks street-stats' });
  private spaceHead = el('div', { class: 'section-label' }, 'Street space (overlay)');
  private space = el('table', { class: 'risks street-space' });
  /** Choose a generator from the comparison table. */
  onPickGenerator: (g: Generator) => void = () => {};
  private status = el('div', { class: 'run-status' });
  private title = el('div', { class: 'panel-title' }, 'Proposed vs. today');
  /** The title row, where the minimize button goes. */
  readonly head = el('div', { class: 'panel-head' }, this.title);

  /** The settings away from their defaults, set by the app: a figure's explanation marks them. */
  changedSettings: () => ReadonlySet<string> = () => new Set();
  /** What to add to a figure's explanation once it is opened: the data and settings behind it. */
  private trace(figure: string): () => HTMLElement | null {
    return () => (this.last ? traceBlock(figure, this.last.plan, this.changedSettings()) : null);
  }

  private last?: SimResult;
  private lastNets?: { networks: Partial<Record<Generator, TransitNetwork>>; active: Generator; stale: Set<Generator> };
  private footnote = el('p', { class: 'footnote' });

  constructor(baselineNote: string) {
    this.root = el('aside', { class: 'panel metrics', 'aria-live': 'polite' },
      lv('metrics.hero', this.head),
      lv('metrics.hero', el('div', { class: 'hero' },
        el('div', { class: 'hero-label label-with-info' }, 'Population', infoButton(HELP.population, 'Population', this.trace('metric:population'))),
        explainBlock(HELP.population), this.hero, this.heroDelta)),
      lv('metrics.hero', this.tiles),
      lv('metrics.access', el('div', { class: 'section-label' }, 'Access')),
      lv('metrics.access', this.meters),
      lv('metrics.fifteen', this.fifteen),
      lv('metrics.transitLine', this.transit),
      lv('metrics.network', el('div', { class: 'section-label' }, 'Transit network')),
      tour('transit-table', lv('metrics.network', this.network)),
      lv('metrics.streets', this.streetHead),
      lv('metrics.streets', this.streets),
      lv('metrics.street', this.spaceHead),
      lv('metrics.street', this.space),
      lv('metrics.risks', el('div', { class: 'section-label' }, 'Hazard & landscape exposure')),
      lv('metrics.risks', this.risks),
      lv('metrics.water', this.waterHead),
      lv('metrics.water', this.water),
      lv('metrics.retreated', this.retreated),
      lv('metrics.who', this.who),
      lv('metrics.rightsize', this.rsHead),
      lv('metrics.rightsize', this.rs),
      lv('metrics.relocated', this.rlHead),
      lv('metrics.relocated', this.rl),
      lv('metrics.relocated', this.rlNote),
      lv('metrics.compare', this.compare),
      lv('metrics.footnote', this.footnote),
      lv('metrics.footnote', this.status),
    );
    // Beginner's headline: the population, the homes and how many people are near a bus stop.
    tour('headline', this.root);
    this.setNote(baselineNote);
    // Redraw from the latest result so every figure, tooltip and table follows the units setting.
    onUnits(() => {
      if (this.last) this.update(this.last);
      if (this.lastNets) this.showNetworks(this.lastNets.networks, this.lastNets.active, this.lastNets.stale);
    });
  }

  setNote(text: string): void {
    this.footnote.textContent = text;
  }

  update(r: SimResult): void {
    this.last = r;
    const b = r.baseline, p = r.proposed;
    this.title.textContent = r.plan === 'clean' ? 'Clean slate vs. today' : r.plan === 'growth' ? 'Grown city vs. today' : 'Repaired vs. today';
    // Growth averaged over several runs: every figure is the mean, with the least and most it took.
    const ens = r.growth?.ensemble;
    const spread = (key: string, format: (v: number) => string): string => {
      const range = ens?.range[key];
      return range && format(range[0]) !== format(range[1]) ? `range ${format(range[0])}\u2013${format(range[1])}` : '';
    };
    this.hero.textContent = fmt.int(p.population);
    this.heroDelta.replaceChildren(
      delta(p.population - b.population, 'up', fmt.signed),
      el('span', { class: 'muted' }, ` from ${fmt.int(b.population)} today`),
      el('span', { class: 'muted' }, spread('population', fmt.int) ? ` \u00b7 ${spread('population', fmt.int)}` : ''),
    );

    this.tiles.replaceChildren(...TILES.map((t) => {
      const info = infoButton(HELP[t.key], t.label, this.trace(`metric:${t.key}`));
      const tile = el('div', { class: 'tile' },
        el('div', { class: 'tile-label label-with-info' }, t.label, info),
        el('div', { class: 'tile-value' }, t.format(p[t.key])),
        delta(p[t.key] - b[t.key], t.better, t.deltaFormat ?? fmt.signed),
        ens ? el('div', { class: 'tile-range muted' }, spread(t.key, t.format)) : '',
        explainBlock(HELP[t.key]),
      );
      attachTip(tile, HELP[t.key], info);
      return lv(`metrics.${t.key}` as ControlId, tile);
    }));

    this.meters.replaceChildren(...METERS.filter((m) => p[m.key] !== undefined).map((m) => {
      const before = b[m.key] ?? 0, after = p[m.key] ?? 0;
      const bar = el('div', { class: 'meter-track' },
        el('div', { class: 'meter-fill', style: `width:${(after * 100).toFixed(1)}%` }),
        el('div', { class: 'meter-tick', style: `left:${(before * 100).toFixed(1)}%` }));
      const info = infoButton(HELP[m.key], m.label, this.trace(`metric:${m.key}`));
      const meter = el('div', { class: 'meter' },
        el('div', { class: 'meter-head' }, el('span', { class: 'label-with-info' }, m.label, info),
          el('span', { class: 'meter-val' }, fmt.pct(after), el('span', { class: 'muted' }, ` (today ${fmt.pct(before)})`))),
        bar, explainBlock(HELP[m.key]));
      attachTip(meter, HELP[m.key], info);
      return lv(`metrics.${m.key}` as ControlId, meter);
    }));

    this.fifteen.replaceChildren(...accessBlock(r, this.trace('result:access')));

    const n = r.centers.length;
    this.transit.replaceChildren(n
      ? `${fmt.int(p.transitSupportiveCenters)} of ${n} centers reach 15 homes/acre, enough for frequent bus (${b.transitSupportiveCenters} today).`
      : 'No centers chosen.', ' ', infoButton(HELP.transitSupportive, 'transit-supportive centers', this.trace('metric:transitSupportiveCenters')));

    this.risks.replaceChildren(
      el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Today'), el('th', {}, 'Proposed'))),
      el('tbody', {}, ...RISKS.filter((k) => !k.when || k.when(p)).map((k) => {
        const info = infoButton(HELP[k.key], k.label, this.trace(`metric:${k.key}`));
        const row = el('tr', {},
          el('th', { scope: 'row' }, el('span', { class: 'label-with-info' }, k.label, info), explainBlock(HELP[k.key])),
          el('td', {}, k.format(b[k.key])),
          el('td', {}, k.format(p[k.key]), ' ', deltaIcon(p[k.key] - b[k.key], k.better)),
        );
        attachTip(row, HELP[k.key], info);
        return row;
      })),
    );
    this.paintWater(r);
    this.paintStreets(r);
    this.paintRightsize(r);
    this.paintRelocated(r);
    this.paintStreetSpace(r);
    // The retreat versus mitigation table comes from extra runs that follow this result.
    const comparing = mitigating(p) && r.plan !== 'growth';
    this.compare.hidden = !comparing;
    if (comparing && !this.lastCompare) this.compare.replaceChildren(el('div', { class: 'section-label' }, 'Retreat vs. mitigation'), el('p', { class: 'muted' }, 'Comparing\u2026'));
    else if (comparing) this.compare.classList.add('stale');
    else this.lastCompare = null;
    this.retreated.replaceChildren(retreatedLine(r), ' ', infoButton(HELP.retreated, 'retreated residents'));
    this.who.replaceChildren(...whoBlock(r));
    const fit = planFitNote(r);
    const runs = ens ? ` \u00b7 mean of ${ens.runs} runs` : '';
    this.status.textContent = fit ? `${fit} \u00b7 ${r.ms.toFixed(0)} ms${runs}` : `Model run ${r.ms.toFixed(0)} ms${runs}`;
    this.status.classList.toggle('warn', r.shortfall > 1);
  }

  /** The Water group: runoff index, storage and pluvial exposure, with today beside the plan; hidden while the overlay is off. */
  private paintWater(r: SimResult): void {
    const b = r.baseline, p = r.proposed;
    const on = p.runoffIndex !== undefined;
    this.waterHead.hidden = this.water.hidden = !on;
    if (!on) { this.water.replaceChildren(); return; }
    this.water.replaceChildren(
      el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Today'), el('th', {}, 'Proposed'))),
      el('tbody', {}, ...WATER.map((k) => {
        const info = infoButton(HELP[k.key], k.label, this.trace(`metric:${k.key}`));
        const x = b[k.key] ?? 0, y = p[k.key] ?? 0;
        const row = el('tr', {},
          el('th', { scope: 'row' }, el('span', { class: 'label-with-info' }, k.label, info), explainBlock(HELP[k.key])),
          el('td', {}, k.format(x)),
          el('td', {}, k.format(y), ' ', deltaIcon(y - x, k.better)),
        );
        attachTip(row, HELP[k.key], info);
        return row;
      })),
    );
  }

  /** The growth plan averaging several runs: the first is on the map, the rest are still running. */
  setProgress(done: number, runs: number): void {
    if (done < runs) this.status.textContent = `Showing run 1 of ${runs}; averaging (${done} of ${runs} done)\u2026`;
  }

  /** The comparison of retreat alone, the measure alone and both, from the worker's extra runs. */
  showComparison(c: FloodComparison | null): void {
    this.lastCompare = c;
    this.compare.classList.remove('stale');
    if (!c) { this.compare.hidden = true; return; }
    this.compare.hidden = false;
    const cols: { key: CompareColumn; label: string; amount?: string }[] = [
      { key: 'retreat', label: 'Retreat', amount: fmt.pct(c.share) },
      { key: 'measure', label: MEASURE_LABELS[c.measure], amount: fmt.pct(c.reduction) },
      { key: 'both', label: 'Both' },
    ];
    const rows: { label: string; help: keyof typeof HELP; value: (f: CompareFigures) => string }[] = [
      { label: 'Residents protected (net)', help: 'mitigatedProtected', value: (f) => fmt.int(f.protectedNet) },
      { label: 'Residents relocated', help: 'retreated', value: (f) => fmt.int(f.relocated) },
      { label: 'Land given up', help: 'compare.table', value: (f) => fmt.area(f.landHa) },
      { label: 'Cost index', help: 'mitigationCost', value: (f) => (f.cost === null ? '\u2013' : fmt.int(f.cost)) },
      { label: 'Residual risk (on mitigated land)', help: 'mitigatedResidents', value: (f) => fmt.int(f.residual) },
      { label: 'Still in 100-yr floodplain', help: 'floodResidents', value: (f) => fmt.int(f.stillExposed) },
    ];
    const head = el('div', { class: 'section-label label-with-info' }, 'Retreat vs. mitigation', infoButton(HELP['compare.table'], 'Retreat versus mitigation'));
    attachTip(head, HELP['compare.table']);
    this.compare.replaceChildren(
      head,
      el('table', { class: 'risks compare-table' },
        el('thead', {}, el('tr', {}, el('th', {}, ''), ...cols.map((k) => el('th', { scope: 'col' }, k.label, k.amount ? el('br') : '', k.amount ? el('span', { class: 'muted' }, k.amount) : '')))),
        el('tbody', {}, ...rows.map((row) => {
          const info = infoButton(HELP[row.help], row.label);
          const tr = el('tr', {}, el('th', { scope: 'row' }, el('span', { class: 'label-with-info' }, row.label, info), explainBlock(HELP[row.help])),
            ...cols.map((k) => el('td', {}, row.value(c.columns[k.key]))));
          attachTip(tr, HELP[row.help], info);
          return tr;
        }))),
      el('p', { class: 'net-note' }, c.shareAssumed
        ? `Flood retreat is off in Step 6, so retreat is shown at ${fmt.pct(c.share)} of residents on exposed land.`
        : 'Each column changes only flood retreat and the measure; wildfire and nuisance retreat are left out.'),
    );
  }

  /** The relocation provocation (issue #154): the land freed, the residents no longer exposed, the jobs at the sites. */
  private paintRelocated(r: SimResult): void {
    const x = r.relocated;
    this.rlHead.hidden = this.rl.hidden = this.rlNote.hidden = !x;
    if (!x) return;
    const rows: [string, string][] = [
      ['Land freed', fmt.area(x.footprintHa + x.bufferHa)],
      ['Of it, the facilities themselves', fmt.area(x.footprintHa)],
      ['Residents no longer exposed', fmt.int(x.residentsFreed)],
      ['Jobs at the relocated sites', fmt.int(x.jobs)],
      ['Centers placed on the freed land', fmt.int(x.centersOnFreed)],
    ];
    this.rl.replaceChildren(el('tbody', {}, ...rows.map(([label, value]) =>
      el('tr', {}, el('th', { scope: 'row' }, label), el('td', {}, value)))));
    this.rlNote.textContent = 'The facilities would have to go somewhere else in the region, and their burden would fall on whoever lives near the new site. This is a what-if, not a recommendation.';
  }

  /** The right-sizing overlay (issue #128): who moved, the land freed and its use, and what could be decommissioned. */
  private paintRightsize(r: SimResult): void {
    const x = r.rightsize;
    this.rsHead.hidden = this.rs.hidden = !x;
    if (!x) return;
    const rows: [string, string][] = [
      ['Cells to transform, reinvent, stabilize', `${fmt.int(x.cells.transform)}, ${fmt.int(x.cells.reinvent)}, ${fmt.int(x.cells.stabilize)}`],
      [x.mode === 'decline' ? 'Residents who leave' : 'Residents moved', fmt.int(x.mode === 'decline' ? x.removed : x.moved)],
    ];
    if (x.mode !== 'decline') rows.push(['Housed in the stabilize tier', `${fmt.int(x.placedInStabilize)} in ${fmt.int(x.destCells)} cells`]);
    rows.push(
      ['Land freed', fmt.area(x.freedHa.total)],
      ['As green space, stormwater, production', `${fmt.area(x.freedHa.green)}, ${fmt.area(x.freedHa.water)}, ${fmt.area(x.freedHa.productive)}`],
      ['Street that could be decommissioned', fmt.dist(x.streetKm)],
      ['Service area that could be decommissioned', fmt.area(x.serviceHa)],
    );
    this.rs.replaceChildren(el('tbody', {}, ...rows.map(([label, value]) =>
      el('tr', {}, el('th', { scope: 'row' }, label), el('td', {}, value)))));
  }

  /** The street-space overlay (issue #126): the benefits, then the costs next to them. */
  private paintStreetSpace(r: SimResult): void {
    const st = r.street?.stats;
    this.spaceHead.hidden = this.space.hidden = !st;
    if (!st) return;
    const perKm = perRoad(st.perimeterTripsPerKm);
    const row = (key: HelpKey, label: string, value: string, cost = false): HTMLElement => {
      const info = infoButton(HELP[key], label);
      const tr = el('tr', { class: cost ? 'cost' : 'benefit' },
        el('th', { scope: 'row' }, el('span', { class: 'label-with-info' }, label, info), explainBlock(HELP[key])),
        el('td', {}, value));
      attachTip(tr, HELP[key], info);
      return tr;
    };
    const group = (title: string) => el('tr', { class: 'group' }, el('th', { scope: 'colgroup', colspan: '2' }, title));
    this.space.replaceChildren(el('tbody', {},
      group('Benefits'),
      row('ss.calmShare', 'Residents in a calm cell', fmt.pct(st.calmShare)),
      row('ss.cells', 'Calm cells', fmt.int(st.cells)),
      row('ss.cells', 'With a cut-through route closed', fmt.int(st.filteredCells)),
      row('ss.cells', 'Modal filters', fmt.int(st.filters)),
      row('ss.reclaimed', 'Street given back', fmt.area(st.reclaimedHa)),
      row('ss.reclaimed', 'Interior street area', fmt.area(st.interiorHa)),
      row('ss.through', r.plan === 'repair' ? 'Through-route length removed' : 'Local streets closed to through traffic', fmt.dist(st.throughKm)),
      group('Costs'),
      ...(st.carDetour !== undefined
        ? [row('street.carDetour', 'Route directness for cars', st.carDetour.toFixed(2), true)]
        : [row('ss.detour', 'Added detour per displaced trip', fmt.len(st.detourM), true),
          row('ss.detour', 'Cut-through routes that go around', fmt.pct(st.displacedShare), true)]),
      row('ss.traffic', 'Trips moved to the perimeter roads', `${fmt.int(st.displacedTrips)} a day`, true),
      row('ss.traffic', 'Extra trips on the bordering roads', `${fmt.int(perKm.value)} ${perKm.unit}`, true),
    ));
  }

  /** Clean slate and growth: how the street pattern performs. */
  private paintStreets(r: SimResult): void {
    const st = r.streetStats;
    this.streetHead.hidden = this.streets.hidden = !st || r.plan === 'repair';
    if (!st) return;
    const rows: [HelpKey, string, string][] = [
      ['street.intersections', `Intersections ${perLand(st.intersectionsPerKm2).unit}`, fmt.int(perLand(st.intersectionsPerKm2).value)],
      ['street.threeWay', 'Three-way intersections', fmt.pct(st.threeWay)],
      ['street.fourWay', 'Four-way intersections', fmt.pct(st.fourWay)],
      ['street.detour', 'Route directness (pattern)', st.detour.toFixed(2)],
      ['street.cityDetour', 'Route directness (this city)', st.cityDetour.toFixed(2)],
      ['street.blockHa', 'Mean block size', fmt.area(st.blockHa)],
      ['street.share', 'Street share of land (planned)', fmt.pct(st.streetShare)],
      ['street.cityShare', 'Street share of land (this city)', fmt.pct(st.cityStreetShare)],
    ];
    if (st.throughShare !== undefined) rows.push(['street.through', 'Streets open to through traffic', fmt.pct(st.throughShare)]);
    if (st.carDetour !== undefined) rows.push(['street.carDetour', 'Route directness for cars', st.carDetour.toFixed(2)]);
    this.streets.replaceChildren(el('tbody', {}, ...rows.map(([key, label, value]) => {
      const info = infoButton(HELP[key], label);
      const tr = el('tr', {}, el('th', { scope: 'row' }, el('span', { class: 'label-with-info' }, label, info), explainBlock(HELP[key])),
        el('td', {}, value));
      attachTip(tr, HELP[key], info);
      return tr;
    })));
  }

  /** The three generators side by side; the active one is drawn on the map. */
  showNetworks(networks: Partial<Record<Generator, TransitNetwork>>, active: Generator, stale: Set<Generator>): void {
    this.lastNets = { networks, active, stale };
    const head = el('tr', {}, el('th', {}, ''), ...GENERATORS.map((g) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(g === active) },
        el('span', { class: 'chip', style: `background:${GENERATOR_COLORS[g]}` }), GENERATOR_LABELS[g].replace(' model', ''));
      b.addEventListener('click', () => this.onPickGenerator(g));
      attachTip(b, { text: `Show the ${GENERATOR_LABELS[g].toLowerCase()} network on the map.` });
      return el('th', { scope: 'col', class: g === active ? 'on' : '' }, b);
    }));
    const rows = NET_ROWS.map((row) => {
      const vals = GENERATORS.map((g) => (networks[g] && !stale.has(g) ? networks[g]!.metrics[row.key] as number : null));
      const known = vals.filter((v): v is number => v !== null);
      const best = row.better === 'neutral' || known.length < 2 ? null
        : row.better === 'up' ? Math.max(...known) : Math.min(...known);
      const help = HELP[`net.${row.key}` as HelpKey];
      const info = infoButton(help, row.label, this.trace(`transit:${row.key}`));
      const tr = el('tr', {},
        el('th', { scope: 'row' }, el('span', { class: 'label-with-info' }, row.label, info), explainBlock(help)),
        ...GENERATORS.map((g, i) => {
          const v = vals[i];
          const cls = [g === active ? 'on' : '', v !== null && best !== null && row.format(v) === row.format(best) ? 'best' : ''].join(' ').trim();
          return el('td', { class: cls }, v === null ? '\u2026' : row.format(v));
        }));
      attachTip(tr, help, info);
      return tr;
    });
    const net = networks[active];
    const ot = networks.ot && !stale.has('ot') ? networks.ot.metrics : null;
    this.network.replaceChildren(
      el('table', { class: 'net-table' }, el('thead', {}, head), el('tbody', {}, ...rows)),
      el('p', { class: 'net-note' },
        'Designed for this plan; bold marks the best of the three. ',
        ot?.pathLength !== undefined ? `Optimal transport: ${ot.iterations} steps, path length ${fmt.dist(ot.pathLength)} per trip. ` : '',
        net ? `${GENERATOR_LABELS[active]} built in ${net.ms.toFixed(0)} ms.` : ''),
    );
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
  return el('div', { class: `delta ${dir}` },
    el('span', { class: 'delta-icon', 'aria-hidden': 'true' }, arrow), `${f(d)}`,
    el('span', { class: 'sr-only' }, ` (${word})`));
}

function deltaIcon(d: number, better: Better): HTMLElement {
  const dir = direction(d, better);
  if (dir === 'flat') return el('span', { class: 'delta flat' }, '');
  return el('span', { class: `delta ${dir}` },
    el('span', { class: 'delta-icon' }, d > 0 ? '\u25b2' : '\u25bc'),
    el('span', { class: 'sr-only' }, dir === 'good' ? 'better' : 'worse'));
}
