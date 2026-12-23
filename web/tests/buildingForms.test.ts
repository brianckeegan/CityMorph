import { describe, expect, it } from 'vitest';
import { BLOCK_FORM, USES, classifyUse, formHeight, linerHeight, nativeForm, type Use } from '../src/scene/landUse';
import {
  DEPTH, SETBACK, placeMassings, pointInRing, rectCorners, rectFrame, rectsOverlap, type BlockInput, type Rect,
} from '../src/scene/placement';
import { footprints } from './footprintStore';
import { MAX_STORIES_SCALE, planSites, siteScore, type Site } from '../src/scene/redevelop';
import { runSimulation } from '../src/sim/model';
import { ZONE_STANDARDS } from '../src/sim/standards';
import { clampParams, defaultParams } from '../src/sim/presets';
import { SETTINGS } from '../src/share';
import { Domain, FLAG_NO_HOMES, FLAG_NUISANCE, Sector } from '../src/types';
import { params, town } from './fixtures';

const ring = (pts: [number, number][]) => [...pts, pts[0]].flatMap((p) => p);
const SQUARE = ring([[0, 0], [160, 0], [160, 100], [0, 100]]);
const INSET = [5.5, 5.5, 5.5, 5.5];
const block = (zone: number, use: Use, over: Partial<BlockInput> = {}): BlockInput =>
  ({ ring: SQUARE, inset: INSET, zone, stories: 4, id: 1, use, ...over });
const area = (r: number[]) => {
  let a = 0;
  for (let v = 0; v + 3 < r.length; v += 2) a += r[v] * r[v + 3] - r[v + 2] * r[v + 1];
  return Math.abs(a) / 2;
};

describe('use classification (#120)', () => {
  it('reads the domain, the sector and the zone residential share', () => {
    expect(classifyUse(Domain.Industrial, 4, Sector.G5, 0)).toBe('industrial');
    expect(classifyUse(Domain.SprawlResidential, 4, Sector.SD, 0)).toBe('industrial');
    expect(classifyUse(Domain.Walkable, 4, Sector.G5, FLAG_NUISANCE | FLAG_NO_HOMES)).toBe('industrial');
    expect(classifyUse(Domain.Commercial, 3, Sector.G5, 0)).toBe('commercial');
    expect(classifyUse(Domain.Commercial, 4, Sector.G5, 0)).toBe('commercial');
    expect(classifyUse(Domain.Commercial, 5, Sector.G5, 0)).toBe('mixed');
    expect(classifyUse(Domain.Commercial, 6, Sector.G5, 0)).toBe('mixed');
    // Campuses are civic land, which takes no new building, so they have no use of their own (#186).
    expect(classifyUse(Domain.Campus, 4, Sector.G5, 0)).toBe('residential');
    // Residential and walkable land follow the zone's non-residential share.
    expect(classifyUse(Domain.SprawlResidential, 3, Sector.G5, 0)).toBe('residential');
    expect(classifyUse(Domain.Walkable, 4, Sector.G5, 0)).toBe('residential');
    expect(classifyUse(Domain.Walkable, 5, Sector.G5, 0)).toBe('mixed');
    expect(classifyUse(Domain.Walkable, 6, Sector.G5, 0)).toBe('mixed');
    expect(classifyUse(Domain.Vacant, 4, Sector.G5, 0, 0.3)).toBe('commercial');
    expect(ZONE_STANDARDS[5].resShare).toBeLessThan(0.9); // the thresholds above rest on these shares
  });

  it('gives every cell one of the four uses', () => {
    for (const d of [0, 1, 2, 3, 4, 5, 6, 7])
      for (const z of [3, 4, 5, 6]) expect(USES).toContain(classifyUse(d, z, Sector.G5, 0));
  });
});

describe('form per use (#119, #120)', () => {
  it('keeps residential liners and courtyards exactly as before when no use or form is given', () => {
    for (const zone of [3, 4, 5, 6]) {
      const plain = placeMassings([{ ring: SQUARE, inset: INSET, zone, stories: 4, id: 3 }], null);
      const res = placeMassings([block(zone, 'residential', { id: 3 })], null);
      expect(res.map((q) => [q.cx, q.cy, q.w, q.d, q.h, q.tower])).toEqual(plain.map((q) => [q.cx, q.cy, q.w, q.d, q.h, q.tower]));
      for (const q of plain) {
        expect(q.form).toBe(q.tower ? 'tower' : 'liner');
        if (!q.tower) expect(q.h).toBeCloseTo(q.stories * 3.3, 9);
        if (!q.tower) expect(q.d).toBe(DEPTH[zone]);
      }
    }
  });

  it('draws commercial and office as block-sized buildings of two to four stories at a lower floor-area ratio', () => {
    const f = BLOCK_FORM.commercial;
    const rects = placeMassings([block(4, 'commercial', { stories: 6, targetFloor: 100_000 })], null);
    expect(rects.length).toBeGreaterThanOrEqual(1);
    expect(rects.length).toBeLessThanOrEqual(3);
    const foot = rects.reduce((t, q) => t + q.w * q.d, 0);
    expect(foot).toBeLessThanOrEqual(f.coverage * area(SQUARE) + 1);
    expect(foot).toBeGreaterThan(0.2 * area(SQUARE));
    for (const q of rects) {
      expect(q.form).toBe('block');
      expect(q.use).toBe('commercial');
      expect(q.stories).toBeGreaterThanOrEqual(2);
      expect(q.stories).toBeLessThanOrEqual(4);
      expect(q.w).toBeGreaterThan(DEPTH[4] * 2); // far wider than a liner is deep
      expect(q.d).toBeGreaterThan(DEPTH[4] * 2);
    }
    // Stacked tall liners in an urban-core block hold more per m2 of block than this form can.
    const liners = placeMassings([block(6, 'residential', { stories: 10 })], null);
    const far = (rs: Rect[]) => rs.reduce((t, q) => t + q.floor, 0) / area(SQUARE);
    expect(far(rects)).toBeLessThan(far(liners));
  });

  it('draws industrial and special-district land as low, wide sheds with yard space', () => {
    const f = BLOCK_FORM.industrial;
    const rects = placeMassings([block(3, 'industrial', { stories: 3, targetFloor: 100_000 })], null);
    expect(rects.length).toBeGreaterThanOrEqual(1);
    for (const q of rects) {
      expect(q.form).toBe('block');
      expect(q.stories).toBeLessThanOrEqual(2);
      expect(q.h).toBeLessThanOrEqual(formHeight('industrial', 2) + 1e-9);
      expect(q.h).toBeGreaterThanOrEqual(6);
    }
    const foot = rects.reduce((t, q) => t + q.w * q.d, 0);
    expect(foot).toBeLessThanOrEqual(f.coverage * area(SQUARE) + 1);
    expect(foot).toBeGreaterThan(0.3 * area(SQUARE)); // fills much of the block
    // Yard: every shed stays back from the curb by the transect setback plus the industrial yard.
    for (const q of rects) {
      const cs = rectCorners(q);
      for (let c = 0; c < 4; c++) {
        const x = cs[c * 2], y = cs[c * 2 + 1];
        const toCurb = Math.min(x, 160 - x, y, 100 - y);
        expect(toCurb).toBeGreaterThanOrEqual(INSET[0] + SETBACK[3] + f.extraSetback - 1e-6);
      }
    }
  });

  it('splits a long footprint into a few buildings with a fire gap', () => {
    const long = ring([[0, 0], [420, 0], [420, 120], [0, 120]]);
    const rects = placeMassings([{ ring: long, inset: INSET, zone: 3, stories: 2, id: 2, use: 'industrial' }], null);
    expect(rects.length).toBeGreaterThan(1);
    expect(rects.length).toBeLessThanOrEqual(4);
    for (const q of rects) expect(q.w).toBeLessThanOrEqual(BLOCK_FORM.industrial.maxLength + 1e-6);
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++)
        expect(rectsOverlap(rectFrame(rects[i]), rectFrame(rects[j]), BLOCK_FORM.industrial.gap - 1e-6)).toBe(false);
  });

  it('gives mixed use liners a taller ground floor', () => {
    const mixed = placeMassings([block(5, 'mixed', { stories: 5, id: 4 })], null).filter((q) => !q.tower);
    const resid = placeMassings([block(5, 'residential', { stories: 5, id: 4 })], null).filter((q) => !q.tower);
    expect(mixed.length).toBe(resid.length);
    mixed.forEach((q, k) => {
      expect(q.form).toBe('liner');
      expect(q.stories).toBe(resid[k].stories);
      expect(q.h).toBeGreaterThan(resid[k].h);
      expect(q.h).toBeCloseTo(linerHeight('mixed', q.stories), 9);
    });
  });

  it('keeps towers to residential and mixed urban-core blocks', () => {
    const big = ring([[0, 0], [160, 0], [160, 120], [0, 120]]);
    const tower = (use: Use) => placeMassings([{ ring: big, inset: INSET, zone: 6, stories: 8, id: 1, use }], null).some((q) => q.tower);
    expect(tower('residential')).toBe(true);
    expect(tower('commercial')).toBe(false);
    expect(tower('industrial')).toBe(false);
  });

  it('keeps every block building inside the block and behind the curb', () => {
    const L = ring([[0, 0], [200, 0], [200, 70], [70, 70], [70, 200], [0, 200]]);
    for (const use of USES) {
      const rects = placeMassings([{ ring: L, inset: [5.5, 5.5, 5.5, 5.5, 5.5, 5.5], zone: 4, stories: 4, id: 1, use, form: 'block' }], null);
      expect(rects.length).toBeGreaterThan(0);
      for (const q of rects) {
        const cs = rectCorners(q);
        for (let c = 0; c < 4; c++) expect(pointInRing(cs[c * 2], cs[c * 2 + 1], L)).toBe(true);
      }
    }
  });
});

describe('the block form among existing buildings (#183)', () => {
  it('replaces what is in its way and holds that floor area too', () => {
    // A single-story shed over most of the block, so no large building fits beside it.
    const shed = footprints([[20, 20, 140, 80, 4]]);
    const gone = new Set<number>();
    const rects = placeMassings([block(4, 'residential', { form: 'block', targetFloor: 9000 })], shed, Infinity, gone);
    expect([...gone]).toEqual([0]);
    expect(rects.reduce((t, q) => t + q.replaces, 0)).toBe(1);
    const drawn = rects.reduce((t, q) => t + q.floor, 0);
    expect(drawn).toBeGreaterThan(9000);
    const alone = placeMassings([block(4, 'residential', { form: 'block', targetFloor: 9000 })], footprints([]));
    expect(drawn).toBeGreaterThan(alone.reduce((t, q) => t + q.floor, 0));
  });

  it('takes the clear side of a block before it replaces anything', () => {
    const corner = footprints([[10, 10, 40, 30, 12]]);
    const gone = new Set<number>();
    const rects = placeMassings([block(4, 'residential', { form: 'block', targetFloor: 3000 })], corner, Infinity, gone);
    expect(rects.length).toBeGreaterThan(0);
    expect(gone.size).toBe(0);
  });
});

describe('concentrate new building (#119)', () => {
  /** A 3 x 3 neighborhood of blocks, one per cell, with a few commercial and industrial ones, and falling site scores. */
  const sites = (n = 9, floor = 6000): Site[] =>
    Array.from({ length: n }, (_, k) => ({
      id: k, district: 7, area: 14_000, use: k % 4 === 2 ? 'commercial' : k % 4 === 3 ? 'industrial' : 'residential' as Use,
      score: 0.9 - k * 0.07, floor,
    }));

  it('keeps every block as its native form at 0', () => {
    const p = planSites(sites(), 0);
    expect(p.every((s) => s.kept && !s.redevelop && s.scale === 1)).toBe(true);
    for (const s of p) expect(s.form).toBe(nativeForm(sites()[s.id].use));
    for (const s of p) expect(s.target).toBeCloseTo(6000, 6);
  });

  it('keeps fewer blocks as the setting rises, always the best sites first', () => {
    let last = Infinity;
    let prev: Set<number> | null = null;
    for (const c of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const p = planSites(sites(), c);
      const kept = new Set(p.filter((s) => s.kept).map((s) => s.id));
      expect(kept.size).toBeLessThanOrEqual(last);
      last = kept.size;
      if (prev) for (const id of kept) expect(prev.has(id)).toBe(true);
      prev = kept;
      // Ranked by score: the kept blocks are the first ids (scores fall with id).
      expect([...kept].sort((a, b) => a - b)).toEqual(Array.from({ length: kept.size }, (_, k) => k));
    }
    expect(last).toBeLessThan(9);
  });

  it('at 1 fills the fewest blocks that can hold the floor area, all redeveloped', () => {
    const list = sites();
    const p = planSites(list, 1);
    const kept = p.filter((s) => s.kept);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every((s) => s.redevelop && s.form === 'block')).toBe(true);
    const total = list.reduce((t, s) => t + s.floor, 0);
    const cap = (id: number) => list[id].area * BLOCK_FORM[list[id].use].coverage * BLOCK_FORM[list[id].use].maxStories;
    expect(kept.reduce((t, s) => t + cap(s.id), 0)).toBeGreaterThanOrEqual(total);
    // One fewer would not hold it.
    expect(kept.slice(0, -1).reduce((t, s) => t + cap(s.id), 0)).toBeLessThan(total);
  });

  it('moves the dropped blocks\' floor area onto the kept ones, inside the neighborhood', () => {
    const list = sites();
    const total = list.reduce((t, s) => t + s.floor, 0);
    for (const c of [0, 0.3, 0.7, 1]) {
      const p = planSites(list, c);
      expect(p.reduce((t, s) => t + s.target, 0)).toBeCloseTo(total, 4);
    }
    // Neighborhoods do not exchange floor.
    const two = [...sites(4).map((s) => ({ ...s, district: 1 })), ...sites(4).map((s, k) => ({ ...s, id: 10 + k, district: 2 }))];
    const p = planSites(two, 1);
    expect(p.filter((s) => s.id < 10).reduce((t, s) => t + s.target, 0)).toBeCloseTo(4 * 6000, 4);
    expect(p.filter((s) => s.id >= 10).reduce((t, s) => t + s.target, 0)).toBeCloseTo(4 * 6000, 4);
  });

  it('redevelops a growing share of the kept blocks, and scales liner storeys within a limit', () => {
    const list = sites(8).map((s) => ({ ...s, use: 'residential' as Use }));
    let last = -1;
    for (const c of [0, 0.25, 0.5, 0.75, 1]) {
      const p = planSites(list, c);
      const share = p.filter((s) => s.redevelop).length / p.filter((s) => s.kept).length;
      expect(share).toBeGreaterThanOrEqual(last);
      last = share;
      for (const s of p) expect(s.scale).toBeLessThanOrEqual(MAX_STORIES_SCALE);
    }
    expect(planSites(list, 0.5).some((s) => s.kept && !s.redevelop && s.scale > 1)).toBe(true);
  });

  it('ranks surface parking and dated single-story land above a built-up block', () => {
    expect(siteScore(0.6, 0.1, 4, 1)).toBeGreaterThan(siteScore(0, 0.45, 12, 0));
    expect(siteScore(0, 0, 0, 0)).toBeGreaterThanOrEqual(0);
    expect(siteScore(2, 0, 0, 1)).toBeLessThanOrEqual(1);
  });

  it('accounts for floor area: rendered floor tracks the target inside each form\'s storey range', () => {
    const b = { ring: SQUARE, inset: INSET, zone: 4, stories: 4, id: 1 } as const;
    for (const use of USES) {
      const f = BLOCK_FORM[use];
      for (const stories of [f.minStories, f.maxStories]) {
        // Ask for exactly what `stories` storeys of the full footprint hold.
        const probe = placeMassings([{ ...b, use, form: 'block', targetFloor: 1 }], null);
        const foot = probe.reduce((t, q) => t + q.w * q.d, 0);
        const want = foot * stories;
        const rects = placeMassings([{ ...b, use, form: 'block', targetFloor: want }], null);
        const got = rects.reduce((t, q) => t + q.floor, 0);
        expect(got).toBeGreaterThan(want * 0.99);
        expect(got).toBeLessThan(want * 1.01);
      }
      // Past the range the drawing is capped, and says so in its storeys (illustrative, not the model's floor area).
      const capped = placeMassings([{ ...b, use, form: 'block', targetFloor: 1e9 }], null);
      for (const q of capped) expect(q.stories).toBe(f.maxStories);
    }
  });
});

describe('settings and metrics (#119, #120)', () => {
  it('defaults to 0 (today\'s look), clamps to 0-1 and is carried by links', () => {
    const p = defaultParams(null, 100_000);
    expect(p.concentration).toBe(0);
    p.concentration = 3;
    expect(clampParams(p).concentration).toBe(1);
    p.concentration = -1;
    expect(clampParams(p).concentration).toBe(0);
    expect(SETTINGS.concentration).toMatchObject({ t: 'num', min: 0, max: 1 });
  });

  it('changes no model result at any value', () => {
    const d = town();
    const base = runSimulation(d, params((p) => { p.targetResidents = 2000; }));
    for (const c of [0.5, 1]) {
      const r = runSimulation(d, params((p) => { p.targetResidents = 2000; p.concentration = c; }));
      expect(r.proposed).toEqual(base.proposed);
      expect(Array.from(r.newFloor)).toEqual(Array.from(base.newFloor));
      expect(Array.from(r.residents)).toEqual(Array.from(base.residents));
      expect(Array.from(r.zone)).toEqual(Array.from(base.zone));
    }
  });
});
