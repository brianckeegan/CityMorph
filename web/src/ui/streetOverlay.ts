/**
 * The street-space overlay's card in the settings panel's Overlays section (issue #126): a switch (every
 * level), and from Intermediate the mode, the calm cell size and the share of the interior street reclaimed.
 */
import { DEFAULT_STREET, STREET_CELL } from '../sim/presets';
import type { Params, StreetMode } from '../types';
import { type Slider, el, fieldHead, fmt, slider, toggle } from './dom';
import { HELP } from './help';
import { lv } from './levels';
import { onlyIn } from './plans';

const MODES: [StreetMode, string][] = [['filters', 'Filters'], ['superblocks', 'Superblocks']];

export interface StreetCard {
  root: HTMLElement;
  sliders: Record<string, Slider>;
  toggles: Record<string, { set: (v: boolean) => void }>;
  /** Repaint from the settings (after a profile, a link or a saved plan sets them). */
  paint: () => void;
}

/** `note` is shown while the plan on the map cannot use the overlay (a clean slate or growth plan off the superblock pattern). */
export function streetCard(p: Params, change: () => void): StreetCard {
  const sliders: Record<string, Slider> = {};
  const box = el('div', { class: 'feature overlay-card', 'data-overlay': 'street' }, el('div', { class: 'feature-name' }, 'Street space'));
  const sw = toggle('Street space', p.street.on, (on) => { p.street.on = on; paint(); change(); }, HELP['overlay.street']);
  const mode = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': 'Street space mode' });
  const buttons = MODES.map(([value, text]) => {
    const b = el('button', { type: 'button', role: 'radio' }, text);
    b.addEventListener('click', () => { p.street.mode = value; paint(); change(); });
    return { b, value };
  });
  mode.append(...buttons.map((x) => x.b));
  const modeField = el('div', {}, fieldHead('Mode', HELP['street.mode']), mode);
  const size = slider({ label: 'Calm cell size', min: STREET_CELL.min, max: STREET_CELL.max, step: STREET_CELL.step, value: p.street.cellSize ?? DEFAULT_STREET.cellSize,
    kind: 'length', format: fmt.len, help: HELP['street.cellSize'], onInput: (v) => { p.street.cellSize = v; change(); } });
  const reclaim = slider({ label: 'Street space reclaimed', min: 0, max: 1, step: 0.05, value: p.street.reclaim, format: fmt.pct,
    help: HELP['street.reclaim'], onInput: (v) => { p.street.reclaim = v; change(); } });
  onlyIn(size.root, 'repair'); // the superblock pattern sets the size in a new city
  sliders['street.cellSize'] = size;
  sliders['street.reclaim'] = reclaim;
  const more = [modeField, size.root, reclaim.root];
  for (const m of more) lv('overlay.street.more', m);
  lv('overlay.street', sw.root);
  box.append(sw.root, ...more);

  function paint(): void {
    sw.set(p.street.on);
    for (const x of buttons) {
      x.b.classList.toggle('on', x.value === p.street.mode);
      x.b.setAttribute('aria-checked', String(x.value === p.street.mode));
    }
    size.set(p.street.cellSize);
    reclaim.set(p.street.reclaim);
    for (const m of more) m.classList.toggle('disabled', !p.street.on);
    for (const input of box.querySelectorAll('input[type=range], button[role=radio]')) (input as HTMLInputElement).disabled = !p.street.on;
  }
  paint();
  return { root: box, sliders, toggles: { street: sw }, paint };
}
