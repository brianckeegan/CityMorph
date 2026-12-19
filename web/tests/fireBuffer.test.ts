import { describe, expect, it } from 'vitest';
import { exposureLines, exposureMaps, hazardCell } from '../src/sim/hazards';
import { runSimulation } from '../src/sim/model';
import { hazardTown, params } from './fixtures';

const nx = 30;
const at = (c: number, r: number) => r * nx + c;
const withBuffer = (m: number) => params((q) => { q.exposure.fireBuffer = m; });

describe('wildfire fire buffer (flat offset)', () => {
  const d = hazardTown();

  it('at 0 m leaves exposure exactly as the mapped zones', () => {
    const m = exposureMaps(d, withBuffer(0));
    expect(m.fireBuffered).toBe(m.fire);
    expect(Array.from(m.fireBuffered)).toEqual(Array.from(m.fire));
    const run = (b: number) => runSimulation(d, params((q) => { q.exposure.fireBuffer = b; q.retreat.fire = 0.5; }));
    expect(run(0).proposed.fireBufferedResidents).toBe(run(0).proposed.fireResidents);
  });

  it('widens monotonically with the offset and never below the core', () => {
    let prev: Float32Array = new Float32Array(d.n);
    for (const b of [0, 100, 250, 400, 800, 2000]) {
      const m = exposureMaps(d, withBuffer(b));
      for (let i = 0; i < d.n; i++) {
        expect(m.fireBuffered[i]).toBeGreaterThanOrEqual(m.fire[i]);
        expect(m.fireBuffered[i]).toBeGreaterThanOrEqual(prev[i] - 1e-6);
      }
      prev = m.fireBuffered;
    }
  });

  it('counts built cells near wildland and leaves distant ones out', () => {
    const m = exposureMaps(d, withBuffer(400));
    expect(m.fire[at(22, 5)]).toBe(0);
    expect(m.fireBuffered[at(22, 5)]).toBeGreaterThan(0.15); // 200 m from the zone
    expect(m.fireBuffered[at(18, 5)]).toBe(0); // 600 m from the zone
    expect(m.fireBuffered[at(27, 5)]).toBe(1); // inside the zone
  });

  it('leaves retreat on the core zones only', () => {
    const run = (b: number) => runSimulation(d, params((q) => { q.exposure.fireBuffer = b; q.retreat.fire = 1; }));
    expect(Array.from(run(0).flags)).toEqual(Array.from(run(800).flags));
    expect(run(800).proposed.fireResidents).toBe(run(0).proposed.fireResidents);
    expect(run(800).proposed.fireBufferedResidents).toBeGreaterThanOrEqual(run(0).proposed.fireBufferedResidents);
  });

  it('shows the buffer in the inspector and on the hazard map, lighter than the core', () => {
    const p = withBuffer(400), m = exposureMaps(d, p);
    const lines = exposureLines(d.fields, at(22, 5), p, m.fireBuffered);
    expect(lines.some((l) => l.hazard === 'fire' && l.label.includes('{len:400}'))).toBe(true);
    expect(exposureLines(d.fields, at(22, 5), withBuffer(0), exposureMaps(d, withBuffer(0)).fireBuffered)).toHaveLength(0);
    const near = hazardCell(d.fields, at(22, 5), p, 0, m.fireBuffered);
    const core = hazardCell(d.fields, at(27, 5), p, 0, m.fireBuffered);
    expect(near?.cls).toBe('fire');
    expect(near!.strength).toBeLessThan(core!.strength);
  });
});
