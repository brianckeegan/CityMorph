/** Tiny DOM helpers: no framework, just typed element builders. */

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
  hint?: string;
  onInput: (v: number) => void;
}

export interface Slider {
  root: HTMLElement;
  set: (v: number) => void;
}

let uid = 0;

export function slider(o: SliderOpts): Slider {
  const id = `s${uid++}`;
  const out = el('output', { for: id, class: 'val' }, o.format(o.value));
  const input = el('input', {
    type: 'range', id, min: String(o.min), max: String(o.max), step: String(o.step), value: String(o.value),
  });
  const paint = () => {
    const t = (Number(input.value) - o.min) / (o.max - o.min);
    input.style.setProperty('--fill', `${t * 100}%`);
  };
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = o.format(v);
    paint();
    o.onInput(v);
  });
  paint();
  const root = el('div', { class: 'slider' },
    el('div', { class: 'slider-head' }, el('label', { for: id }, o.label), out),
    input,
    o.hint ? el('div', { class: 'hint' }, o.hint) : null,
  );
  return {
    root,
    set(v: number) {
      input.value = String(v);
      out.textContent = o.format(v);
      paint();
    },
  };
}

export function toggle(label: string, checked: boolean, onChange: (v: boolean) => void): { root: HTMLElement; set: (v: boolean) => void } {
  const input = el('input', { type: 'checkbox' });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  const root = el('label', { class: 'toggle' }, input, el('span', {}, label));
  return { root, set: (v) => (input.checked = v) };
}

export const fmt = {
  int: (v: number) => Math.round(v).toLocaleString('en-US'),
  signed: (v: number) => `${v >= 0 ? '+' : '\u2212'}${Math.abs(Math.round(v)).toLocaleString('en-US')}`,
  pct: (v: number) => `${Math.round(v * 100)}%`,
  m: (v: number) => `${Math.round(v)} m`,
  deg: (v: number) => `${v}\u00b0`,
  x: (v: number) => `\u00d7${v.toFixed(2)}`,
  weight: (v: number) => (v === 0 ? 'off' : v >= 1 ? 'prohibit' : `${Math.round(v * 100)}%`),
};
