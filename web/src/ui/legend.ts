import {
  DOMAIN_COLORS, DOMAIN_LABELS, PENALTY_RAMP, SECTOR_COLORS, SECTOR_LABELS, SUIT_RAMP, CHANGE_RAMP, SITING_RAMP, ZONE_COLORS,
  ZONE_LABELS,
} from '../scene/palette';
import type { MapMode } from '../scene/overlays';
import { el } from './dom';

const rgb = (c: [number, number, number]) => `rgb(${c.map(Math.round).join(',')})`;

function swatches(colors: Record<number, string>, labels: Record<number, string>): HTMLElement[] {
  return Object.keys(labels).map((k) => el('div', { class: 'lg-row' },
    el('span', { class: 'sw', style: `background:${colors[Number(k)]}` }), labels[Number(k)]));
}

function gradient(stops: [number, number, number][], lo: string, hi: string): HTMLElement[] {
  return [
    el('div', { class: 'lg-grad', style: `background:linear-gradient(90deg,${stops.map(rgb).join(',')})` }),
    el('div', { class: 'lg-ends' }, el('span', {}, lo), el('span', {}, hi)),
  ];
}

export function renderLegend(host: HTMLElement, mode: MapMode, flood: boolean, clean = false): void {
  const title: Record<MapMode, string> = {
    none: 'Terrain', zones: 'Transect zones (proposed)', sectors: 'Sector map', domains: 'Repair domains (today)',
    penalty: 'Development penalty', suitability: 'Repair suitability', change: 'New floor area',
    siting: 'Center siting score',
  };
  const body: HTMLElement[] = [];
  switch (mode) {
    case 'zones': body.push(...swatches(ZONE_COLORS, ZONE_LABELS)); break;
    case 'sectors': body.push(...swatches(SECTOR_COLORS, SECTOR_LABELS)); break;
    case 'domains': body.push(...swatches(DOMAIN_COLORS, DOMAIN_LABELS)); break;
    case 'penalty': body.push(...gradient(PENALTY_RAMP, 'open to build', 'protected')); break;
    case 'suitability': body.push(...gradient(SUIT_RAMP, 'low', 'best sites')); break;
    case 'siting':
      body.push(...gradient(SITING_RAMP, 'rough or exposed', 'flat & clear'));
      body.push(el('div', { class: 'lg-note' }, 'Shown when centers are sited by terrain or blend (Step 3).'));
      break;
    case 'change':
      body.push(...gradient(CHANGE_RAMP, 'a little', 'a lot'));
      body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:rgb(70,140,70)' }), 'New view park'));
      body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:rgb(60,120,200)' }), 'Floodway retreat'));
      break;
  }
  if (flood) {
    body.push(el('div', { class: 'lg-sep' }));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:rgba(25,80,170,0.6)' }), 'Floodway'));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:rgba(60,125,200,0.5)' }), '100-year floodplain'));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:rgba(120,170,220,0.35)' }), '500-year floodplain'));
  }
  if (clean && mode !== 'none') {
    body.push(el('div', { class: 'lg-sep' }));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw', style: 'background:#f6f3ec;border:1px solid #ccc' }), 'New street grid'));
    body.push(el('div', { class: 'lg-row' }, el('span', { class: 'sw line', style: 'background:#343042' }), 'Transit corridor & stops'));
  }
  const blockScale = document.body.classList.contains('block-scale');
  const note = blockScale
    ? clean
      ? 'Block view: illustrative massing on the new grid; nothing of today\u2019s city is kept.'
      : 'Block view: gray = existing buildings, color = illustrative new massing.'
    : 'Regional view: prism heights drawn 3\u00d7 true scale.';
  host.replaceChildren(el('div', { class: 'lg-title' }, title[mode]), ...body, el('div', { class: 'lg-note' }, note));
}
