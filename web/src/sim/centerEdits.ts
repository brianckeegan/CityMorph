/**
 * Editing centers by hand (issue #162), without the interface: what an add, a move, a removal or a tier change does to the
 * settings, so the map editor, the Step 3 list and the tests share one set of rules.
 *
 * Sprawl repair and the clean slate keep the user's edits in three settings: `excludedCenters` (the ids dropped),
 * `addedCenters` (centers placed by hand, ids `m<k>`) and `centerTiers` (the tier chosen for a computed center). The growth
 * plan keeps its hand-placed seeds in `growth.manual`, which a link has carried since #92 and still does, so old links load
 * unchanged; the editor edits it with the snapping rules of `sim/growth.ts`.
 */
import type { AddedCenter, CellData, CenterTier, ChosenCenter, Params, PlanMode } from '../types';
import { MAX_ADDED } from './presets';
import { seedGround, type ManualSeed } from './growth';
import { terrainScore } from './siting';

/** Everything an edit can change, so one undo restores it whole. */
export interface EditSnapshot {
  excluded: string[];
  added: AddedCenter[];
  tiers: Record<string, CenterTier>;
  manual: ManualSeed[] | null;
}

export function snapshot(p: Params): EditSnapshot {
  return {
    excluded: [...p.excludedCenters], added: p.addedCenters.map((a) => ({ ...a })), tiers: { ...p.centerTiers },
    manual: p.growth.manual ? p.growth.manual.map((m) => ({ ...m })) : null,
  };
}

/** Put a snapshot back, in place (controls hold on to the arrays and the objects). */
export function restore(p: Params, s: EditSnapshot): void {
  p.excludedCenters = [...s.excluded];
  p.addedCenters = s.added.map((a) => ({ ...a }));
  p.centerTiers = { ...s.tiers };
  p.growth.manual = s.manual ? s.manual.map((m) => ({ ...m })) : null;
}

/** The index of a hand-placed center from its id (`m<k>`), or -1. */
export function addedIndex(id: string): number {
  return /^m\d+$/.test(id) ? Number(id.slice(1)) : -1;
}

/** Centers that cannot be removed, moved or retiered: the clean slate's first core anchors the whole plan. */
export function locked(plan: PlanMode, c: ChosenCenter): boolean {
  return plan === 'clean' && c.index === 0 && c.tier === 'core' && !c.added;
}

/** Cells a center may be placed on in `p`'s plan: ground the plan would accept as a site (growth: where seeds may sit). */
export function editGround(d: CellData, p: Params): Uint8Array {
  if (p.plan === 'growth') return seedGround(d, p);
  const t = terrainScore(d, p, p.plan === 'clean');
  const ok = new Uint8Array(d.n);
  for (let i = 0; i < ok.length; i++) if (t[i] > 0.05) ok[i] = 1;
  return ok;
}

/** Place a center by hand (sprawl repair and the clean slate). Returns its id, or null when the plan holds as many as it can. */
export function addCenter(p: Params, x: number, y: number, tier: CenterTier): string | null {
  if (p.addedCenters.length >= MAX_ADDED) return null;
  p.addedCenters = [...p.addedCenters, { x, y, tier }];
  return `m${p.addedCenters.length - 1}`;
}

/** Remove a center: a hand-placed one is deleted, a computed one is dropped (and can be restored). */
export function removeCenter(p: Params, c: ChosenCenter): void {
  const k = addedIndex(c.id);
  if (k >= 0) p.addedCenters = p.addedCenters.filter((_, i) => i !== k);
  else if (!p.excludedCenters.includes(c.id)) p.excludedCenters = [...p.excludedCenters, c.id];
}

/** Move a center. A computed center that is moved becomes a hand-placed one (its id is dropped, its tier kept). Returns the new id, or null,
 *  changing nothing, when the plan holds as many hand-placed centers as it can. */
export function moveCenter(p: Params, c: ChosenCenter, x: number, y: number): string | null {
  const k = addedIndex(c.id);
  if (k >= 0) {
    p.addedCenters = p.addedCenters.map((a, i) => (i === k ? { ...a, x, y } : a));
    return c.id;
  }
  const id = addCenter(p, x, y, c.tier);
  if (!id) return null;
  removeCenter(p, c);
  const { [c.id]: _gone, ...rest } = p.centerTiers;
  p.centerTiers = rest;
  return id;
}

/** Give a center a tier. A computed center's choice is kept by id. */
export function setTier(p: Params, c: ChosenCenter, tier: CenterTier): void {
  const k = addedIndex(c.id);
  if (k >= 0) p.addedCenters = p.addedCenters.map((a, i) => (i === k ? { ...a, tier } : a));
  else p.centerTiers = { ...p.centerTiers, [c.id]: tier };
}

/** Bring a dropped center back, or every one (`id` null). */
export function restoreCenter(p: Params, id: string | null): void {
  p.excludedCenters = id === null ? [] : p.excludedCenters.filter((x) => x !== id);
}
