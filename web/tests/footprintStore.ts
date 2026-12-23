import { Footprints } from '../src/scene/footprints';

/** Existing buildings as axis-aligned boxes [x0, y0, x1, y1, height]. */
export function footprints(list: [number, number, number, number, number][]): Footprints {
  return new Footprints({
    coords: list.flatMap((b) => [b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]]),
    starts: list.map((_, i) => i * 4), heights: list.map((b) => b[4]),
  } as ConstructorParameters<typeof Footprints>[0]);
}
