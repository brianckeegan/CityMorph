import type { CityBundle } from '../data/load';
import type { Params, SimResult } from '../types';
import { FLAG_RETREAT, FLAG_VIEW_PARK } from '../types';
import {
  CHANGE_RAMP, DOMAIN_COLORS, SITING_RAMP, FLOOD_COLORS, PENALTY_RAMP, ROAD_STYLE, SECTOR_COLORS, SUIT_RAMP, WATER,
  ZONE_COLORS, ramp,
} from './palette';
import type { Terrain } from './terrain';

export type MapMode = 'none' | 'zones' | 'sectors' | 'domains' | 'penalty' | 'suitability' | 'change' | 'siting';

export interface OverlayState {
  mode: MapMode;
  flood: boolean;
  buffers: boolean;
  openSpace: boolean;
  roads: boolean;
  walksheds: boolean;
  viewCorridors: boolean;
}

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

  constructor(private terrain: Terrain, private city: CityBundle) {}

  paint(state: OverlayState, result: SimResult | null, params: Params): void {
    const baseKey = String(state.openSpace);
    if (baseKey !== this.baseKey) {
      this.baseKey = baseKey;
      this.paintBase(state.openSpace);
    }
    const { stream, lake, flood, views } = params.penalties;
    const overlayKey = JSON.stringify([
      state.flood, state.buffers, state.roads, state.viewCorridors && views.weight > 0,
      state.buffers ? [stream.weight > 0 && stream.buffer, lake.weight > 0 && lake.buffer, flood.weight > 0 && flood.buffer] : 0,
    ]);
    if (overlayKey !== this.overlayKey) {
      this.overlayKey = overlayKey;
      this.paintOverlay(state, params);
    }
    this.paintCells(state.mode, result, state.walksheds);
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

  private paintOverlay(state: OverlayState, params: Params): void {
    const { ctx, canvas } = this.terrain;
    const L = this.city.layers;
    const k = this.terrain.pxPerMeter;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    if (state.flood) for (const c of ['1', '2', '3']) this.fillPolys(L.flood[c] ?? [], FLOOD_COLORS[c]);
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
    this.strokeLines(L.ditches, 'rgba(93, 147, 196, 0.7)', Math.max(1, 3 * k));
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
    ctx.restore();
    this.terrain.commitOverlay();
  }

  private paintCells(mode: MapMode, r: SimResult | null, walksheds: boolean): void {
    const { nx, ny } = this.city.manifest;
    const px = this.terrain.cellPixels;
    px.fill(0);
    const f = this.city.cells.fields;
    const n = nx * ny;
    let maxChange = 1;
    if (r && mode === 'change') for (let i = 0; i < n; i++) maxChange = Math.max(maxChange, r.newFloor[i]);
    const shed = new Uint8Array(n); // 1 = neighborhood, 2 = town, 3 = core
    if (r && walksheds)
      for (const c of r.centers) {
        const tier = c.tier === 'core' ? 3 : c.tier === 'town' ? 2 : 1;
        for (let i = 0; i < n; i++) if (r.centerDist[c.index * n + i] <= 400) shed[i] = Math.max(shed[i], tier);
      }
    const shedRgb: Record<number, [number, number, number]> = { 1: [222, 125, 54], 2: [192, 57, 47], 3: [122, 35, 72] };
    for (let i = 0; i < n; i++) {
      if (f.city[i] < 0.5 || !r) continue;
      let rgb: [number, number, number] | null = null;
      let alpha = 0.55;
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
        case 'siting':
          if (r.siting[i] > 0) {
            rgb = ramp(r.siting[i], SITING_RAMP);
            alpha = 0.3 + 0.45 * r.siting[i];
          }
          break;
        case 'change':
          if (r.newFloor[i] > 0) {
            rgb = ramp(Math.sqrt(r.newFloor[i] / maxChange), CHANGE_RAMP);
            alpha = 0.75;
          }
          if (r.flags[i] & FLAG_RETREAT) { rgb = [60, 120, 200]; alpha = 0.7; }
          if (r.flags[i] & FLAG_VIEW_PARK) { rgb = [70, 140, 70]; alpha = 0.8; }
          break;
      }
      if (shed[i]) {
        const t = shedRgb[shed[i]];
        rgb = rgb ? [(rgb[0] + t[0]) / 2, (rgb[1] + t[1]) / 2, (rgb[2] + t[2]) / 2] : t;
        alpha = Math.max(alpha, 0.35);
      }
      if (!rgb) continue;
      const o = i * 4;
      px[o] = rgb[0];
      px[o + 1] = rgb[1];
      px[o + 2] = rgb[2];
      px[o + 3] = alpha * 255;
    }
    this.terrain.commitCells();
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
