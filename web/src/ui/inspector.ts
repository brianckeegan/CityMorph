import { lossShare } from '../sim/loss';
import type { CityBundle } from '../data/load';
import { UNREACHABLE } from '../sim/network';
import { mitigatedCells } from '../sim/mitigate';
import { civicKind, civicShare, isCivic } from '../sim/civic';
import { withRelocation } from '../sim/relocate';
import { type ExposureLine, FACILITY_KEPT, SCHOOL_RESERVED, exposureLines, exposureMaps, facilityShare, parkReserve, schoolReserve } from '../sim/hazards';
import { DOMAIN_LABELS, SECTOR_LABELS, TIER_LABELS, ZONE_LABELS } from '../scene/palette';
import type { CellBuild } from '../scene/buildings';
import { USE_LABELS } from '../scene/landUse';
import {
  FLAG_FIRE, FLAG_FLOOD, FLAG_NATURAL, FLAG_NO_HOMES, FLAG_NUISANCE, FLAG_RETREAT, FLAG_VIEW_CAPPED, FLAG_VIEW_PARK,
  type Params, type SimResult,
} from '../types';
import { headwayLabel, routeName } from '../sim/frequent';
import type { FrequentRoute } from '../types';
import { el, fmt } from './dom';
import { getLevel } from './levels';
import { onUnits, tpl } from './units';
import { whyCell } from './why';
import { isCityCell } from '../sim/today';

const HAZARD_ROW: Record<ExposureLine['hazard'], string> = { flood: 'Flood', fire: 'Wildfire', nuisance: 'Nuisance', noise: 'Noise', quasi: 'Neighbor', school: 'School or park' };

/** "flood", "flood and wildfire", ... for the hazards behind a cell's retreat. */
function retreatKinds(flags: number): string {
  const k = [flags & FLAG_FLOOD ? 'flood' : '', flags & FLAG_FIRE ? 'wildfire' : '', flags & FLAG_NUISANCE ? 'nuisance' : ''].filter(Boolean);
  return k.length > 1 ? `${k.slice(0, -1).join(', ')} and ${k[k.length - 1]}` : k[0] ?? 'managed';
}

/** The reason(s) a cell retreated, with the exposure behind each: "flood (100-year floodplain: 40%)". */
function retreatWhy(flags: number, lines: ExposureLine[]): string {
  const why: [number, ExposureLine['hazard'][], string][] = [
    [FLAG_FLOOD, ['flood'], 'flood'], [FLAG_FIRE, ['fire'], 'wildfire'], [FLAG_NUISANCE, ['nuisance', 'noise'], 'nuisance or aviation noise'],
  ];
  return why.filter(([b]) => flags & b).map(([, kinds, name]) => {
    const detail = lines.filter((l) => kinds.includes(l.hazard) && l.counts)
      .map((l) => (l.hazard === 'noise' ? l.label : `${tpl(l.label)}: ${fmt.pct(l.share)}`)).join('; ');
    return detail ? `${name} (${detail})` : name;
  }).join(' and ');
}

/** Hover card describing one 100-meter cell: what it is, what protects it, what changes. */
export class Inspector {
  readonly root = el('div', { class: 'inspector', role: 'status' });

  /** Existing buildings the shown plan removes in cell i; set by the app once buildings load. */
  removedBuildings?: (i: number) => number;
  /** What the zoomed-in view draws as new buildings in cell i (its use and forms), once block scale has loaded. */
  newBuildings?: (i: number) => CellBuild | undefined;

  private last?: { i: number; r: SimResult; sx: number; sy: number; params: Params };

  constructor(private city: CityBundle) {
    this.hide();
    onUnits(() => {
      const l = this.last;
      if (l && this.root.style.display !== 'none') this.show(l.i, l.r, l.sx, l.sy, l.params);
    });
  }

  hide(): void {
    this.root.style.display = 'none';
  }

  /** Today's frequent routes under the pointer (#159): each one's name, mode, agency and headway. */
  showRoutes(routes: FrequentRoute[], sx: number, sy: number): void {
    this.last = undefined;
    this.root.replaceChildren(
      el('div', { class: 'insp-head' }, el('span', { class: 'insp-zone' }, routes.length === 1 ? 'Frequent transit today' : 'Frequent transit today (nearby routes)')),
      ...routes.slice(0, 4).map((r) => el('dl', {}, el('dt', {}, routeName(r)), el('dd', {}, `${headwayLabel(r)} \u00b7 ${r.mode}${r.agency ? `, ${r.agency}` : ''}`))),
    );
    this.root.style.display = 'block';
    const w = 280;
    const x = sx + 18 + w > window.innerWidth ? sx - w - 18 : sx + 18;
    this.root.style.transform = `translate(${x}px, ${Math.max(8, sy - 20)}px)`;
  }

  show(i: number, r: SimResult, sx: number, sy: number, params: Params): void {
    this.last = { i, r, sx, sy, params };
    const f = this.city.cells.fields;
    if (i < 0 || !isCityCell(f.city[i])) return this.hide();
    const rows: [string, string][] = [];
    rows.push(['Today', `${DOMAIN_LABELS[r.domain[i]] ?? '\u2014'}`]);
    const moved = r.lostResidents[i];
    const hazardous = (r.flags[i] & (FLAG_FLOOD | FLAG_FIRE | FLAG_NUISANCE)) !== 0;
    const consolidated = r.consolidatedPop?.[i] ?? 0;
    // Retreat moves the hazard's share first; consolidation (outlying low-density areas) moves a share of the rest.
    // Provocations (#121): a falling population, and dispersal to the edge, remove residents too.
    const declined = r.declinedPop?.[i] ?? 0, dispersed = r.dispersedPop?.[i] ?? 0;
    const why = declined >= 0.5 ? (r.rightsize?.mode === 'decline' ? 'right-sizing' : 'population decline') : dispersed >= 0.5 ? 'dispersal to the edge'
      : hazardous && consolidated >= 0.5 ? `${retreatKinds(r.flags[i])} retreat and consolidation`
      : consolidated >= 0.5 ? 'consolidation' : `${retreatKinds(r.flags[i])} retreat`;
    rows.push(['Residents', `${fmt.int(f.pop0[i])} \u2192 ${fmt.int(r.residents[i])}${moved >= 0.5 ? ` (\u2212${fmt.int(moved)} moved by ${why})` : ''}`]);
    if (moved >= 0.5) {
      const share = lossShare(f, r, i);
      rows.push([declined >= 0.5 ? 'Decline removes' : dispersed >= 0.5 ? 'Dispersal removes' : consolidated >= 0.5 && !hazardous ? 'Consolidation removes' : 'Retreat removes', `${fmt.floor(r.lostFloor[i])} of homes${share > 0 ? ` (${fmt.pct(share)} of the cell\u2019s residential floor area)` : ''}${share >= 0.9 ? ', buildings cleared' : ''}`]);
    }
    const parked = r.parkingRecovered?.[i] ?? 0;
    if (parked >= 0.05) rows.push(['Parking recovered', `${fmt.pct(parked)} of the cell\u2019s area, ${r.newFloor[i] > 0 ? 'built on in part and green in part' : 'now green and stormwater land'}`]);
    const tier = r.rightsize?.tier[i] ?? 0;
    if (tier) {
      const use = r.rightsize!.reuse[i];
      rows.push(['Right-sizing', `${TIER_LABELS[tier]} tier (distress ${fmt.pct(r.rightsize!.score[i])})${use ? `; freed land becomes ${['', 'green space', 'stormwater land', 'productive landscape'][use]}` : ''}`]);
    }
    const gone = this.removedBuildings?.(i) ?? 0;
    if (gone > 0) rows.push(['Buildings removed', `${fmt.int(gone)} existing ${gone === 1 ? 'building' : 'buildings'} (a drawing: red ghosts when zoomed in)`]);
    const built = r.newFloor[i] > 0 ? this.newBuildings?.(i) : undefined;
    if (built) {
      const forms = [
        built.liner > 0 ? `${built.liner} ${built.liner === 1 ? 'liner' : 'liners'}` : '',
        built.tower > 0 ? `${built.tower} ${built.tower === 1 ? 'tower' : 'towers'}` : '',
        built.block > 0 ? `${built.block} large ${built.block === 1 ? 'building' : 'buildings'}` : '',
      ].filter(Boolean).join(', ') + (built.replaced > 0 ? ' in place of existing buildings' : '');
      rows.push(['New buildings (drawn)', `${USE_LABELS[built.use]}: ${forms}, up to ${Math.round(built.stories)} ${Math.round(built.stories) === 1 ? 'story' : 'stories'}`]);
    }
    rows.push(['Elevation', `${fmt.elev(f.elev[i])} \u00b7 slope ${f.slope[i].toFixed(0)}\u00b0`]);
    const mc = mitigatedCells(this.city.cells, params);
    const lines = exposureLines(mc.fields, i, withRelocation(params), exposureMaps(this.city.cells, withRelocation(params)).fireBuffered, mc.mitigation);
    for (const l of lines) rows.push([HAZARD_ROW[l.hazard], `${tpl(l.label)}: ${l.hazard === 'noise' ? 'whole cell' : fmt.pct(l.share)}${l.counts || l.hazard === 'quasi' || (l.hazard === 'school' && l.inExtent) ? '' : l.hazard === 'school' ? ' (protection is off in Step 2)' : l.inExtent ? ' (too little to count)' : l.hazard === 'noise' ? ' (below the level set in Step 6)' : ' (outside the extent set in Step 6)'}`]);
    if (mc.mitigation && mc.mitigation.basin[i] > 0) {
      rows.push(['Mitigation', mc.mitigation.measure === 'restoration'
        ? 'Restored stream corridor: this land is widened into greenway and kept as open space'
        : 'Detention basin: this land is given up to flood storage and kept as open space']);
    }
    if (f.d_stream_min[i] < 150) rows.push(['Creek', `${fmt.len(f.d_stream_min[i])} away`]);
    if (f.tpi[i] > 6) rows.push(['Prominence', `${fmt.len(f.tpi[i])} above surroundings`]);
    if (f.view_cap[i] < 900) rows.push(['View corridor', `max ${fmt.elev(Math.max(0, f.view_cap[i]))} tall`]);
    const cs = civicShare(f, i);
    if (cs > 0.01) {
      const kind = civicKind(f, i);
      rows.push(['Civic & institutional', `${fmt.pct(cs)} of the cell${kind ? `, mostly ${kind}` : ''}: ${isCivic(f, i) ? 'kept as it is in every plan' : 'this share is kept as it is'}`]);
    }
    if (r.plan === 'repair' && !isCivic(f, i)) {
      if (schoolReserve(f, i, params) >= SCHOOL_RESERVED) rows.push(['Development', 'School grounds: not developed']);
      else if (parkReserve(f, i, params) >= SCHOOL_RESERVED) rows.push(['Development', 'Existing park: not developed']);
      else if (facilityShare(f, i) >= FACILITY_KEPT) rows.push(['Development', 'Hospital or emergency station: kept, not developed']);
    }
    rows.push(['Penalty', fmt.pct(r.penalty[i])]);
    if (r.siting[i] > 0) rows.push(['Siting score', fmt.pct(r.siting[i])]);
    let best = UNREACHABLE, bestName = '';
    for (const c of r.centers) {
      const d = r.centerDist[c.index * this.city.cells.n + i];
      if (d < best) { best = d; bestName = c.name; }
    }
    if (best < UNREACHABLE) rows.push(['Nearest center', `${bestName}, ${fmt.len(best)} walk`]);
    const flags: string[] = [];
    if (r.flags[i] & FLAG_NATURAL) flags.push('Natural by default (T1): floodway or prominence');
    if (r.flags[i] & FLAG_VIEW_PARK) flags.push('New public view park');
    if (declined >= 0.5) {
      flags.push('Population decline (a provocation): residents leave the city from here, the most exposed and least central land first; the lots become open space.');
    } else if (dispersed >= 0.5) {
      flags.push('Dispersal (a provocation): some residents of this center\u2019s walk shed move out to new low-density development at the edge of the city.');
    } else if (r.flags[i] & FLAG_RETREAT && !hazardous) {
      flags.push('Consolidation: some residents of this outlying low-density area move into the walk sheds of the core and town centers; their lots become open space.');
    } else if (r.flags[i] & FLAG_RETREAT) {
      flags.push(`Managed retreat (development rights moved to the centers) because: ${retreatWhy(r.flags[i], lines)}.`);
    }
    if (r.flags[i] & FLAG_NO_HOMES) {
      flags.push(r.flags[i] & FLAG_NUISANCE
        ? 'Nuisance buffer: jobs may grow here, homes may not'
        : 'Hazard land under managed retreat: no new homes');
    }
    if (r.flags[i] & FLAG_VIEW_CAPPED) flags.push('Height held down by view corridor');
    const reasons = getLevel() === 'beginner' ? [] : whyCell(r, i, params);
    this.root.replaceChildren(
      el('div', { class: 'insp-head' },
        el('span', { class: 'insp-zone' }, ZONE_LABELS[r.zone[i]] ?? ''),
        el('span', { class: 'insp-sector' }, SECTOR_LABELS[r.sector[i]] ?? '')),
      ...(r.newFloor[i] > 0
        ? [el('div', { class: 'insp-change' }, `${fmt.floor(r.newFloor[i], true)} new floor area, up to ${r.stories[i]} stories`)]
        : []),
      // Why the plan did this here, from Intermediate up (#188).
      ...(reasons.length ? [el('dl', { class: 'insp-why' }, ...reasons.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]))] : []),
      el('dl', {}, ...rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      ...flags.map((t) => el('div', { class: 'insp-flag' }, t)),
    );
    this.root.style.display = 'block';
    const w = 280;
    const x = sx + 18 + w > window.innerWidth ? sx - w - 18 : sx + 18;
    this.root.style.transform = `translate(${x}px, ${Math.max(8, sy - 20)}px)`;
  }
}
