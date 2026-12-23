/** Tiny DOM helpers: no framework, just typed element builders, plus one tooltip. */
import type { Help } from './help';
import { getLevel } from './levels';
import * as u from './units';
import { bindText, exactly, getUnits, nearestStop, onUnits, sliderStops, tpl, type SliderKind } from './units';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string> = {}, ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

export interface SliderOpts {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (v: number) => string;
  /** What the value measures. Length, distance, area and elevation sliders step in round numbers of the active unit system. */
  kind?: SliderKind;
  /** Explanation behind the label's info button, and inline when "Explain everything" is on. */
  help?: Help;
  /** A slider that runs below 0 and is not a provocation (a pull between two ends, such as spread out and clustered): it fills from its middle in the accent color. */
  bipolar?: boolean;
  onInput: (v: number) => void;
}

export interface Slider {
  root: HTMLElement;
  set: (v: number) => void;
  /** Swap the explanation (when it depends on other settings). */
  setHelp: (h: Help) => void;
  /** Move the lowest position the thumb can take (a slider with a provocation side, issue #121, hides it below the level that shows it). */
  setMin: (min: number) => void;
}

let uid = 0;

/** What each slider was built from, keyed by its root element: the generated settings reference reads it. */
export const sliderInfo = new WeakMap<HTMLElement, { min: number; max: number; step: number; format: (v: number) => string }>();

export function slider(o: SliderOpts): Slider {
  const id = `s${uid++}`;
  let cur = o.value;
  const dim = !!o.kind && o.kind !== 'none';
  // A unit-aware slider's input counts steps (an index into `stops`), so its steps can be uneven.
  let stops: number[] = [];
  const label = (v: number) => exactly(() => o.format(v));
  const out = el('output', { for: id, class: 'val' }, label(o.value));
  const input = el('input', {
    type: 'range', id, min: String(o.min), max: String(o.max), step: String(o.step), value: String(o.value),
  });
  const read = () => (dim ? stops[Number(input.value)] : Number(input.value));
  const place = () => { input.value = String(dim ? nearestStop(stops, cur) : cur); };
  // A slider whose range runs below 0 is a provocation slider (issue #121): the part below 0 is drawn in its own color,
  // and the value reads "Provocation: ..." while the thumb is there. No key sits under the track (issue #132).
  const paint = () => {
    const lo = Number(input.min), hi = Number(input.max);
    const at = (v: number) => (hi > lo ? ((v - lo) / (hi - lo)) * 100 : 0);
    const fill = at(Number(input.value));
    input.style.setProperty('--fill', `${fill}%`);
    const provoke = lo < 0 && hi > 0 && !o.bipolar;
    input.classList.toggle('provoke', provoke);
    input.classList.toggle('bipolar', !!o.bipolar && lo < 0 && hi > 0);
    if (o.bipolar && lo < 0 && hi > 0) {
      const zero = at(0);
      input.style.setProperty('--b-from', `${Math.min(zero, fill)}%`);
      input.style.setProperty('--b-to', `${Math.max(zero, fill)}%`);
    }
    if (provoke) {
      const zero = at(0);
      input.style.setProperty('--zero', `${zero}%`);
      // The accent fills from 0 to the thumb on the growth side; the provocation color fills from the thumb to 0 on the other.
      input.style.setProperty('--acc-from', `${zero}%`);
      input.style.setProperty('--acc-to', `${Math.max(zero, fill)}%`);
      input.style.setProperty('--prov-from', `${Math.min(zero, fill)}%`);
      input.style.setProperty('--prov-to', `${zero}%`);
    }
  };
  const rescale = () => {
    if (!dim) return;
    stops = sliderStops(getUnits(), o.kind!, o.min, o.max, o.step);
    input.min = '0';
    input.max = String(stops.length - 1);
    input.step = '1';
    place();
  };
  rescale();
  paint();
  input.addEventListener('input', () => {
    cur = read();
    out.textContent = label(cur);
    paint();
    o.onInput(cur);
  });
  // Units change the steps and the labels; the stored value itself never changes.
  onUnits(() => { rescale(); out.textContent = label(cur); paint(); });
  let help = o.help;
  const explainer = el('div', { class: 'explain' });
  const fillExplain = () => explainer.replaceChildren(...explain(help));
  fillExplain();
  const root = el('div', { class: 'slider' },
    el('div', { class: 'slider-head' },
      el('span', { class: 'label-with-info' }, el('label', { for: id }, o.label), help ? infoButton(() => help!, o.label) : null), out),
    input,
    help ? explainer : null,
  );
  sliderInfo.set(root, { min: o.min, max: o.max, step: o.step, format: label });
  return {
    root,
    set(v: number) {
      cur = v;
      place();
      out.textContent = label(v);
      paint();
    },
    setHelp(h: Help) {
      help = h;
      fillExplain();
    },
    setMin(min: number) {
      input.min = String(min);
      place();
      paint();
    },
  };
}

export function toggle(label: string, checked: boolean, onChange: (v: boolean) => void, help?: Help): { root: HTMLElement; set: (v: boolean) => void } {
  const input = el('input', { type: 'checkbox' });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  const text = el('span', {});
  bindText(text, () => tpl(label));
  const box = el('label', { class: 'toggle' }, input, text);
  const root = help
    ? el('div', { class: 'toggle-row' }, el('div', { class: 'label-with-info' }, box, infoButton(help, label)), explainBlock(help))
    : box;
  return { root, set: (v) => (input.checked = v) };
}

/** A small uppercase field label with an info button, and its inline explanation. */
export function fieldHead(text: string, help?: Help, attrs: Record<string, string> = {}): HTMLElement {
  const label = attrs.for ? el('label', { class: 'field-label', ...attrs }, text) : el('div', { class: 'field-label', ...attrs }, text);
  return el('div', { class: 'field-head' },
    el('div', { class: 'label-with-info' }, label, help ? infoButton(help, text) : null),
    help ? explainBlock(help) : null);
}

// ------------------------------------------------------------------------------- tooltips

/** The explanation's text and source, for a popover or an inline block. */
function explain(h: Help | undefined): (Node | string)[] {
  if (!h) return [];
  const text = el('span', {});
  bindText(text, () => tpl(h.text));
  // A plainer version for Beginner: both are in the page, and the stylesheet shows the one for the level.
  if (h.beginner) {
    const plain = el('span', { class: 'h-beginner' });
    bindText(plain, () => tpl(h.beginner!));
    text.className = 'h-full';
    return [text, plain, ...(h.source ? [' ', el('span', { class: 'source' }, h.source)] : [])];
  }
  return [text, ...(h.source ? [' ', el('span', { class: 'source' }, h.source)] : [])];
}

/** An inline explanation, shown only while "Explain everything" is on. */
export function explainBlock(h: Help): HTMLElement {
  return el('div', { class: 'explain' }, ...explain(h));
}

export type HelpSource = Help | (() => Help);

let tip: HTMLElement | null = null;
let owner: HTMLElement | null = null;
let pinned = false;

function tipNode(): HTMLElement {
  if (tip) return tip;
  tip = el('div', { class: 'tip', role: 'tooltip', id: 'cm-tip' });
  tip.hidden = true;
  document.body.append(tip);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && owner) hideTip();
  });
  // A tap or click anywhere else closes it; so does scrolling the panel underneath.
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (owner && !owner.contains(t) && !tip!.contains(t)) hideTip();
  }, true);
  document.addEventListener('scroll', (e) => { if (owner && !tip!.contains(e.target as Node)) hideTip(); }, true);
  return tip;
}

/** Show the one shared tooltip next to `anchor`, kept on screen. */
export function showTip(anchor: HTMLElement, help: Help, more: Node | null = null): void {
  const t = tipNode();
  t.replaceChildren(el('div', {}, tpl(getLevel() === 'beginner' && help.beginner ? help.beginner : help.text)), ...(help.source ? [el('div', { class: 'tip-source' }, help.source)] : []), ...(more ? [more] : []));
  t.classList.toggle('tip-more', !!more);
  if (owner && owner !== anchor) owner.removeAttribute('aria-describedby');
  owner = anchor;
  anchor.setAttribute('aria-describedby', t.id);
  t.hidden = false;
  const a = anchor.getBoundingClientRect();
  const w = t.offsetWidth, h = t.offsetHeight, m = 8;
  const x = Math.min(Math.max(m, a.left + a.width / 2 - w / 2), window.innerWidth - w - m);
  let y = a.bottom + 6;
  if (y + h > window.innerHeight - m) y = Math.max(m, a.top - h - 6);
  t.style.left = `${x}px`;
  t.style.top = `${y}px`;
}

export function hideTip(): void {
  if (!tip) return;
  tip.hidden = true;
  owner?.removeAttribute('aria-describedby');
  owner = null;
  pinned = false;
}

/** Explain `target` on mouse hover and keyboard focus (anchored at `anchor`). */
export function attachTip(target: HTMLElement, help: HelpSource, anchor: HTMLElement = target): void {
  const get = () => (typeof help === 'function' ? help() : help);
  target.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !pinned) showTip(anchor, get()); });
  target.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !pinned && owner === anchor) hideTip(); });
  target.addEventListener('focus', () => showTip(anchor, get()));
  target.addEventListener('blur', () => { if (owner === anchor) hideTip(); });
}

/** An "i" button that explains a setting or metric: on hover, on focus, and on tap or click (which pins it
 *  open until the next tap, click elsewhere, or Escape). `more` is added to the explanation once it is pinned, above Beginner. */
export function infoButton(help: HelpSource, label: string, more?: () => Node | null): HTMLButtonElement {
  const b = el('button', { type: 'button', class: 'info', 'aria-label': `About ${label}` }, 'i');
  const get = () => (typeof help === 'function' ? help() : help);
  attachTip(b, help);
  b.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (owner === b && pinned) hideTip();
    else {
      showTip(b, get(), getLevel() === 'beginner' ? null : more?.() ?? null);
      pinned = true;
    }
  });
  return b;
}

export const fmt = {
  int: (v: number) => Math.round(v).toLocaleString('en-US'),
  signed: (v: number) => `${v >= 0 ? '+' : '\u2212'}${Math.abs(Math.round(v)).toLocaleString('en-US')}`,
  pct: (v: number) => `${Math.round(v * 100)}%`,
  len: u.len,
  dist: u.dist,
  area: u.area,
  floor: u.floor,
  volume: u.volume,
  speed: u.speed,
  elev: u.elev,
  deg: (v: number) => `${v}\u00b0`,
  x: (v: number) => `\u00d7${v.toFixed(2)}`,
  weight: (v: number) => (v === 0 ? 'off' : v >= 1 ? 'prohibit' : `${Math.round(v * 100)}%`),
};
