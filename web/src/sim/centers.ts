/** Step 3: which activity centers a repair plan builds around. */

import { type CellData, type CenterTier, type ChosenCenter, type Params } from '../types';
import { distinctNames, eligibleClusters } from './centerNames';
import { cellDistancesFrom, UNREACHABLE } from './network';
import { frequentSiting, scaffoldUse, sitingFactor } from './scaffold';
import { pickSites, sitingScore, SPACING } from './siting';
import { waterNetwork, waterSite } from './overlays/water';
import { WALK_DETOUR, WALK_LIMIT } from './standards';


export interface CenterPlan {
  centers: ChosenCenter[];
  dist: Uint16Array;
  siting: Float32Array;
}

/** The cell a hand-placed center (issue #162) sits in. */
export function addedCell(d: CellData, a: { x: number; y: number }): number {
  const { nx, ny, cellSize } = d.manifest;
  const col = Math.min(nx - 1, Math.max(0, Math.floor(a.x / cellSize))), row = Math.min(ny - 1, Math.max(0, Math.floor(a.y / cellSize)));
  return row * nx + col;
}

/** Walking distances (m) from `cell`, into `out`: on the walk network when the city has one, else by straight line. */
function distancesFrom(d: CellData, cell: number, out: Uint16Array): void {
  if (d.walk) { cellDistancesFrom(d.walk, cell, d.fields.snap, WALK_LIMIT, out, new Float32Array(d.walk.offsets.length - 1)); return; }
  const { nx, cellSize } = d.manifest;
  const cx = cell % nx, cy = Math.floor(cell / nx);
  for (let i = 0; i < out.length; i++) {
    const m = Math.hypot((i % nx) - cx, Math.floor(i / nx) - cy) * cellSize * WALK_DETOUR;
    out[i] = m <= WALK_LIMIT ? Math.round(m) : UNREACHABLE;
  }
}

export function chooseCenters(d: CellData, p: Params, penalty: Float32Array): CenterPlan {
  const { centers, cellSize, nx, streetNames } = d.manifest;
  const n = d.n;
  const tiers: CenterTier[] = [
    ...Array<CenterTier>(p.regionalCores).fill('core'),
    ...Array<CenterTier>(p.townCenters).fill('town'),
    ...Array<CenterTier>(p.neighborhoodCenters).fill('neighborhood'),
  ];
  const excluded = new Set(p.excludedCenters);
  const mode = d.walk ? p.centerSiting : 'activity';
  // Experiment (#160): favor sites near today's frequent stops (more where frequent lines meet); null with the option off or no frequent lines.
  const scaf = scaffoldUse(d, p);
  const near = scaf && scaf.siting > 0 ? sitingFactor(frequentSiting(d, scaf.src), scaf.siting) : null;
  // Issue #162: hand-placed centers come first, on top of the counts; the tier the user chose wins over the slot's.
  const added = p.addedCenters ?? [];
  const over = p.centerTiers ?? {};
  const addedCells = added.map((a) => addedCell(d, a));
  const addedChosen = (): ChosenCenter[] => added.map((a, k) => ({
    id: `m${k}`, index: k, name: `Added center ${k + 1}`, tier: a.tier, added: true,
    x: a.x, y: a.y, duPerAcre: 0, duPerAcreBefore: 0,
  }));
  const addedDist = (dist: Uint16Array) => addedCells.forEach((cell, k) => distancesFrom(d, cell, dist.subarray(k * n, (k + 1) * n)));

  if (mode === 'activity') {
    const eligible = eligibleClusters(d);
    const wn = p.water?.on ? waterNetwork(d, p.water, 'repair') : null; // overlay (#127): centers stay out of the blue-green network
    const ranked0 = centers
      .map((c, k) => {
        const col = Math.floor(c.x / cellSize), row = Math.floor(c.y / cellSize);
        const pen = penalty[row * nx + col] ?? 0;
        const base = c.activity * (1 - 0.8 * pen);
        const score = wn ? waterSite(wn, row * nx + col, base) : base;
        return { c, k, score: near ? score * near(row * nx + col) : score };
      })
      .filter((r) => (!wn || r.score > 0) && eligible.has(r.k))
      .sort((a, b) => b.score - a.score);
    // A cluster within the spacing of a hand-placed center gives way to it. One the user dropped still takes its place in the order,
    // so the others keep their tiers and no new center joins (F29).
    const ranked: ((typeof ranked0)[number] & { tier: CenterTier })[] = [];
    let slot = 0;
    for (const r of ranked0) {
      if (slot >= tiers.length) break;
      const tier = tiers[slot];
      if (excluded.has(`a${r.k}`)) { slot++; continue; }
      if (added.some((a) => Math.hypot(a.x - r.c.x, a.y - r.c.y) < SPACING[tier])) continue;
      ranked.push({ ...r, tier });
      slot++;
    }
    const dist = new Uint16Array((added.length + ranked.length) * n);
    addedDist(dist);
    ranked.forEach((r, slot) => dist.set(d.centerDist.subarray(r.k * n, (r.k + 1) * n), (added.length + slot) * n));
    return {
      centers: distinctNames([...addedChosen(), ...ranked.map((r, slot) => ({
        id: `a${r.k}`, index: added.length + slot, name: r.c.name, tier: over[`a${r.k}`] ?? r.tier, x: r.c.x, y: r.c.y, duPerAcre: 0, duPerAcreBefore: 0,
      }))], d),
      dist,
      siting: new Float32Array(n),
    };
  }

  const siting = sitingScore(d, p, mode);
  const excludedCells = new Set([...excluded].filter((id) => id.startsWith('c')).map((id) => Number(id.slice(1))));
  const sites = pickSites(d, siting, tiers, excludedCells, addedCells.map((cell, k) => ({ cell, tier: added[k].tier, score: siting[cell] })));
  const dist = new Uint16Array((added.length + sites.length) * n);
  addedDist(dist);
  const scratch = new Float32Array(d.walk!.offsets.length - 1);
  const chosen: ChosenCenter[] = addedChosen();
  for (const s of sites) {
    const slot = chosen.length;
    cellDistancesFrom(d.walk!, s.cell, d.fields.snap, WALK_LIMIT, dist.subarray(slot * n, (slot + 1) * n), scratch);
    const sid = d.fields.street ? d.fields.street[s.cell] : -1;
    const street = streetNames && sid >= 0 ? streetNames[sid] : null;
    chosen.push({
      id: `c${s.cell}`, index: slot, tier: over[`c${s.cell}`] ?? s.tier,
      name: street ? `${street} site` : `Site ${slot + 1 - added.length}`,
      x: ((s.cell % nx) + 0.5) * cellSize, y: (Math.floor(s.cell / nx) + 0.5) * cellSize,
      duPerAcre: 0, duPerAcreBefore: 0,
    });
  }
  return { centers: distinctNames(chosen, d), dist, siting };
}
