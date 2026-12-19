import { describe, expect, it } from 'vitest';
import { localRoutes } from '../src/sim/cleanSlate';
import { runSimulation } from '../src/sim/model';
import { params, town } from './fixtures';

const near = (stops: number[], x: number, y: number, r = 1) => {
  for (let s = 0; s < stops.length; s += 2) if (Math.hypot(stops[s] - x, stops[s + 1] - y) <= r) return true;
  return false;
};

describe('localRoutes', () => {
  const sites: { tier: 'core' | 'town' | 'neighborhood'; xy: [number, number] }[] = [
    { tier: 'core', xy: [0, 0] },
    { tier: 'town', xy: [2400, 0] },
    { tier: 'neighborhood', xy: [800, 0] },
    { tier: 'neighborhood', xy: [800, 800] },
    { tier: 'neighborhood', xy: [3200, 0] },
  ];

  it('joins every neighborhood center to the network that reaches a hub', () => {
    const { routes, stops } = localRoutes(sites, 400);
    expect(routes.length).toBe(3 * 4);
    for (const s of sites.filter((q) => q.tier === 'neighborhood')) expect(near(stops, s.xy[0], s.xy[1])).toBe(true);
    // Walk the route graph from the hubs: every neighborhood is reached.
    const reached = new Set(['0,0', '2400,0']);
    for (let again = true; again; ) {
      again = false;
      for (let j = 0; j < routes.length; j += 4) {
        const a = `${routes[j]},${routes[j + 1]}`, b = `${routes[j + 2]},${routes[j + 3]}`;
        if (reached.has(a) && !reached.has(b)) { reached.add(b); again = true; }
      }
    }
    for (const s of sites) expect(reached.has(`${s.xy[0]},${s.xy[1]}`)).toBe(true);
  });

  it('spaces stops by the requested distance, and is deterministic', () => {
    const wide = localRoutes(sites, 800), tight = localRoutes(sites, 200);
    expect(tight.stops.length).toBeGreaterThan(wide.stops.length);
    expect(localRoutes(sites, 400)).toEqual(localRoutes(sites, 400));
  });

  it('has nothing to link without a hub', () => {
    expect(localRoutes(sites.filter((s) => s.tier === 'neighborhood'), 400).routes).toEqual([]);
  });
});

describe('clean slate neighborhood bus routes', () => {
  const d = town();
  const run = (bus: boolean, spacing = 400) =>
    runSimulation(d, params((p) => { p.plan = 'clean'; p.clean.localBus = bus; p.clean.localStopSpacing = spacing; }));

  it('serves every neighborhood center and raises bus access', () => {
    const on = run(true), off = run(false);
    expect(off.localRoutes).toEqual([]);
    expect(on.localRoutes!.length).toBeGreaterThan(0);
    for (const c of on.centers.filter((q) => q.tier === 'neighborhood'))
      expect(near([...on.localStops!, ...on.stops], c.x, c.y, 60)).toBe(true);
    expect(on.proposed.transitShare).toBeGreaterThanOrEqual(off.proposed.transitShare);
    // Trunk corridors, zoning and homes are unchanged.
    expect(on.corridors).toEqual(off.corridors);
    expect(Array.from(on.zone)).toEqual(Array.from(off.zone));
  });

  it('is deterministic, and closer stops cover at least as many residents', () => {
    expect(run(true).proposed.transitShare).toBe(run(true).proposed.transitShare);
    expect(run(true, 200).proposed.transitShare).toBeGreaterThanOrEqual(run(true, 800).proposed.transitShare);
  });
});
