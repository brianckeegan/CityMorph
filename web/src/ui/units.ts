/**
 * Display units. The model computes in meters, hectares, square meters and km/h; everything the
 * person reads goes through the formatters here, which follow the Metric / Imperial setting.
 * This is the one module that may spell out unit names; a test scans the others for strays.
 */

export type UnitSystem = 'metric' | 'imperial';

export const STORE = 'citymorph.units';

export const M_PER_FT = 0.3048;
export const M_PER_MI = 1609.344;
export const ACRES_PER_HA = 2.471053814671653;
export const SQFT_PER_SQM = 1 / (M_PER_FT * M_PER_FT);
export const CUYD_PER_M3 = 1.3079506193143922;
export const MPH_PER_KMH = 1000 / M_PER_MI;

/** The browser's default: US English reads imperial, every other locale metric. */
export function defaultUnits(lang: string | undefined): UnitSystem {
  return /^en-US$/i.test(lang ?? '') ? 'imperial' : 'metric';
}

let system: UnitSystem | null = null;
const listeners: (() => void)[] = [];

function load(): UnitSystem {
  try {
    const s = localStorage.getItem(STORE);
    if (s === 'metric' || s === 'imperial') return s;
  } catch { /* no storage */ }
  return defaultUnits(typeof navigator !== 'undefined' ? navigator.language : undefined);
}

export function getUnits(): UnitSystem {
  return (system ??= load());
}

/** Switch systems, remember the choice, and repaint everything bound to it. Display only. */
export function setUnits(s: UnitSystem): void {
  const changed = getUnits() !== s;
  system = s;
  try { localStorage.setItem(STORE, s); } catch { /* no storage */ }
  if (typeof document !== 'undefined') document.body?.setAttribute('data-units', s);
  if (changed) for (const f of [...listeners]) f();
}

/** Run `f` whenever the units change. */
export function onUnits(f: () => void): void {
  listeners.push(f);
}

const imperial = () => getUnits() === 'imperial';
const int = (v: number) => Math.round(v).toLocaleString('en-US');
/** One decimal below 10, whole numbers above; never a trailing ".0". */
const short = (v: number) => (Math.abs(v) < 10 ? String(+v.toFixed(1)) : int(v));

/** Friendly feet: 5 ft steps under 100, 25 ft steps under 1,000, 100 ft steps beyond. */
export function friendlyFeet(ft: number): number {
  const a = Math.abs(ft), step = a < 100 ? 5 : a < 1000 ? 25 : 100;
  return Math.round(ft / step) * step || 0;
}

/** While a slider paints its own label, lengths and distances keep every step the slider can land on. */
let exact = false;
export function exactly<T>(f: () => T): T {
  const was = exact;
  exact = true;
  try { return f(); } finally { exact = was; }
}
/** Miles to at most two decimals, never a trailing zero. */
const miles = (v: number) => (Math.abs(v) < 10 ? String(+v.toFixed(2)) : int(v));

/** Lengths step in feet up to here, then in twentieths of a mile. */
export const FT_LADDER_TOP = 2000;

/** Short lengths (setbacks, buffers, walk sheds): m or ft. Round walk distances read as fractions of a mile; past half a mile, miles. */
export function len(m: number): string {
  if (!imperial()) return `${int(m)} m`;
  for (const [at, text] of [[400, '\u00bc mi'], [800, '\u00bd mi'], [1609, '1 mi']] as const)
    if (Math.abs(m - at) < 1) return text;
  if (exact) {
    const ft = m / M_PER_FT;
    return ft > FT_LADDER_TOP + 0.5 ? `${miles(m / M_PER_MI)} mi` : `${int(Math.round(ft / 5) * 5)} ft`;
  }
  if (m > 800) return `${short(m / M_PER_MI)} mi`;
  return `${int(friendlyFeet(m / M_PER_FT))} ft`;
}

/** Long distances (line length, budgets, spacing); the model's figure is in km. */
export function dist(km: number): string {
  const mi = km / (M_PER_MI / 1000);
  return imperial() ? `${exact ? miles(mi) : short(mi)} mi` : `${short(km)} km`;
}

/** Land area from hectares: ha or acres. `signed` for changes. */
export function area(ha: number, signed = false): string {
  const v = imperial() ? ha * ACRES_PER_HA : ha;
  const unit = imperial() ? 'acres' : 'ha';
  return `${signed ? `${v >= 0 ? '+' : '\u2212'}${int(Math.abs(v))}` : int(v)} ${unit}`;
}

/** Floor area from square meters: m\u00b2 or sq ft. */
export function floor(sqm: number, signed = false): string {
  const v = imperial() ? sqm * SQFT_PER_SQM : sqm;
  const unit = imperial() ? 'sq ft' : 'm\u00b2';
  return `${signed ? `${v >= 0 ? '+' : '\u2212'}${int(Math.abs(v))}` : int(v)} ${unit}`;
}

/** Volume from cubic meters: m\u00b3 or cubic yards. */
export function volume(m3: number): string {
  return imperial() ? `${int(m3 * CUYD_PER_M3)} cubic yards` : `${int(m3)} m\u00b3`;
}

/** A shallow depth (fill, freeboard) from meters: m or ft, one decimal under 10. */
export function depth(m: number): string {
  return imperial() ? `${short(m / M_PER_FT)} ft` : `${short(m)} m`;
}

/** Speed from km/h: km/h or mph. */
export function speed(kmh: number): string {
  return imperial() ? `${int(kmh * MPH_PER_KMH)} mph` : `${int(kmh)} km/h`;
}

/** Elevation or height from meters: m or ft. */
export function elev(m: number): string {
  return imperial() ? `${int(m / M_PER_FT)} ft` : `${int(m)} m`;
}

/** A length given in feet in the source (a zoning cap), shown in the active system. */
export function lenFromFeet(ft: number): string {
  return imperial() ? `${int(ft)} ft` : `${int(ft * M_PER_FT)} m`;
}

const TOKEN = /\{(len|dist|ha|floor|speed|elev|ft|vol|depth):(-?[\d.]+)\}/g;
const FORMATTERS: Record<string, (v: number) => string> = {
  len, dist, ha: (v) => area(v), floor: (v) => floor(v), speed, elev, ft: lenFromFeet, vol: volume, depth,
};

/** Fill a template's unit tokens: "within {len:400} of a stop", "{dist:2.4} apart", "{speed:22}", "{floor:45}", "{ha:10}", "{elev:1800}", "{ft:55}", "{vol:1000}". */
export function tpl(text: string): string {
  return text.replace(TOKEN, (_, k: string, v: string) => FORMATTERS[k](Number(v)));
}

// ------------------------------------------------------------------------------ live text

const bound: { node: WeakRef<Node>; build: () => string }[] = [];

/** Put `build()` in the node's text now and again whenever the units change. `build` must not hold the node. */
export function bindText(node: Node, build: () => string): void {
  node.textContent = build();
  bound.push({ node: new WeakRef(node), build });
}

onUnits(() => {
  for (let i = bound.length - 1; i >= 0; i--) {
    const n = bound[i].node.deref();
    if (n) n.textContent = bound[i].build();
    else bound.splice(i, 1);
  }
});

if (typeof document !== 'undefined') document.body?.setAttribute('data-units', getUnits());

/** A density per unit of land: "per km²" or "per square mile", and the value in that unit. */
export function perLand(perKm2: number): { unit: string; value: number } {
  return getUnits() === 'imperial'
    ? { unit: 'per square mile', value: perKm2 * (M_PER_MI / 1000) ** 2 }
    : { unit: 'per km\u00b2', value: perKm2 };
}

/** A rate per length of road: "per kilometer" or "per mile", and the value in that unit. */
export function perRoad(perKm: number): { unit: string; value: number } {
  return getUnits() === 'imperial'
    ? { unit: 'per mile', value: perKm * (M_PER_MI / 1000) }
    : { unit: 'per kilometer', value: perKm };
}

// ---------------------------------------------------------------------------- slider scales

/** What a slider's value measures; the model holds m (length, elevation), km (distance) or ha (area). */
export type SliderKind = 'length' | 'distance' | 'area' | 'elevation' | 'none';

const TOL = 1e-9;
const NICE = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
/** The largest round step that is not much coarser than the slider's own. */
const nice = (target: number) => NICE.filter((n) => n <= target * 1.25).pop() ?? NICE[0];

/**
 * Every value a slider can take, in the model's units, ascending. Metric keeps the slider's own
 * step. Imperial lands on round feet and miles (length: 25 ft under 500 ft, 50 ft to 2,000 ft, then
 * 0.05 mi), miles for distances, acres for areas and round feet for elevations. Each value is the
 * exact metric conversion of its round imperial figure, so the model never sees a rounded number.
 */
export function sliderStops(system: UnitSystem, kind: SliderKind, min: number, max: number, step: number): number[] {
  const out: number[] = [];
  if (kind === 'none' || system === 'metric' || step <= 0 || max <= min) {
    if (step > 0) for (let k = 0; min + k * step <= max + TOL * Math.abs(max); k++) out.push(+(min + k * step).toFixed(9));
    return out.length ? out : [min];
  }
  const grid = (lo: number, hi: number, st: number, toModel: (d: number) => number) => {
    for (let k = Math.ceil(lo / st - TOL); k * st <= hi + TOL * Math.abs(hi); k++) out.push(toModel(+(k * st).toFixed(9) || 0));
  };
  if (kind === 'length') {
    const fine = (max - min) / M_PER_FT < 300 ? 5 : 25;
    const stepAt = (ft: number) => (ft < 500 ? fine : 50);
    const s0 = stepAt(min / M_PER_FT);
    for (let ft = Math.ceil(min / M_PER_FT / s0 - TOL) * s0; ft <= FT_LADDER_TOP + TOL && ft * M_PER_FT <= max * (1 + TOL); ft += stepAt(ft))
      out.push(ft * M_PER_FT || 0);
    const first = Math.max(Math.ceil((FT_LADDER_TOP * M_PER_FT) / M_PER_MI / 0.05 - TOL), Math.ceil(min / M_PER_MI / 0.05 - TOL));
    for (let k = first; k * 0.05 * M_PER_MI <= max * (1 + TOL); k++) out.push(k * 0.05 * M_PER_MI);
  } else if (kind === 'distance') {
    const f = M_PER_MI / 1000; // km per mile
    grid(min / f, max / f, nice(step / f), (d) => d * f);
  } else if (kind === 'area') {
    grid(min * ACRES_PER_HA, max * ACRES_PER_HA, nice(step * ACRES_PER_HA), (d) => d / ACRES_PER_HA);
  } else {
    grid(min / M_PER_FT, max / M_PER_FT, nice(step / M_PER_FT), (d) => d * M_PER_FT);
  }
  return out.length ? out : [min];
}

/** The index of the stop nearest `v` (stops ascending). */
export function nearestStop(stops: number[], v: number): number {
  let best = 0;
  for (let i = 1; i < stops.length; i++) if (Math.abs(stops[i] - v) < Math.abs(stops[best] - v)) best = i;
  return best;
}
