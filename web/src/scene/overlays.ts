import type { CityBundle } from '../data/load';
import type { Params, SimResult, StreetNetwork } from '../types';
import { FLAG_RETREAT, FLAG_VIEW_PARK } from '../types';
import { lossShare } from '../sim/loss';
import { mitigatedCells } from '../sim/mitigate';
import { exposureMaps, hazardCell } from '../sim/hazards';
import { withRelocation } from '../sim/relocate';
import {
  ACCESS_RAMP, CHANGE_RAMP, DOMAIN_COLORS, FOOTPRINT_RAMP, hazardColor, SITING_RAMP, FLOOD_COLORS, PENALTY_RAMP, ROAD_STYLE, SECTOR_COLORS, SUIT_RAMP, WATER,
  ZONE_COLORS, TIER_COLORS, GREENWAY_RGB, PARKING_RGB, TIER_RGB, STREET_CALM_RGB, STREET_FILTER, STREET_PERIMETER, STREET_RECLAIM_RGB, lossColor, ramp,
} from './palette';
import { CELL_PX, type Terrain } from './terrain';
import { isCityCell } from '../sim/today';

export type MapMode = 'none' | 'zones' | 'sectors' | 'domains' | 'penalty' | 'suitability' | 'change' | 'siting' | 'hazards' | 'footprint' | 'access' | 'water' | 'street';

export interface OverlayState {
  mode: MapMode;
  flood: boolean;
  buffers: boolean;
  openSpace: boolean;
  roads: boolean;
  walksheds: boolean;
  viewCorridors: boolean;
  /** The designed transit network (sim/transport.ts). */
  transit: boolean;
  /** Today's frequent transit (#159), drawn by scene/frequent.ts, not by the painter. Off by default. */
  frequent: boolean;
}

/** Map modes that show retreat cells striped. 'change' paints them by loss; 'hazards' draws its own retreat. */
const RETREAT_MARKED = new Set<MapMode>(['zones', 'sectors', 'domains', 'penalty', 'suitability', 'siting']);

/** Overlay (#127): colors of the blue-green network map. */
export const WATER_NET = {
  corridor: [120, 176, 196] as [number, number, number], // light blue-teal, apart from the new-development green (#133)
  line: [[130, 190, 225], [60, 130, 200], [25, 80, 165]] as [number, number, number][],
  storage: [20, 60, 140] as [number, number, number],
};

const hex = (c: string): [number, number, number] => [
  parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16),
];

/**
 * Paints the three draped terrain layers. Each is redrawn only when its inputs change:
 * the basemap when open space is toggled, the vector overlay when layers or buffer
 * settings change, and the per-cell layer on every model result.
 */
export class OverlayPainter {
  private baseKey = '';
  private overlayKey = '';
  private netRef: StreetNetwork | null = null;
  private filterRef: number[] | null = null;

  constructor(private terrain: Terrain, private city: CityBundle) {}

  /**
   * `blank` hides what OpenStreetMap says is built today (streets, ditches, parks):
   * a clean-slate plan is drawn on the bare landform.
   */
  paint(state: OverlayState, result: SimResult | null, params: Params, blank = false): void {
    if (blank) state = { ...state, openSpace: false, roads: false };
    const baseKey = String(state.openSpace);
    if (baseKey !== this.baseKey) {
      this.baseKey = baseKey;
      this.paintBase(state.openSpace);
    }
    const { stream, lake, flood, views } = params.penalties;
    // The designed network (scene/transit.ts) replaces the clean slate's own trunk corridors when shown; neighborhood routes stay.
    const trunk = !state.transit;
    const transit = blank && result ? { corridors: trunk ? result.corridors : [], stops: trunk ? result.stops : [], localRoutes: result.localRoutes ?? [], localStops: result.localStops ?? [] } : null;
    const net = blank ? result?.network ?? null : null;
    if (net !== this.netRef) { this.netRef = net; this.overlayKey = ''; }
    // Street space: the perimeter roads and the modal filters draw on the vector layer while that map is showing.
    const filters = state.mode === 'street' ? result?.street?.filters ?? null : null;
    if (filters !== this.filterRef) { this.filterRef = filters; this.overlayKey = ''; }
    const overlayKey = JSON.stringify([
      state.mode === 'street', transit, state.flood, state.buffers, state.roads, state.viewCorridors && views.weight > 0,
      state.buffers ? [stream.weight > 0 && stream.buffer, lake.weight > 0 && lake.buffer, flood.weight > 0 && flood.buffer] : 0,
    ]);
    if (overlayKey !== this.overlayKey) {
      this.overlayKey = overlayKey;
      this.paintOverlay(state, params, blank, transit, net, filters);
    }
    this.paintCells(state.mode, result, state.walksheds, blank, params);
  }

  private paintBase(openSpace: boolean): void {
    const ctx = this.terrain.baseCtx;
    const c = this.terrain.baseCanvas;
    ctx.drawImage(this.city.basemap, 0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(244, 241, 232, 0.18)'; // soften so overlays read clearly
    ctx.fillRect(0, 0, c.width, c.height);
    if (openSpace) {
      const k = c.width / this.terrain.width;
      ctx.fillStyle = 'rgba(110, 150, 85, 0.38)';
      ctx.beginPath();
      for (const rings of this.city.layers.open)
        for (const ring of rings)
          for (let j = 0; j < ring.length; j += 2) {
            const x = ring[j] * k, y = c.height - ring[j + 1] * k;
            if (j === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
      ctx.fill('evenodd');
    }
    this.terrain.commitBase();
  }

  private paintOverlay(
    state: OverlayState, params: Params, blank: boolean, transit: { corridors: number[]; stops: number[]; localRoutes: number[]; localStops: number[] } | null, net: StreetNetwork | null,
    filters: number[] | null = null,
  ): void {
    const { ctx, canvas } = this.terrain;
    const L = this.city.layers;
    const k = this.terrain.pxPerMeter;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    if (state.flood) for (const c of ['1', '2', '3', '4']) this.fillPolys(L.flood[c] ?? [], FLOOD_COLORS[c]);
    if (state.buffers) {
      const { stream, lake, flood } = params.penalties;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (stream.weight > 0) this.strokeLines(L.streams, `rgba(70, 130, 190, ${0.12 + 0.25 * stream.weight})`, 2 * stream.buffer * k);
      if (lake.weight > 0) this.strokePolys(L.lakes, `rgba(70, 130, 190, ${0.12 + 0.25 * lake.weight})`, 2 * lake.buffer * k);
      if (flood.weight > 0 && flood.buffer > 0)
        this.strokePolys(L.flood['2'] ?? [], `rgba(40, 95, 180, ${0.1 + 0.2 * flood.weight})`, 2 * flood.buffer * k);
    }
    this.fillPolys(L.lakes, WATER);
    this.strokeLines(L.streams, WATER, Math.max(2, 9 * k));
    if (!blank) this.strokeLines(L.ditches, 'rgba(93, 147, 196, 0.7)', Math.max(1, 3 * k));
    if (state.roads) {
      for (const cls of ['local', 'path', 'collector', 'arterial'] as const) {
        const st = ROAD_STYLE[cls];
        if (cls === 'path') ctx.setLineDash([3, 3]);
        this.strokeLines(L.roads[cls] ?? [], st.color, st.width * (cls === 'local' ? 1.4 : 1.6));
        ctx.setLineDash([]);
      }
    }
    ctx.setLineDash([14, 8]);
    this.strokePolys(L.boundary, 'rgba(40, 40, 50, 0.75)', 3);
    ctx.setLineDash([]);
    if (state.viewCorridors && params.penalties.views.weight > 0) this.paintViewCorridors();
    if (net) this.paintNetwork(net);
    if (state.mode === 'street') this.paintStreetSpace(filters);
    if (transit) this.paintTransit(transit.corridors, transit.stops, transit.localRoutes, transit.localStops);
    ctx.restore();
    this.terrain.commitOverlay();
  }

  private paintCells(mode: MapMode, r: SimResult | null, walksheds: boolean, blank: boolean, params: Params): void {
    const { nx, ny } = this.city.manifest;
    const px = this.terrain.cellPixels;
    px.fill(0);
    const K = CELL_PX, W = nx * K;
    const put = (row: number, col: number, a: number, b: number, rgb: readonly number[], alpha: number) => {
      const o = ((row * K + a) * W + col * K + b) * 4;
      px[o] = rgb[0]; px[o + 1] = rgb[1]; px[o + 2] = rgb[2]; px[o + 3] = alpha;
    };
    const f = this.city.cells.fields;
    const n = nx * ny;
    let maxChange = 1, maxReclaim = 0;
    if (r?.street && mode === 'street') for (let i = 0; i < n; i++) maxReclaim = Math.max(maxReclaim, r.street.reclaim[i]);
    if (r && mode === 'change') for (let i = 0; i < n; i++) maxChange = Math.max(maxChange, r.newFloor[i]);
    const shed = new Uint8Array(n); // 1 = neighborhood, 2 = town, 3 = core
    if (r && walksheds)
      for (const c of r.centers) {
        const tier = c.tier === 'core' ? 3 : c.tier === 'town' ? 2 : 1;
        for (let i = 0; i < n; i++) if (r.centerDist[c.index * n + i] <= 400) shed[i] = Math.max(shed[i], tier);
      }
    const fireBuf = mode === 'hazards' ? exposureMaps(this.city.cells, withRelocation(params)).fireBuffered : undefined;
    const mc = mitigatedCells(this.city.cells, params);
    const shedRgb: Record<number, [number, number, number]> = { 1: hex(TIER_COLORS.neighborhood), 2: hex(TIER_COLORS.town), 3: hex(TIER_COLORS.core) };
    for (let i = 0; i < n; i++) {
      if (!isCityCell(f.city[i]) || !r) continue;
      let rgb: [number, number, number] | null = null;
      let alpha = 0.55;
      let hatch = false;
      switch (mode) {
        case 'zones':
          rgb = r.zone[i] ? hex(ZONE_COLORS[r.zone[i]]) : null;
          // Unchanged sub-urban fabric recedes; intensified zones carry the picture.
          alpha = [0, 0.3, 0.45, 0.16, 0.55, 0.7, 0.8][r.zone[i]];
          break;
        case 'sectors':
          rgb = r.sector[i] ? hex(SECTOR_COLORS[r.sector[i]]) : null;
          alpha = r.sector[i] === 3 ? 0.2 : 0.62;
          break;
        case 'domains':
          rgb = r.domain[i] ? hex(DOMAIN_COLORS[r.domain[i]]) : null;
          break;
        case 'penalty':
          if (r.penalty[i] > 0.01) {
            rgb = ramp(r.penalty[i], PENALTY_RAMP);
            alpha = 0.25 + 0.5 * r.penalty[i];
          }
          break;
        case 'suitability':
          rgb = ramp(r.suitability[i] / 0.8, SUIT_RAMP);
          break;
        case 'footprint': {
          // Growth averaged over several runs: the chance a cell is built. A single run is all or nothing.
          const pr = r.growth?.ensemble ? r.growth.ensemble.probability[i] : r.newFloor[i] > 0 ? 1 : 0;
          if (pr > 0) { rgb = ramp(pr, FOOTPRINT_RAMP); alpha = 0.3 + 0.5 * pr; }
          break;
        }
        case 'access':
          // Overlay (#129): homes colored by how many of the chosen functions are within the travel time.
          if (r.access && (r.access.count[i] > 0 || r.access.missing[i] > 0)) {
            rgb = ramp(r.access.count[i] / r.access.categories.length, ACCESS_RAMP);
            alpha = 0.7;
          }
          break;
        case 'water': {
          // Overlay (#127): the blue-green network. Corridors in green-teal, drainage lines in blue (deeper where more water
          // gathers), storage zones in deep blue and striped.
          const wr = r.water;
          if (!wr) break;
          if (wr.storage[i]) { rgb = WATER_NET.storage; alpha = 0.75; hatch = true; }
          else if (wr.line[i]) { rgb = ramp(wr.flow[i], WATER_NET.line); alpha = 0.7 + 0.25 * wr.flow[i]; }
          else if (wr.corridor[i] > 0.02) { rgb = WATER_NET.corridor; alpha = 0.35 + 0.4 * wr.corridor[i]; }
          break;
        }
        case 'siting':
          if (r.siting[i] > 0) {
            rgb = ramp(r.siting[i], SITING_RAMP);
            alpha = 0.3 + 0.45 * r.siting[i];
          }
          break;
        case 'hazards': {
          const h = hazardCell(mc.fields, i, withRelocation(params), r.flags[i], fireBuf, mc.mitigation?.residual, mc.mitigation?.added100);
          if (!h) break;
          rgb = hazardColor(h.cls, h.strength);
          // Land under retreat is solid; exposed land that stays (retreat off, or below its share) is faint.
          alpha = h.retreat ? 0.8 : 0.4;
          hatch = h.cls === 'noise' || h.cls === 'mitigated' || h.cls === 'displaced' || h.cls === 'floodEst';
          break;
        }
        case 'street':
          // Street space: the calm interior, and where its street is given back, greener the more of the cell it frees.
          if (r.street?.calm[i]) {
            const t = Math.min(1, (r.street.reclaim[i] / maxReclaim) || 0);
            rgb = t > 0 ? [STREET_CALM_RGB[0] + (STREET_RECLAIM_RGB[0] - STREET_CALM_RGB[0]) * t, STREET_CALM_RGB[1] + (STREET_RECLAIM_RGB[1] - STREET_CALM_RGB[1]) * t, STREET_CALM_RGB[2] + (STREET_RECLAIM_RGB[2] - STREET_CALM_RGB[2]) * t] : STREET_CALM_RGB;
            alpha = 0.35 + 0.4 * t;
          }
          break;
        case 'change':
          if (r.newFloor[i] > 0) {
            rgb = ramp(Math.sqrt(r.newFloor[i] / maxChange), CHANGE_RAMP);
            alpha = 0.75;
          }
          // Retreat: the red half of the key, deeper where more of the cell's residents leave.
          if (r.flags[i] & FLAG_RETREAT) { const s = lossShare(f, r, i); rgb = lossColor(s); alpha = 0.6 + 0.3 * s; hatch = true; }
          // Right-sizing (issue #128): the three tiers, with new floor still green in a stabilize cell.
          if (r.rightsize?.tier[i] && !(r.rightsize.tier[i] === 1 && r.newFloor[i] > 0)) {
            const t = r.rightsize.tier[i];
            rgb = TIER_RGB[t]; alpha = [0, 0.2, 0.5, 0.7][t]; hatch = (r.flags[i] & FLAG_RETREAT) !== 0;
          }
          if (r.flags[i] & FLAG_VIEW_PARK) { rgb = GREENWAY_RGB; alpha = 0.8; }
          // Parking reform (#130): recovered parking, solid where it only turns green, striped over new floor area.
          if ((r.parkingRecovered?.[i] ?? 0) >= 0.05 && !(r.flags[i] & (FLAG_RETREAT | FLAG_VIEW_PARK))) {
            if (r.newFloor[i] > 0) hatch = true; else { rgb = PARKING_RGB; alpha = 0.55 + 0.35 * Math.min(1, r.parkingRecovered![i] * 2); }
          }
          break;
      }
      // Plan-coloring modes mark land under retreat with stripes and a red tint, so it reads without the change map.
      if (r.flags[i] & FLAG_RETREAT && RETREAT_MARKED.has(mode)) {
        const lc = lossColor(lossShare(f, r, i));
        rgb = rgb ? [rgb[0] * 0.6 + lc[0] * 0.4, rgb[1] * 0.6 + lc[1] * 0.4, rgb[2] * 0.6 + lc[2] * 0.4] : lc;
        alpha = Math.max(alpha, 0.5);
        hatch = true;
      }
      if (shed[i]) {
        const t = shedRgb[shed[i]];
        rgb = rgb ? [(rgb[0] + t[0]) / 2, (rgb[1] + t[1]) / 2, (rgb[2] + t[2]) / 2] : t;
        alpha = Math.max(alpha, 0.35);
      }
      if (!rgb) continue;
      const row = (i / nx) | 0, col = i % nx, A = alpha * 255;
      for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) {
        // Aviation noise: diagonal stripes, so it reads without color.
        if (hatch && (a + b + ((row + col) % 2) * 2) % 4 < 2) put(row, col, a, b, rgb, A * 0.35);
        else put(row, col, a, b, rgb, A);
      }
    }
    if (r && blank && mode !== 'none') this.paintStreets(r, put);
    this.terrain.commitCells();
  }

  /** Clean slate: the new street grid along cell edges. */
  private paintStreets(r: SimResult, put: (row: number, col: number, a: number, b: number, rgb: readonly number[], alpha: number) => void): void {
    const { nx, ny } = this.city.manifest;
    const K = CELL_PX;
    const street = [246, 243, 236];
    for (let i = 0; i < nx * ny; i++) {
      const e = r.streets[i];
      if (!e) continue;
      const row = (i / nx) | 0, col = i % nx;
      for (let t = 0; t < K; t++) {
        if (e & 1) put(row, col, 0, t, street, 235);
        if (e & 8) put(row, col, K - 1, t, street, 235);
        if (e & 2) put(row, col, t, 0, street, 235);
        if (e & 4) put(row, col, t, K - 1, street, 235);
      }
    }
  }

  /** Clean slate and growth with a non-square pattern: the street network's segments. */
  private paintNetwork(net: StreetNetwork): void {
    const { ctx } = this.terrain;
    const k = this.terrain.pxPerMeter;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(246, 243, 236, 0.92)';
    ctx.lineWidth = Math.max(1, 11 * k);
    ctx.beginPath();
    for (let e = 0; e < net.edges.length; e += 2) {
      const a = net.edges[e], b = net.edges[e + 1];
      const [x0, y0] = this.terrain.px(net.nodes[a * 2], net.nodes[a * 2 + 1]);
      const [x1, y1] = this.terrain.px(net.nodes[b * 2], net.nodes[b * 2 + 1]);
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    ctx.stroke();
  }

  /** Street space: the collectors and arterials that form the perimeter, drawn heavy, and a mark at each modal filter. */
  private paintStreetSpace(filters: number[] | null): void {
    const { ctx } = this.terrain;
    const L = this.city.layers;
    const k = this.terrain.pxPerMeter;
    ctx.lineCap = 'round';
    for (const cls of ['collector', 'arterial'] as const) this.strokeLines(L.roads[cls] ?? [], STREET_PERIMETER, Math.max(2, (cls === 'arterial' ? 16 : 11) * k));
    if (!filters) return;
    ctx.fillStyle = STREET_FILTER;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, 5 * k);
    for (let j = 0; j < filters.length; j += 2) {
      const [x, y] = this.terrain.px(filters[j], filters[j + 1]);
      const h = Math.max(2.5, 17 * k);
      ctx.beginPath();
      ctx.rect(x - h / 2, y - h / 2, h, h);
      ctx.fill();
      ctx.stroke();
    }
  }

  /** Clean slate: transit corridors linking the core and town centers, with their stops. */
  private paintTransit(corridors: number[], stops: number[], localRoutes: number[], localStops: number[]): void {
    const { ctx } = this.terrain;
    const k = this.terrain.pxPerMeter;
    ctx.lineCap = 'round';
    const segs = (color: string, width: number, lines = corridors, dash: number[] = []) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.beginPath();
      for (let j = 0; j < lines.length; j += 4) this.tracePath(lines.slice(j, j + 4), false);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    // Neighborhood routes first, lighter and thinner than the trunk corridors.
    segs('#3f8f8a', Math.max(2.5, 17 * k), localRoutes, [Math.max(6, 50 * k), Math.max(4, 30 * k)]);
    for (let j = 0; j < localStops.length; j += 2) {
      const [x, y] = this.terrain.px(localStops[j], localStops[j + 1]);
      ctx.beginPath();
      ctx.arc(x, y, Math.max(2.5, 18 * k), 0, Math.PI * 2);
      ctx.fillStyle = '#e8f6f4';
      ctx.fill();
      ctx.lineWidth = Math.max(1, 5 * k);
      ctx.strokeStyle = '#3f8f8a';
      ctx.stroke();
    }
    segs('rgba(255, 255, 255, 0.85)', Math.max(4, 26 * k));
    segs('#343042', Math.max(2, 14 * k));
    for (let j = 0; j < stops.length; j += 2) {
      const [x, y] = this.terrain.px(stops[j], stops[j + 1]);
      ctx.beginPath();
      ctx.arc(x, y, Math.max(3, 22 * k), 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, 7 * k);
      ctx.strokeStyle = '#343042';
      ctx.stroke();
    }
  }

  private paintViewCorridors(): void {
    const L = this.city.layers;
    const { ctx } = this.terrain;
    ctx.strokeStyle = 'rgba(120, 70, 150, 0.16)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    for (const [vi, ti] of L.sightlines) {
      const [ax, ay] = this.terrain.px(L.viewpoints[vi][0], L.viewpoints[vi][1]);
      const [bx, by] = this.terrain.px(L.viewTargets[ti][0], L.viewTargets[ti][1]);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
  }

  // --- primitives --------------------------------------------------------------------
  private tracePath(flat: number[], close: boolean): void {
    const { ctx } = this.terrain;
    for (let j = 0; j < flat.length; j += 2) {
      const [x, y] = this.terrain.px(flat[j], flat[j + 1]);
      if (j === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (close) ctx.closePath();
  }

  private fillPolys(polys: number[][][], color: string): void {
    const { ctx } = this.terrain;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const rings of polys) for (const ring of rings) this.tracePath(ring, true);
    ctx.fill('evenodd');
  }

  private strokePolys(polys: number[][][], color: string, width: number): void {
    const { ctx } = this.terrain;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const rings of polys) for (const ring of rings) this.tracePath(ring, true);
    ctx.stroke();
  }

  private strokeLines(lines: number[][], color: string, width: number): void {
    const { ctx } = this.terrain;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const ln of lines) this.tracePath(ln, false);
    ctx.stroke();
  }
}
