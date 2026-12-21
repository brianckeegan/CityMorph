/**
 * Map palettes. The app's color rule (#109, #133): red means removal or loss and nothing else on a
 * map (LOSS_RAMP, below); green means new development and additions (CHANGE_RAMP). So today's
 * intensity, the transect zones and the sectors use a ramp that is neither: open land in muted olive
 * and a gray-blue, then yellow, amber, violet and deep indigo for rising intensity (the G-5 repair
 * sector is a teal-blue). Olive is a landscape green (hue about 80 degrees, dark and dull) and the
 * new-development green is a blue-green (hue about 160, brighter), so parks never read as new
 * building. Checked with the dataviz validator: adjacent pairs clear CVD dE >= 13 and
 * normal-vision dE >= 15. Classes are always named in the legend and the hover inspector, never
 * color alone. A unit test (palette.test.ts) keeps every palette here free of red-family hues.
 */

export const ZONE_COLORS: Record<number, string> = {
  1: '#4f6a26', // T1 natural: landscape olive
  2: '#8fb0cc', // T2 reserved: gray-blue
  3: '#f0dc6a', // T3 sub-urban: yellow
  4: '#e08a24', // T4 general urban: amber
  5: '#8a5fc4', // T5 urban center: violet
  6: '#33257a', // T6 urban core: deep indigo
};

export const ZONE_LABELS: Record<number, string> = {
  1: 'T1 Natural / preserved',
  2: 'T2 Reserved',
  3: 'T3 Sub-urban',
  4: 'T4 General urban',
  5: 'T5 Urban center',
  6: 'T6 Urban core',
};

export const SECTOR_COLORS: Record<number, string> = {
  1: '#4f6a26', // O1
  2: '#8fb0cc', // O2
  3: '#f0dc6a', // G1
  4: '#e08a24', // G2
  5: '#8a5fc4', // G3
  6: '#33257a', // G4
  7: '#1f86a3', // G5 repair sector: teal-blue
  8: '#c9c5b8', // SD
  // Civic and institutional land (#135): a dark brown, neither the new-development green nor the removal red, and
  // apart from every other sector color (OKLab dE >= 11 against the rest of the ramp, 40 against SD).
  9: '#5e4b3c', // CI
};

export const SECTOR_LABELS: Record<number, string> = {
  1: 'O-1 Preserved open',
  2: 'O-2 Reserved open',
  3: 'G-1 Restricted growth',
  4: 'G-2 Controlled growth',
  5: 'G-3 Intended growth',
  6: 'G-4 Infill growth (centers)',
  7: 'G-5 Sprawl repair',
  8: 'SD Special district (nuisance buffer)',
  9: 'CI Civic & institutional (kept as is)',
};

export const DOMAIN_COLORS: Record<number, string> = {
  1: '#6e9459', // preserve
  2: '#c9b48a', // walkable fabric
  3: '#e6cf7a', // sprawl residential
  4: '#d9822b', // commercial / parking: amber-orange (red is for removal only)
  5: '#7f8fb0', // campus
  6: '#8c7d72', // industrial
  7: '#d9d4c4', // vacant
};

export const DOMAIN_LABELS: Record<number, string> = {
  1: 'Open space & water',
  2: 'Connected street fabric',
  3: 'Disconnected residential (sprawl)',
  4: 'Commercial strips, malls, parking',
  5: 'Campus & institutional',
  6: 'Industrial',
  7: 'Vacant or agricultural',
};

export const FLOOD_COLORS: Record<string, string> = {
  '1': 'rgba(120, 170, 220, 0.35)',
  '2': 'rgba(60, 125, 200, 0.5)',
  '3': 'rgba(25, 80, 170, 0.6)',
  // Terrain-derived estimate where FEMA is unmapped: lighter, so it does not read as a mapped zone.
  '4': 'rgba(60, 125, 200, 0.28)',
};

/**
 * "Hazards & nuisances" map. Three hue families, checked with the dataviz validator (all-pairs
 * CVD dE >= 8, normal vision dE >= 15 on the family colors): blue for flood (an ordinal
 * ramp: floodway darkest), purple for wildfire (its own ordinal ramp; red is kept for removal, #133), ochre for nuisances. Aviation noise shares ochre and adds diagonal stripes,
 * so it never rests on color alone. Classes are named in the legend and the inspector.
 */
export const HAZARD_FLOOD: Record<'floodway' | 'flood100' | 'floodEst' | 'flood500' | 'mitigated' | 'displaced', [number, number, number]> = {
  floodway: [20, 58, 115], flood100: [43, 108, 176], flood500: [127, 169, 216],
  // Terrain-estimated floodplain: the 100-year blue, drawn striped (an estimate, not a mapped zone).
  floodEst: [43, 108, 176],
  // Mitigated land: a teal blue, drawn hatched, so it reads as flood-related but not as mapped floodplain.
  mitigated: [38, 150, 150],
  // Land fill pushed into the 100-year floodplain: vermillion (CVD dE >= 18 from every other class), hatched.
  displaced: [213, 94, 0],
};
export const HAZARD_FLOOD_LABELS = { floodway: 'Floodway', flood100: '100-year floodplain', floodEst: 'Estimated floodplain: terrain, where FEMA is unmapped (striped)', flood500: '500-year floodplain', mitigated: 'Mitigated: residual risk (striped)',
  displaced: 'Now in the 100-year floodplain (displaced by fill, striped)' };
export const HAZARD_FIRE_RAMP: [number, number, number][] = [[214, 188, 232], [132, 70, 176], [58, 16, 98]];
export const HAZARD_NUISANCE: [number, number, number] = [168, 111, 0];

type HazardClassName = keyof typeof HAZARD_FLOOD | 'fire' | 'buffer' | 'noise';

/** Color of a hazard-map class; wildfire by its intensity (0-1). */
export function hazardColor(cls: HazardClassName, strength: number): [number, number, number] {
  if (cls === 'fire') return ramp(strength, HAZARD_FIRE_RAMP);
  if (cls === 'buffer' || cls === 'noise') return HAZARD_NUISANCE;
  return HAZARD_FLOOD[cls];
}

export const ROAD_STYLE: Record<string, { color: string; width: number }> = {
  arterial: { color: '#fbfaf6', width: 3 },
  collector: { color: '#f3f1ea', width: 2 },
  local: { color: '#e8e5dc', width: 1 },
  path: { color: '#7c8f5d', width: 1 },
};

export const WATER = '#5d93c4';

/** Sequential ramp for 0..1 scalars (penalty, suitability). */
export function ramp(t: number, stops: [number, number, number][]): [number, number, number] {
  const v = Math.min(Math.max(t, 0), 1) * (stops.length - 1);
  const i = Math.min(Math.floor(v), stops.length - 2);
  const k = v - i;
  const a = stops[i], b = stops[i + 1];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** Development penalty: cream to amber to brown (a constraint, not a loss, so no red). */
export const PENALTY_RAMP: [number, number, number][] = [
  [255, 247, 230], [250, 214, 140], [214, 140, 50], [110, 62, 14],
];
export const SUIT_RAMP: [number, number, number][] = [
  [247, 252, 245], [161, 217, 155], [65, 171, 93], [0, 90, 50],
];
/** Single-hue violet ramp for the center-siting score (distinct from the green suitability ramp). */
export const SITING_RAMP: [number, number, number][] = [
  [242, 240, 247], [188, 189, 220], [128, 125, 186], [63, 0, 125],
];
/** Share of growth runs that built on a cell: pale (one run in a few) to deep (every run). New
 *  development, so green; yellower than CHANGE_RAMP so the two maps are not mistaken for each other. */
export const FOOTPRINT_RAMP: [number, number, number][] = [
  [228, 242, 208], [166, 211, 120], [84, 160, 66], [28, 100, 40],
];
/** Everyday functions within reach (15-minute city, #129): pale where homes reach few, deep teal where they reach all. */
export const ACCESS_RAMP: [number, number, number][] = [
  [250, 232, 205], [235, 182, 120], [96, 170, 160], [0, 96, 100],
];
export const CHANGE_RAMP: [number, number, number][] = [
  [232, 245, 226], [150, 210, 160], [42, 150, 112], [0, 88, 70],
];

/** Retreat loss: the red (negative) arm of the diverging change key; the green (positive) arm is
 *  CHANGE_RAMP. Red leans to vermilion and green to blue-green, and the arms differ in lightness,
 *  so the two stay apart under deuteranopia and protanopia. Retreat cells also carry stripes. */
export const LOSS_RAMP: [number, number, number][] = [
  [252, 226, 214], [244, 150, 112], [210, 70, 38], [128, 18, 14],
];

/** Open space a plan adds (greenways, O-2) on the change map: a neutral khaki, apart from both arms. */
/** Street space (#126): the calm interior, the land reclaimed from it, the perimeter roads and the modal filters. */
export const STREET_CALM_RGB: [number, number, number] = [64, 150, 168];
export const STREET_RECLAIM_RGB: [number, number, number] = [138, 166, 72]; // landscape olive, not the new-development green (#133)
export const STREET_PERIMETER = 'rgba(40, 44, 64, 0.85)'; // dark slate: red means removal only (#133)
export const STREET_FILTER = '#e08a24'; // amber: a filter closes a street to cars, it removes nothing (#133)
export const GREENWAY_RGB: [number, number, number] = [138, 132, 104];
/** Surface parking recovered by parking reform (#130), on the change map. */
export const PARKING_RGB: [number, number, number] = [64, 150, 160];

/** Right-sizing tiers on the change map (issue #128), by RS_TIER: stabilize, reinvent, transform. Blue, orange and a
 *  dark reddish purple (the Okabe-Ito set), so the three stay apart under color blindness; transform cells that empty
 *  are also striped. */
export const TIER_RGB: Record<number, [number, number, number]> = { 1: [0, 114, 178], 2: [230, 159, 0], 3: [128, 36, 112] };
export const TIER_LABELS: Record<number, string> = { 1: 'Stabilize', 2: 'Reinvent', 3: 'Transform' };
export const TIER_HELP: Record<number, string> = {
  1: 'Right-sizing: the least distressed cells, which keep their services and take in residents who move.',
  2: 'Right-sizing: cells with some distress, kept and rebuilt in place.',
  3: 'Right-sizing: the most distressed cells (few residents, little floor area, vacant land or parking, long streets per resident). Residents leave first and the land takes a new use. Striped when the cell empties.',
};

/** Center tiers (markers, labels, center list, walksheds): the same three steps of the zone ramp
 *  that the centers' zones use (T4, T5, T6), so a center's dot matches its map color. Never red. */
export const TIER_COLORS: Record<'core' | 'town' | 'neighborhood', string> = {
  core: ZONE_COLORS[6], town: ZONE_COLORS[5], neighborhood: ZONE_COLORS[4],
};

/** The green that marks new development on every map and card (the middle of CHANGE_RAMP). */
export const NEW_GREEN = '#2a9670';

/** Loss color for a cell that loses `share` (0-1) of its residents. */
export function lossColor(share: number): [number, number, number] {
  return ramp(Math.sqrt(Math.min(Math.max(share, 0), 1)), LOSS_RAMP);
}

/** Transit network generators (sim/transport.ts): one color each, drawn over a white halo so
 *  any of them reads on any map mode. Named in the legend and the comparison table. */
export const GENERATOR_COLORS: Record<'fourstep' | 'slime' | 'ot', string> = {
  fourstep: '#1d4f91',
  slime: '#0b6e69',
  ot: '#2b2238',
};

/**
 * Route colors for the designed transit network (#158): the busiest routes each take one, in rank order, whichever
 * generator drew them (the method is named in the legend, not by color). Six hues, the most a categorical set can hold
 * apart for the common color-vision deficiencies (palette.test.ts measures it) and still read on the terrain under a white
 * halo; no red, which means removal in this app. Each route also carries its label. Routes beyond the sixth are drawn in
 * `TRANSIT_NEUTRAL`.
 */
export const TRANSIT_ROUTE_COLORS = ['#0072b2', '#e69f00', '#35978f', '#8c510a', '#56b4e9', '#a6761d'] as const;
/** The rest of a busy network: a dark violet-gray, apart from today's frequent transit gray. */
export const TRANSIT_NEUTRAL = '#4a4560';
/** Line width in screen pixels for each load class, quietest first (the map and the legend draw the same five). */
export const TRANSIT_WIDTHS = [3, 5, 7, 9, 12] as const;
/** Stop rings, the squares and the core mark: the ink of the network layer. */
export const TRANSIT_INK = '#2b2238';

/** Today's frequent transit (#159): a route with no color in its feed, or a red one (red means removal in this app), is drawn in this neutral gray. */
export const FREQUENT_NEUTRAL = '#6b7280';

/**
 * The line color for one of today's frequent routes: its agency's color, muted toward gray so it sits under the designed network,
 * or the neutral gray when the feed gives none, or gives a red-family color (hue under 25 or over 325 degrees), or one too pale to see.
 */
export function frequentColor(hex: string | null): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  if (!m) return FREQUENT_NEUTRAL;
  const [r, g, b] = [m[1], m[2], m[3]].map((v) => parseInt(v, 16));
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn, l = (mx + mn) / 2;
  if (l > 0.85) return FREQUENT_NEUTRAL;
  if (d > 0.1) {
    const R = r / 255, G = g / 255, B = b / 255;
    const h = 60 * (mx === R ? ((G - B) / d + 6) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4);
    if (h < 25 || h > 325) return FREQUENT_NEUTRAL;
  }
  const gray = [0x6b, 0x72, 0x80];
  return '#' + [r, g, b].map((v, k) => Math.round(v * 0.7 + gray[k] * 0.3).toString(16).padStart(2, '0')).join('');
}

export const GENERATOR_LABELS: Record<'fourstep' | 'slime' | 'ot', string> = {
  fourstep: 'Four-step model',
  slime: 'Slime mold',
  ot: 'Optimal transport',
};
