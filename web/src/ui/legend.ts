import {
  DOMAIN_COLORS, DOMAIN_LABELS, FREQUENT_NEUTRAL, GENERATOR_LABELS, PENALTY_RAMP, SECTOR_COLORS, SECTOR_LABELS, SUIT_RAMP, CHANGE_RAMP, LOSS_RAMP, GREENWAY_RGB, PARKING_RGB, SITING_RAMP, ACCESS_RAMP, TIER_HELP, TIER_LABELS, TIER_RGB, ZONE_COLORS,
  ZONE_LABELS, FOOTPRINT_RAMP, HAZARD_FIRE_RAMP, HAZARD_FLOOD, HAZARD_FLOOD_LABELS, HAZARD_NUISANCE, STREET_CALM_RGB, STREET_FILTER, STREET_PERIMETER, STREET_RECLAIM_RGB,
  TRANSIT_INK, TRANSIT_NEUTRAL, TRANSIT_ROUTE_COLORS, TRANSIT_WIDTHS,
} from '../scene/palette';
import { USE_SHADE, type Use } from '../scene/landUse';
import { WATER_NET, type MapMode } from '../scene/overlays';
import { TRUNK_ROUTES, routesOf } from '../sim/routes';
import type { TransitNetwork } from '../sim/transport';
import { attachTip, el } from './dom';
import { DOMAIN_HELP, HAZARD_HELP, ZONE_HELP, sectorHelp } from './help';

const rgb = (c: [number, number, number]) => `rgb(${c.map(Math.round).join(',')})`;

/** Color key rows; each explains itself on hover, focus or tap. */
function swatches(colors: Record<number, string>, labels: Record<number, string>, help: Record<number, string>): HTMLElement[] {
  return Object.keys(labels).map((k) => {
    const text = help[Number(k)];
    const row = el('div', { class: 'lg-row', ...(text ? { tabindex: '0' } : {}) },
      el('span', { class: 'sw', style: `background:${colors[Number(k)]}` }), labels[Number(k)]);
    if (text) attachTip(row, { text });
    return row;
  });
}

function gradient(stops: [number, number, number][], lo: string, hi: string): HTMLElement[] {
  return [
    el('div', { class: 'lg-grad', style: `background:linear-gradient(90deg,${stops.map(rgb).join(',')})` }),
    el('div', { class: 'lg-ends' }, el('span', {}, lo), el('span', {}, hi)),
  ];
}

/** What a generator's input markers stand for. */
function inputLabel(net: TransitNetwork): string | null {
  if (net.generator === 'fourstep') return 'Travel zone (sized by homes + jobs)';
  if (net.generator === 'slime') return 'Attractor (a center, or a density peak)';
  return net.inputs.length > 200 ? 'Homes (trip origins)' : 'Trip origin (sized by residents served)';
}

/** Key for the hazards map: classes by hue family, then what solid and faint mean (the retreat reasons). */
function hazardKey(): HTMLElement[] {
  const row = (css: string, label: string, help: string, extra = '') => {
    const r = el('div', { class: 'lg-row', tabindex: '0' }, el('span', { class: 'sw', style: `background:${css};${extra}` }), label);
    attachTip(r, { text: help });
    return r;
  };
  const stripes = (c: [number, number, number]) =>
    `background:repeating-linear-gradient(135deg,${rgb(c)} 0 2px,rgba(255,255,255,0.65) 2px 4px)`;
  const out: HTMLElement[] = [el('div', { class: 'lg-sub' }, 'Flood')];
  for (const k of ['floodway', 'flood100', 'flood500'] as const)
    out.push(row(rgb(HAZARD_FLOOD[k]), HAZARD_FLOOD_LABELS[k], HAZARD_HELP[k]));
  out.push(row(rgb(HAZARD_FLOOD.floodEst), HAZARD_FLOOD_LABELS.floodEst, HAZARD_HELP.floodEst, stripes(HAZARD_FLOOD.floodEst)));
  out.push(row(rgb(HAZARD_FLOOD.mitigated), HAZARD_FLOOD_LABELS.mitigated, HAZARD_HELP.mitigated, stripes(HAZARD_FLOOD.mitigated)));
  // Fill's displaced land only exists while the fill measure is on, but the key always lists it.
  out.push(row(rgb(HAZARD_FLOOD.displaced), HAZARD_FLOOD_LABELS.displaced, HAZARD_HELP.displaced, stripes(HAZARD_FLOOD.displaced)));
  out.push(el('div', { class: 'lg-sub' }, 'Wildfire'), ...gradient(HAZARD_FIRE_RAMP, 'less exposed', 'more exposed'));
  out.push(el('div', { class: 'lg-sub' }, 'Nuisances'));
  out.push(row(rgb(HAZARD_NUISANCE), 'Buffer around a nuisance', HAZARD_HELP.buffer));
  out.push(row(rgb(HAZARD_NUISANCE), 'Aviation noise (striped)', HAZARD_HELP.noise, stripes(HAZARD_NUISANCE)));
  out.push(el('div', { class: 'lg-sep' }), el('div', { class: 'lg-sub' }, 'Retreat reason'));
  out.push(row('rgba(43,108,176,0.9)', 'Solid: retreat covers this land', HAZARD_HELP.solid));
  out.push(row('rgba(43,108,176,0.4)', 'Faint: exposed, but no retreat', HAZARD_HELP.faint));
  out.push(el('div', { class: 'lg-note' }, 'The hue gives the reason: blue flood, purple wildfire, ochre nuisance or noise.'));
  return out;
}

/** The water-led overlay's map (issue #127): corridors, drainage lines by flow, and storage zones. */
function waterKey(): HTMLElement[] {
  const row = (css: string, label: string, help: string) => {
    const r = el('div', { class: 'lg-row', tabindex: '0' }, el('span', { class: 'sw', style: css }), label);
    attachTip(r, { text: help });
    return r;
  };
  const [a, , c] = WATER_NET.line;
  return [
    row(`background:${rgb(WATER_NET.corridor)}`, 'Open corridor', 'Land kept open along a drainage line, as wide as the corridor setting. New floor area goes only on the part of a cell the corridor leaves.'),
    row(`background:linear-gradient(90deg,${rgb(a)},${rgb(c)})`, 'Drainage line (deeper = more water)', 'Where the terrain gathers rain: a flow path with a large contributing area, or a mapped stream or ditch, followed down to an outlet at the map\u2019s edge or open water.'),
    row(`background:repeating-linear-gradient(135deg,${rgb(WATER_NET.storage)} 0 3px,rgba(255,255,255,0.7) 3px 6px)`, 'Storage zone (striped)', 'A low point or sink on a drainage line held open for detention, as many as it takes for the network\u2019s storage to hold the share of a design storm you set.'),
    el('div', { class: 'lg-note' }, 'A screening view of the terrain, not a hydrologic model. Switch the water-led overlay on in Overlays.'),
  ];
}

/** Which building flags exist on the zoomed-in Repaired view (new massings always do). */
export interface BuildingKey { removed: boolean; partly: boolean; uses: Use[] }

const USE_ROW: Record<Use, { label: string; help: string }> = {
  residential: { label: 'New residential (green)', help: 'Homes, with under a fifth of the floor area for workplaces: courtyard-compatible liner buildings along the block edges or, where new building is gathered on fewer blocks, one large mid-rise block.' },
  mixed: { label: 'New mixed use (lighter green)', help: 'Homes over shops and offices: liners with a taller ground floor, a slender tower on large urban-core blocks, or a podium block. Where a fifth to a half of the plan\u2019s new floor area is workplaces.' },
  commercial: { label: 'New commercial or office (darker green)', help: 'Shops, offices and flex space: large two- to four-story buildings at a lower floor-area ratio, with parking set behind. Where half or more of the plan\u2019s new floor area is workplaces.' },
  industrial: { label: 'New industrial (darkest green)', help: 'Workplaces and light industry: low, wide sheds one or two tall stories high, with yard space. Where half or more of the new floor area is workplaces, on industrial land or in a nuisance buffer.' },
};

/** Key rows for the per-building flags shown when zoomed in: red removed (striped), red partly vacated, green new. */
function buildingKeyRows(k: BuildingKey): HTMLElement[] {
  const row = (css: string, label: string, help: string) => {
    const r = el('div', { class: 'lg-row', tabindex: '0' }, el('span', { class: 'sw', style: css }), label);
    attachTip(r, { text: help });
    return r;
  };
  const stripes = (c: [number, number, number]) =>
    `background:repeating-linear-gradient(135deg,${rgb(c)} 0 3px,rgba(255,255,255,0.7) 3px 6px)`;
  const out: HTMLElement[] = [el('div', { class: 'lg-sep' }), el('div', { class: 'lg-sub' }, 'Buildings (zoomed in): a drawing')];
  if (k.removed) out.push(row(stripes(LOSS_RAMP[2]), 'Removed building (striped ghost)', 'An existing building the plan removes: managed retreat, consolidation or a population decline clears its whole cell, or a new building takes its place (a drawing only: the plan\u2019s figures do not count the people in it as displaced). Drawn as a translucent red ghost at its old height.'));
  if (k.partly) out.push(row(`background:${rgb(LOSS_RAMP[1])}`, 'Partly vacated building (light red)', 'An existing building in a cell where some, not nearly all, of the residents relocate by retreat, consolidation, decline or dispersal. It stays, tinted red.'));
  const green = (shade: number) => rgb(CHANGE_RAMP[2].map((v) => Math.min(255, Math.round(v * shade))) as [number, number, number]);
  if (k.uses.length === 0) out.push(row(`background:${rgb(CHANGE_RAMP[2])}`, 'New building (green)', 'An illustrative massing the plan adds, tinted green like the added floor area on the change map.'));
  for (const u of k.uses) out.push(row(`background:${green(USE_SHADE[u])}`, USE_ROW[u].label, USE_ROW[u].help));
  if (k.uses.length > 0) out.push(el('div', { class: 'lg-note' }, 'New buildings are green; the shade gives the use. Red ghosts beside or under them are the buildings they replace. The plan sets each cell\u2019s floor area and use; where buildings stand and their shapes are only drawn.'));
  return out;
}

/**
 * Key for the designed transit network (#158). The method is named in the title and nowhere else: every generator is
 * drawn in the same way, so what the key explains is the drawing language, not the method.
 */
function transitKey(network: TransitNetwork): HTMLElement[] {
  const set = routesOf(network);
  const n = set.routes.length;
  const row = (swatch: HTMLElement, label: string, help: string) => {
    const r = el('div', { class: 'lg-row', tabindex: '0' }, swatch, label);
    attachTip(r, { text: help });
    return r;
  };
  const out: HTMLElement[] = [
    el('div', { class: 'lg-sep' }),
    el('div', { class: 'lg-sub' }, `Transit: ${GENERATOR_LABELS[network.generator]}, ${n} ${n === 1 ? 'route' : 'routes'}`),
  ];
  const colored = Math.min(n, TRUNK_ROUTES);
  if (colored)
    out.push(row(
      el('span', { class: 'lg-chips' }, ...TRANSIT_ROUTE_COLORS.slice(0, colored).map((c) => el('span', { style: `background:${c}` }))),
      colored === 1 ? 'Route (R1, labeled on the line)' : `Routes R1 to R${colored}, labeled on the line`,
      'The network read as routes: a trunk runs on through a junction and lighter branches end at it. Routes are numbered by load times length, busiest first, and colored in that order to tell them apart. A color means a route, not a method.'));
  if (n > TRUNK_ROUTES)
    out.push(row(el('span', { class: 'sw line', style: `background:${TRANSIT_NEUTRAL}` }), `${n - TRUNK_ROUTES} other ${n - TRUNK_ROUTES === 1 ? 'route' : 'routes'} (dark)`,
      `Only the ${TRUNK_ROUTES} busiest routes get a color; a network with more routes draws the rest in this one dark neutral, so no two colored routes look alike. Their widths and symbols are the same.`));
  const pct = set.bounds.map((b) => `${Math.round(b * 100)}%`);
  out.push(row(
    el('span', { class: 'lg-load' }, ...TRANSIT_WIDTHS.map((w) => el('span', { style: `background:${TRANSIT_NEUTRAL};height:${Math.max(1, Math.round(w / 2.5))}px` }))),
    'Width by load, five steps',
    `Routes sorted by load, each step covering about a fifth of the line length, so the thinnest is the quietest fifth and the widest the busiest. Load is a share of the busiest link; the steps change at ${pct.every((p) => p === pct[0]) ? pct[0] : pct.join(', ')}. Routes of equal load share a step.`));
  if (network.ring?.some((r) => r))
    out.push(row(el('span', { class: 'sw dashed', style: `--c:${TRANSIT_NEUTRAL}` }), 'Crosstown link (dashed)',
      'A link between town centers around the core, not into it. Dashed at the route\u2019s own width and color, so it survives a gray-scale print.'));
  out.push(row(el('span', { class: 'sw stop', style: `border-color:${TRANSIT_INK}` }), 'Stop',
    'A place a rider can board: the model\u2019s stops, at ends and junctions and then at regular spacing. A line on a motorway stops only where people can reach it on foot.'));
  out.push(row(el('span', { class: 'sw terminal', style: `border-color:${TRANSIT_INK}` }), 'Terminal',
    'Where a line ends.'));
  out.push(row(el('span', { class: 'sw transfer', style: `border-color:${TRANSIT_INK};--c:${TRANSIT_INK}` }), 'Transfer (two or more routes)',
    'A stop where two or more routes meet, so a rider can change.'));
  const label = inputLabel(network);
  if (label) out.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: `background:${TRANSIT_NEUTRAL};border:1.5px solid #fff;outline:1px solid #ccc` }), label));
  if (network.inputs.some((p) => p.kind === 'destination'))
    out.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw dest', style: `border-color:${TRANSIT_INK};--c:${TRANSIT_INK}` }), 'Destination (the main center)'));
  else if (network.core && network.metrics.throughCore > 0)
    out.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw dest', style: `border-color:${TRANSIT_INK};--c:${TRANSIT_INK}` }), 'Core: crosstown trips through it transfer here'));
  return out;
}

export function renderLegend(host: HTMLElement, mode: MapMode, flood: boolean, clean = false, network: TransitNetwork | null = null, buildings: BuildingKey | null = null, tiers = false, frequent = false): void {
  const title: Record<MapMode, string> = {
    none: 'Terrain', zones: 'Transect zones (proposed)', sectors: 'Sector map', domains: 'Repair domains (today)',
    penalty: 'Development penalty', suitability: 'Repair suitability', change: 'Change: residents lost, floor area added',
    siting: 'Center siting score', hazards: 'Hazards & nuisances', footprint: 'Growth footprint: share of runs',
    access: 'Access gaps: functions within reach',
    water: 'Blue-green network (water overlay)',
    street: 'Street space (overlay)',
  };
  const body: HTMLElement[] = [];
  switch (mode) {
    case 'zones':
      body.push(...swatches(ZONE_COLORS, ZONE_LABELS, ZONE_HELP));
      body.push(el('div', { class: 'lg-note' }, 'Intensity runs yellow, amber, violet, indigo. Olive is natural land, not new building: new development is green and removal is red on the change map.'));
      break;
    case 'sectors':
      body.push(...swatches(SECTOR_COLORS, SECTOR_LABELS, sectorHelp(clean)));
      body.push(el('div', { class: 'lg-note' }, 'Olive is preserved land; green is kept for new development on the change map, and red for removal.'));
      break;
    case 'domains': body.push(...swatches(DOMAIN_COLORS, DOMAIN_LABELS, DOMAIN_HELP)); break;
    case 'penalty': body.push(...gradient(PENALTY_RAMP, 'open to build', 'protected')); break;
    case 'suitability': body.push(...gradient(SUIT_RAMP, 'low', 'best sites')); break;
    case 'siting':
      body.push(...gradient(SITING_RAMP, 'rough or exposed', 'flat & clear'));
      body.push(el('div', { class: 'lg-note' }, 'Shown when centers are sited by terrain or blend (Step 3).'));
      break;
    case 'hazards': body.push(...hazardKey()); break;
    case 'access':
      body.push(...gradient(ACCESS_RAMP, 'few within reach', 'all within reach'));
      body.push(el('div', { class: 'lg-note' }, 'Homes only. Each cell counts the chosen everyday functions (living, working, commerce, health care, education, recreation) within the travel time set in the 15-minute city overlay, on the street network. Hubs added by the overlay are centers on the map.'));
      break;
    case 'water': body.push(...waterKey()); break;
    case 'footprint':
      body.push(...gradient(FOOTPRINT_RAMP, 'built in a few runs', 'built in every run'));
      body.push(el('div', { class: 'lg-note' }, 'Growth plan, averaged over several random seeds. Cells built in at least half the runs are the consensus footprint; the map\u2019s buildings and the transit network are the median run.'));
      break;
    case 'street':
      body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: `background:${rgb(STREET_CALM_RGB)}` }), 'Calm cell: local streets closed to through traffic'));
      body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: `background:${rgb(STREET_RECLAIM_RGB)}` }), 'Street space given back as green space or plaza (greener = more)'));
      body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw line', style: `background:${STREET_PERIMETER}` }), 'Perimeter: collectors and arterials, which carry the through traffic'));
      body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: `background:${STREET_FILTER}` }), 'Modal filter: closed to cars, open to walking and cycling'));
      body.push(el('div', { class: 'lg-note' }, 'Turn on Street space under Overlays. The cost is in the metrics: through trips now go around, so the perimeter roads carry more.'));
      break;
    case 'change':
      body.push(...gradient([...[...LOSS_RAMP].reverse(), ...CHANGE_RAMP], 'Residents lost (red)', 'Floor area added (green)'));
      body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: `background:${rgb(LOSS_RAMP[2])}` }), 'Retreat, consolidation, decline or dispersal: residents moved away (striped; deeper red = more of the cell)'));
      body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: `background:${rgb(GREENWAY_RGB)}` }), 'Greenway / open space (O-2)'));
      body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: `background:${rgb(PARKING_RGB)}` }), 'Parking lots recovered as green land (striped where new floor area replaces them)'));
      if (tiers) {
        body.push(el('div', { class: 'lg-sep' }), el('div', { class: 'lg-sub' }, 'Right-sizing tiers'));
        for (const t of [3, 2, 1]) {
          const row = el('div', { class: 'lg-row', tabindex: '0' }, el('span', { class: 'sw', style: `background:${rgb(TIER_RGB[t])}` }), TIER_LABELS[t]);
          attachTip(row, { text: TIER_HELP[t] });
          body.push(row);
        }
      }
      body.push(el('div', { class: 'lg-note' }, 'With retreat, consolidation, decline or dispersal on, other plan maps stripe the same cells, and 3D blocks there are lowered, with a faint ghost of today\u2019s height.'));
      break;
  }
  if (flood && mode !== 'hazards') {
    body.push(el('div', { class: 'lg-sep' }));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:rgba(25,80,170,0.6)' }), 'Floodway'));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:rgba(60,125,200,0.5)' }), '100-year floodplain'));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:rgba(120,170,220,0.35)' }), '500-year floodplain'));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:rgba(60,125,200,0.28)' }), 'Estimated floodplain (terrain; FEMA unmapped)'));
  }
  if (clean && mode !== 'none') {
    body.push(el('div', { class: 'lg-sep' }));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:#f6f3ec;border:1px solid #ccc' }), 'New street grid'));
    if (!network) body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw line', style: 'background:#343042' }), 'Transit corridor & stops'));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw line', style: 'background:#3f8f8a' }), 'Neighborhood bus route & stops'));
  }
  if (network) body.push(...transitKey(network));
  if (frequent) {
    body.push(el('div', { class: 'lg-sep' }));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw line', style: `background:${FREQUENT_NEUTRAL}` }),
      'Today\u2019s frequent transit (every 20 min or better)'));
  }
  if (buildings) body.push(...buildingKeyRows(buildings));
  const blockScale = document.body.classList.contains('block-scale');
  const note = blockScale
    ? clean
      ? 'Block view: illustrative massing on the new grid; only civic and institutional buildings of today\u2019s city are kept.'
      : 'Block view: gray = existing buildings, color = illustrative new massing.'
    : 'Regional view: prism heights drawn 3\u00d7 true scale.';
  host.replaceChildren(el('div', { class: 'lg-title' }, title[mode]), ...body, el('div', { class: 'lg-note' }, note));
}
