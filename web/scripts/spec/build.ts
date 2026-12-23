/**
 * The model specification (spec/*.json): checks it against the code, works out the dependency graph, and writes the pages under
 * docs/reference/model/. `npm run docs:spec` rewrites them; tests/spec.test.ts fails when they are out of date or something in the
 * code is missing from the specification.
 */
import { readFileSync } from 'node:fs';

import { defaultParams } from '../../src/sim/presets';
import { RINGS, SITE_WEIGHTS, ZONE_STANDARDS } from '../../src/sim/standards';
import { SETTINGS } from '../../../analysis/sensitivity/lib/inventory';
import { extract, interfaceMembers, unionMembers, type Extract } from './extract';

export const SPEC = '../spec', PAGES = '../docs/reference/model', TRACE = 'src/ui/trace.json';
const REPO = 'https://github.com/brianckeegan/CityMorph/blob/main/';
const PLAN_NAMES: Record<string, string> = { repair: 'Sprawl repair', clean: 'Clean slate', growth: 'Growth' };

interface Entry { id: string; means: string; unit?: string }
export interface Setting extends Entry { default: unknown; range?: string; control: string | null; unused?: boolean }
export interface Field extends Entry { source: string; pipeline: string; live: string }
export interface Constant extends Entry { value: string; role: 'parameter' | 'threshold' | 'technical' | 'label' | 'cache'; basis: string; source: string; file: string }
export interface Literal { where: string; value: string; unit?: string; means: string; basis: string; source: string }
/** A figure or map; `data` lists the fields a figure is measured from today, city limits aside. */
export interface Output extends Entry { data?: string[] }
export interface Quantity extends Entry { title: string; outputs: string[] }
export interface Rule {
  id: string; title: string; step: string; plans: string[]; code: string[]; does: string; needs: string[]; gives: string[];
  caps?: string[]; overrides?: string[]; excludes?: string[]; reads?: string[]; drawing?: boolean;
}
type Node = { if: string; code?: string; yes: Node; no: Node } | { then: string };
export interface Decision { id: string; title: string; plans: string[]; code: string[]; note?: string; root: Node }
export interface Finding {
  id: string; title: string; kind: string; severity: 'high' | 'medium' | 'low'; where: string[]; evidence: string; effect: string; fix: string;
  changesResults: boolean; verified: 'ran' | 'read'; issue: number; status: 'open' | 'fixed' | 'closed'; reason?: string;
}
export interface Effects { cities: string[]; rows: { setting: string; plan: string; changes: string[] }[] }
export interface Spec {
  settings: Setting[]; fields: Field[]; constants: Constant[]; literals: Literal[]; quantities: Quantity[]; rules: Rule[]; outputs: Output[];
  decisions: Decision[]; findings: Finding[]; audited: string; effects: Effects;
}
export interface Edge { from: string; to: string; type: string }

const read = (f: string) => JSON.parse(readFileSync(`${SPEC}/${f}.json`, 'utf8'));
export function loadSpec(): Spec {
  return {
    settings: read('settings').settings, fields: read('fields').fields, constants: read('constants').constants, literals: read('constants').literals,
    quantities: read('quantities').quantities, rules: read('rules').rules, outputs: read('outputs').outputs,
    decisions: read('decisions').decisions, findings: read('findings').findings, audited: read('findings').audited, effects: read('effects'),
  };
}

/** Settings the defaults leave out. The check reports a read of any other. */
const OPTIONAL = ['growth.manual'];
/** Every setting in `Params`, by path, with its default. */
export function settingLeaves(): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const go = (o: object, at: string): void => {
    for (const [k, v] of Object.entries(o)) {
      const path = at ? `${at}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length) go(v, path); else out.set(path, v);
    }
  };
  go(defaultParams(1700, 108_142), '');
  for (const k of OPTIONAL) out.set(k, null);
  return out;
}
/** Settings whose control sets several at once, or is written in other units. */
const CONTROL_OF: Record<string, string> = {
  targetResidents: 'targetFrac', regionalCores: 'centerCount', townCenters: 'centerCount', neighborhoodCenters: 'centerCount', hazardInto: 'retreat.all',
};
const rangeOf = (id: string): string | undefined => {
  const s = SETTINGS.find((x) => x.id === (CONTROL_OF[id] ?? id));
  if (!s) return undefined;
  if (s.id === 'targetFrac') return '-25% to 200% of today';
  if (s.id === 'centerCount') return `${s.min} to ${s.max} in all`;
  if (s.id === 'retreat.all') return '0 to 1';
  return s.kind === 'num' ? `${s.min} to ${s.max}` : s.kind === 'bool' ? 'off, on' : s.levels!.join(', ');
};
export const settingFacts = (id: string, value: unknown) => {
  const s = SETTINGS.find((x) => x.id === (CONTROL_OF[id] ?? id));
  return { default: value, range: rangeOf(id), control: s && !s.hidden ? s.label : null };
};

/** Paths read with a key worked out at run time stand for everything beneath them. */
const DYNAMIC = ['exposure.nuisance', 'relocate', 'access.categories', 'retreat'];
/** The three functions that hold many rules each; a rule in one lists what it reads, and the check compares. */
const HOSTS = ['model#runPlan', 'cleanSlate#runCleanSlate', 'growth#runGrowth'];

/** One read in the code as ids of the specification: settings as leaves, wildcard fields expanded. */
function normalize(r: string, leaves: string[], fields: string[]): string[] {
  const [kind, path] = [r.slice(0, r.indexOf(':')), r.slice(r.indexOf(':') + 1)];
  if (kind === 'field') {
    if (!path.includes('*')) return fields.includes(path) ? [r] : [];
    if (path === '*') return [];
    const re = new RegExp(`^${path.replace(/\*/g, '.+')}$`);
    return fields.filter((f) => re.test(f)).map((f) => `field:${f}`);
  }
  if (kind !== 'setting') return kind === 'constant' ? [r] : [];
  for (let p = path; p; p = p.slice(0, Math.max(0, p.lastIndexOf('.')))) if (leaves.includes(p)) return [`setting:${p}`];
  return DYNAMIC.includes(path) ? leaves.filter((l) => l.startsWith(`${path}.`)).map((l) => `setting:${l}`) : [];
}

/** What each rule reads: its functions and the helpers they call, stopping at functions that belong to another rule. */
export function ruleReads(spec: Spec, x: Extract): Map<string, Set<string>> {
  const leaves = [...settingLeaves().keys()], fields = spec.fields.map((f) => f.id);
  const fn = new Map(x.functions.map((f) => [f.id, f]));
  const claimed = new Set(spec.rules.flatMap((r) => r.code));
  const out = new Map<string, Set<string>>();
  for (const r of spec.rules) {
    const reads = new Set<string>(r.reads ?? []), seen = new Set<string>();
    const visit = (id: string): void => {
      const f = fn.get(id);
      if (!f || seen.has(id)) return;
      seen.add(id);
      for (const a of f.reads) for (const b of normalize(a, leaves, fields)) reads.add(b);
      for (const c of f.calls) if (!claimed.has(c)) visit(c);
    };
    for (const c of r.code) if (!HOSTS.includes(c)) visit(c);
    out.set(r.id, reads);
  }
  return out;
}

/** Everything the specification and the code disagree on, in plain words. */
export function check(spec: Spec, x: Extract): string[] {
  const bad: string[] = [];
  const same = (what: string, inSpec: string[], inCode: string[], file: string): void => {
    const a = new Set(inSpec), b = new Set(inCode);
    if (a.size !== inSpec.length) bad.push(`${file}: an id is listed twice`);
    for (const i of b) if (!a.has(i)) bad.push(`${what} \`${i}\` is in the code but not in ${file}`);
    for (const i of a) if (!b.has(i)) bad.push(`${what} \`${i}\` is in ${file} but not in the code`);
  };
  const leaves = settingLeaves();
  same('setting', spec.settings.map((s) => s.id), [...leaves.keys()], 'spec/settings.json');
  for (const s of spec.settings) if (leaves.has(s.id)) {
    const f = settingFacts(s.id, leaves.get(s.id));
    for (const k of ['default', 'range', 'control'] as const) if (JSON.stringify(s[k]) !== JSON.stringify(f[k])) bad.push(`setting \`${s.id}\`: ${k} is ${JSON.stringify(f[k])} in the code and ${JSON.stringify(s[k])} in spec/settings.json`);
  }
  same('constant', spec.constants.map((c) => c.id), x.constants.map((c) => c.id), 'spec/constants.json');
  const code = new Map(x.constants.map((c) => [c.id, c]));
  for (const c of spec.constants) if (code.has(c.id) && c.value !== shown(code.get(c.id)!.value)) bad.push(`constant \`${c.id}\` is ${shown(code.get(c.id)!.value)} in the code and ${c.value} in spec/constants.json`);
  same('field', spec.fields.map((f) => f.id), fieldNames(), 'spec/fields.json');
  same('output', spec.outputs.map((o) => o.id), outputNames(), 'spec/outputs.json');
  // Rules: ids resolve, the code exists, and every read is real and accounted for.
  const q = new Set(spec.quantities.map((v) => v.id)), rid = new Set(spec.rules.map((r) => r.id)), fns = new Map(x.functions.map((f) => [f.id, f]));
  const fields = spec.fields.map((f) => f.id), keys = [...leaves.keys()];
  for (const r of spec.rules) {
    for (const c of r.code) if (!fns.has(c)) bad.push(`rule \`${r.id}\`: function \`${c}\` does not exist`);
    for (const k of ['needs', 'gives', 'caps', 'excludes'] as const) for (const v of r[k] ?? []) if (!q.has(v)) bad.push(`rule \`${r.id}\` ${k} \`${v}\`, which is not a quantity`);
    for (const v of r.overrides ?? []) if (!rid.has(v)) bad.push(`rule \`${r.id}\` overrides \`${v}\`, which is not a rule`);
    const direct = new Set(r.code.filter((c) => HOSTS.includes(c)).flatMap((c) => fns.get(c)?.reads ?? []).flatMap((a) => normalize(a, keys, fields)));
    for (const v of r.reads ?? []) if (!direct.has(v)) bad.push(`rule \`${r.id}\` says it reads \`${v}\`, but its code does not`);
  }
  for (const f of x.functions) for (const a of f.reads) if (a.startsWith('setting:')) {
    const v = a.slice(8);
    if (!normalize(a, keys, fields).length && !keys.some((k) => k.startsWith(`${v}.`))) bad.push(`\`${f.id}\` reads setting \`${v}\`, which the defaults do not have`);
  }
  const reads = ruleReads(spec, x), all = new Set([...reads.values()].flatMap((s) => [...s]));
  for (const s of spec.settings) if (!all.has(`setting:${s.id}`) !== !!s.unused) bad.push(s.unused ? `setting \`${s.id}\` is marked unused, but a rule reads it` : `no rule reads setting \`${s.id}\``);
  for (const h of HOSTS) {
    const own = new Set(spec.rules.filter((r) => r.code.includes(h)).flatMap((r) => r.reads ?? []));
    for (const a of new Set((fns.get(h)?.reads ?? []).flatMap((v) => normalize(v, keys, fields)))) {
      const c = a.startsWith('constant:') ? spec.constants.find((v) => `constant:${v.id}` === a) : null;
      if ((c && (c.role === 'parameter' || c.role === 'threshold') && !own.has(a)) || (a.startsWith('setting:') && !own.has(a) && !all.has(a))) bad.push(`\`${h}\` reads \`${a}\`, but no rule in it says so`);
    }
  }
  for (const o of spec.outputs) for (const f of o.data ?? []) if (!fields.includes(f) || !DATA_NAMES[f]) bad.push(`output \`${o.id}\`: \`${f}\` is not a field with a plain name in DATA_NAMES`);
  for (const o of spec.outputs) if (o.id.startsWith('metric:') && !o.data?.length) bad.push(`output \`${o.id}\` does not say what data it is measured from`);
  const outs = new Set(spec.outputs.map((o) => o.id));
  for (const v of spec.quantities) for (const o of v.outputs) if (!outs.has(`result:${o}`)) bad.push(`quantity \`${v.id}\`: output \`${o}\` does not exist`);
  for (const d of spec.decisions) for (const c of d.code) if (!fns.has(c)) bad.push(`decision \`${d.id}\`: function \`${c}\` does not exist`);
  for (const f of spec.findings) if (f.status === 'closed' && !f.reason) bad.push(`finding ${f.id} is closed without a reason`);
  for (const r of spec.effects.rows) if (!SETTINGS.some((s) => s.id === r.setting)) bad.push(`spec/effects.json measures \`${r.setting}\`, which is no longer a setting: run analysis/spec/effects.ts`);
  for (const s of SETTINGS) if (!spec.effects.rows.some((r) => r.setting === s.id)) bad.push(`spec/effects.json has no row for \`${s.id}\`: run analysis/spec/effects.ts`);
  return bad;
}

/** A constant's value as the specification keeps it: long tables are cut. */
export const shown = (v: string): string => (v.length > 160 ? `${v.slice(0, 157)}...` : v);
export const fieldNames = (): string[] => {
  const kinds: Record<string, string[]> = { nuisance: ['industry', 'airport', 'port', 'landfill', 'wastewater', 'power'], quasi: ['hospital', 'fire_station', 'police', 'helipad'] };
  return unionMembers('src/types.ts', 'FieldName').flatMap((n) => (n.startsWith('`') ? kinds[n.includes('Quasi') ? 'quasi' : 'nuisance'].map((k) => n.slice(1, -1).replace(/\$\{[^}]*\}/, k)) : [n]));
};
export const outputNames = (): string[] => [
  ...interfaceMembers('src/types.ts', 'Metrics').map((m) => `metric:${m.key}`), ...interfaceMembers('src/types.ts', 'SimResult').map((m) => `result:${m.key}`),
  ...interfaceMembers('src/sim/transport.ts', 'TransitMetrics').map((m) => `transit:${m.key}`),
];

/** The dependency graph: typed links between settings, data, constants, rules, quantities and outputs. */
export function graph(spec: Spec, x: Extract): { nodes: { id: string; title: string; means: string; drawing?: boolean }[]; edges: Edge[] } {
  const nodes = [
    ...spec.settings.map((s) => ({ id: `setting:${s.id}`, title: s.control ?? s.id, means: s.means })), ...spec.fields.map((f) => ({ id: `field:${f.id}`, title: f.id, means: f.means })),
    ...spec.constants.filter((c) => c.role === 'parameter' || c.role === 'threshold').map((c) => ({ id: `constant:${c.id}`, title: `${c.id.split('#')[1]} = ${c.value.slice(0, 40)}`, means: c.means })),
    ...spec.quantities.map((v) => ({ id: `quantity:${v.id}`, title: v.title, means: v.means })),
    ...spec.rules.map((r) => ({ id: `rule:${r.id}`, title: r.title, means: r.does, ...(r.drawing ? { drawing: true } : {}) })), ...spec.outputs.map((o) => ({ id: o.id, title: o.id.split(':')[1], means: o.means })),
  ];
  const ids = new Set(nodes.map((v) => v.id)), edges: Edge[] = [];
  const add = (from: string, to: string, type: string) => { if (ids.has(from) && ids.has(to)) edges.push({ from, to, type }); };
  for (const [id, reads] of ruleReads(spec, x)) for (const a of [...reads].sort()) add(a, `rule:${id}`, 'reads');
  for (const r of spec.rules) {
    for (const v of r.needs) add(`quantity:${v}`, `rule:${r.id}`, 'reads');
    for (const v of r.gives) add(`rule:${r.id}`, `quantity:${v}`, r.drawing ? 'draws' : 'sets');
    for (const v of r.caps ?? []) add(`rule:${r.id}`, `quantity:${v}`, 'caps');
    for (const v of r.excludes ?? []) add(`rule:${r.id}`, `quantity:${v}`, 'excludes');
    for (const v of r.overrides ?? []) add(`rule:${r.id}`, `rule:${v}`, 'overrides');
  }
  for (const v of spec.quantities) for (const o of v.outputs) add(`quantity:${v.id}`, `result:${o}`, 'reports');
  for (const o of spec.outputs) { if (o.id.startsWith('metric:')) add('quantity:metrics', o.id, 'reports'); if (o.id.startsWith('transit:')) add('quantity:lines', o.id, 'reports'); }
  // What was measured: a setting changed, and a result moved.
  const measured = new Map<string, Set<string>>();
  for (const r of spec.effects.rows) for (const c of r.changes) {
    const [a, b, v] = c.split('.');
    const to = a === 'proposed' && b ? `metric:${b}` : a === 'transit' && b === 'metrics' ? `transit:${v}` : `result:${a}`;
    if (!ids.has(to)) continue;
    const targets = Object.entries(CONTROL_OF).filter(([, v]) => v === r.setting).map(([k]) => k);
    for (const s of targets.length ? targets : [r.setting]) { const k = `setting:${s}|${to}`; if (!measured.has(k)) measured.set(k, new Set()); measured.get(k)!.add(r.plan); }
  }
  for (const [k, plans] of measured) { const [from, to] = k.split('|'); if (ids.has(from)) edges.push({ from, to, type: `changes (${[...plans].join(', ')})` }); }
  return { nodes, edges };
}

export const graphJson = (g: ReturnType<typeof graph>): string =>
  `{"nodes":[\n${g.nodes.map((v) => JSON.stringify(v)).join(',\n')}\n],"edges":[\n${g.edges.map((e) => JSON.stringify(e)).join(',\n')}\n]}\n`;

// --------------------------------------------------------------------------- pages
const HEAD = '<!-- Generated by `npm run docs:spec` in web/ from spec/*.json and the code. Do not edit by hand. -->\n\n';
const cell = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;
const table = (head: string[], rows: string[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
const plansOf = (p: string[]) => (p.length === 3 ? 'All' : p.map((v) => PLAN_NAMES[v]).join(', '));
const fileLink = (id: string, x: Extract) => { const f = x.functions.find((v) => v.id === id); return f ? `[${code(id.split('#')[1])}](${REPO}web/${f.file})` : code(id); };
const quote = (s: string) => `"${s.replace(/"/g, "'").replace(/[<>]/g, (c) => (c === '<' ? '&lt;' : '&gt;')).replace(/`/g, '')}"`;

/** How the working quantities feed each other in one plan, as a Mermaid chart without the links a longer path already implies. */
function flowChart(spec: Spec, plan: string): string {
  const hide = new Set(['reports', 'drawing', 'exposure', 'floodplain']);
  const to = new Map<string, Set<string>>();
  const order: string[] = [];
  for (const r of spec.rules) if (r.plans.includes(plan)) for (const g of r.gives) {
    if (hide.has(g)) continue;
    if (!order.includes(g)) order.push(g);
    for (const n of r.needs) if (n !== g && !hide.has(n)) { if (!to.has(n)) to.set(n, new Set()); to.get(n)!.add(g); }
  }
  const known = new Set(order), at = new Map(order.map((v, i) => [v, i]));
  const next = (v: string) => [...(to.get(v) ?? [])].filter((w) => known.has(w) && at.get(w)! > at.get(v)!);
  const reaches = (a: string, b: string, skip: boolean): boolean => next(a).some((v) => (v === b ? !skip : reaches(v, b, false)));
  const name = (v: string) => v.replace(/-/g, '_');
  const lines = order.map((v) => `  ${name(v)}[${quote(spec.quantities.find((k) => k.id === v)!.title)}]`);
  for (const a of order) for (const b of next(a)) if (!reaches(a, b, true)) lines.push(`  ${name(a)} --> ${name(b)}`);
  return `\`\`\`{mermaid}\nflowchart TD\n${lines.join('\n')}\n\`\`\``;
}

function decisionChart(d: Decision): string {
  const lines: string[] = [];
  let k = 0;
  const go = (n: Node): string => {
    const id = `n${k++}`;
    if ('then' in n) { lines.push(`  ${id}([${quote(n.then)}])`); return id; }
    lines.push(`  ${id}{{${quote(n.if)}}}`);
    lines.push(`  ${id} -- yes --> ${go(n.yes)}`);
    lines.push(`  ${id} -- no --> ${go(n.no)}`);
    return id;
  };
  go(d.root);
  return `\`\`\`{mermaid}\nflowchart TD\n${lines.join('\n')}\n\`\`\``;
}

/** The data in plain words, for the app's "what this depends on". */
export const DATA_NAMES: Record<string, string> = {
  pop0: 'residents by block', jobs0: 'jobs, from building floor area', bldg_cov: 'buildings', parking: 'parking lots', road: 'streets', open: 'parks and open land', park: 'parks and open land',
  water: 'open water', flood_fw: 'flood zones', flood_100: 'flood zones', flood_500: 'flood zones', fire_wild: 'wildfire exposure', fire_direct: 'wildfire exposure', noise_av: 'aviation noise',
  d_industry_min: 'industry', d_airport_min: 'airports', d_port_min: 'seaports', d_landfill_min: 'landfills', d_wastewater_min: 'wastewater plants', d_power_min: 'power plants',
  d_hospital_min: 'hospitals', d_fire_station_min: 'emergency stations', d_police_min: 'emergency stations', school: 'school grounds', d_stream_min: 'creeks', d_lake_min: 'lakes',
  elev: 'terrain', tpi: 'terrain', view_cap: 'view corridors', d_bus: 'bus stops', d_freq: 'frequent transit',
};
/** A control's label without its unit, and where the panel has it. */
export const plainLabel = (s: string): string => s.replace(/ \((share[^)]*|drawing, share|m|km|count|minutes|stories|dB|land budget|all three hazards|-?\d[^)]*)\)(?=$|,)/g, '').replace(/ \(dB\)/, '');
const placeOf = (id: string): string => {
  const at = SETTINGS.find((s) => s.id === (CONTROL_OF[id] ?? id))!.panel;
  return /^\d$/.test(at) ? `Step ${at}` : at === 'Growth' ? 'Growth model' : at === 'Network' ? 'Step 4' : at;
};
/** What the app needs to trace a figure: for each, the data it is measured from and the settings measured to change it, by plan. */
export function traceJson(spec: Spec, x: Extract): string {
  const { edges } = graph(spec, x);
  const shown = spec.outputs.filter((o) => /^(metric|transit):|^result:access$/.test(o.id));
  const used = new Set<string>(), rows = shown.map((o) => {
    const by = (plan: string) => edges.filter((e) => e.to === o.id && e.type.startsWith('changes') && e.type.includes(plan)).map((e) => e.from.slice(8)).filter((s) => spec.settings.find((v) => v.id === s)?.control);
    const row = { data: [...new Set((o.data ?? []).map((f) => DATA_NAMES[f]))], repair: by('repair'), clean: by('clean'), growth: by('growth') };
    for (const s of [...row.repair, ...row.clean, ...row.growth]) used.add(s);
    return [o.id, row] as const;
  });
  const ids = spec.settings.map((s) => s.id).filter((s) => used.has(s)), at = new Map(ids.map((s, k) => [s, k]));
  const line = ([id, r]: (typeof rows)[number]) => `${JSON.stringify(id)}:${JSON.stringify({ data: r.data, ...Object.fromEntries((['repair', 'clean', 'growth'] as const).map((p) => [p, r[p].map((s) => at.get(s)!).sort((a, b) => a - b)])) })}`;
  return `{"settings":[\n${ids.map((s) => JSON.stringify([s, plainLabel(spec.settings.find((v) => v.id === s)!.control!), placeOf(s)])).join(',\n')}\n],"figures":{\n${rows.map(line).join(',\n')}\n}}\n`;
}

const STEPS = ['Provocation', '1', '2', '2, 6', '2b, overlay', '3', '3, 5', '3, overlay', '4', '5', '5b', '5b, overlay', '5c', '5c, overlay', '5, overlay', '6', 'Overlay', '7', '7, overlay', 'Drawing'];
const stepTitle = (s: string) => (/^\d/.test(s) ? `Step ${s.replace(', overlay', ' (overlay)').replace(/, (\d)/, ' and $1')}` : s === 'Provocation' ? 'Provocations' : s === 'Overlay' ? 'Overlays' : s);

export function pages(spec: Spec, x: Extract): Record<string, string> {
  const reads = ruleReads(spec, x), byRule = new Map(spec.rules.map((r) => [r.id, r]));
  const qName = (v: string) => spec.quantities.find((k) => k.id === v)!.title.toLowerCase();
  const list = (v: string[]) => v.join(', ');
  const open = spec.findings.filter((f) => f.status === 'open');
  const numbers = spec.constants.filter((c) => c.role === 'parameter' || c.role === 'threshold');
  const out: Record<string, string> = {};

  out['index.md'] = `${HEAD}# Model specification

What the model reads, what it decides, and what it reports, in one place. The entries live in [\`spec/\`](${REPO.replace('/blob/', '/tree/')}spec) as JSON, one per line. A test compares them with the code, so a new setting, constant, data field or figure that is not described here fails the build.

\`\`\`{toctree}
:hidden:

rules
decisions
settings-effects
numbers
data-and-figures
audit
\`\`\`

| Page | Answers |
|---|---|
| [Rules](rules.md) | What are the ${spec.rules.length} rules, in order? What does each read, set, cap or override? |
| [Decision trees](decisions.md) | How does the model choose a zone, a center, or who moves? |
| [What each setting changes](settings-effects.md) | Which results move when a setting moves? |
| [Numbers](numbers.md) | What are the ${numbers.length} fixed values, and where do they come from? |
| [Data and figures](data-and-figures.md) | What are the ${spec.fields.length} data fields and ${spec.outputs.length} outputs? |
| [Audit](audit.md) | What is wrong, inconsistent or unexplained? ${open.length} findings are open. |

## Look something up

Pick a setting, number, data field, rule or figure to see what it depends on and what depends on it.

\`\`\`{raw} html
<div id="model-lookup" class="model-lookup"><noscript>This needs JavaScript. The pages above hold the same links.</noscript></div>
<script src="../../_static/model-lookup.js" defer></script>
\`\`\`

"Depends on" and "used by" come from the code. "Changes" was measured: each setting was moved to other values in ${list(spec.effects.cities.map((c) => c.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')))}, one at a time, and the results compared. Two settings can still act together in ways this does not show.

## How it fits together

Each box is a working quantity. An arrow means one is used to work out the next. Arrows that a longer path already implies are left out, and so are the hazard maps, which feed almost everything.

### Sprawl repair

${flowChart(spec, 'repair')}

### Clean slate

${flowChart(spec, 'clean')}

### Growth

${flowChart(spec, 'growth')}
`;

  const steps = [...new Set([...STEPS.filter((s) => spec.rules.some((r) => r.step === s)), ...spec.rules.map((r) => r.step)])];
  out['rules.md'] = `${HEAD}# Rules

Rules are grouped by the [step](../../concepts/seven-steps.md) they belong to. "Fixed values" are explained under [Numbers](numbers.md).

${steps.map((s) => `## ${stepTitle(s)}\n\n${spec.rules.filter((r) => r.step === s).map((r) => {
    const rd = [...reads.get(r.id)!].sort(), pick = (k: string) => rd.filter((v) => v.startsWith(`${k}:`)).map((v) => v.slice(k.length + 1));
    const consts = pick('constant').filter((c) => numbers.some((v) => v.id === c));
    return [`### ${r.title}`, '', r.does, '', `- **Plans:** ${plansOf(r.plans)}`,
      r.needs.length ? `- **Needs:** ${list(r.needs.map(qName))}` : '', `- **${r.drawing ? 'Draws' : 'Sets'}:** ${list(r.gives.map(qName))}`,
      r.caps ? `- **Caps:** ${list(r.caps.map(qName))}` : '', r.excludes ? `- **Keeps out:** ${list(r.excludes.map(qName))}` : '',
      r.overrides ? `- **Overrides:** ${list(r.overrides.map((v) => byRule.get(v)!.title.toLowerCase()))}` : '',
      pick('setting').length ? `- **Settings:** ${list(pick('setting').map(code))}` : '', pick('field').length ? `- **Data:** ${list(pick('field').map(code))}` : '',
      consts.length ? `- **Fixed values:** ${list(consts.map((c) => code(c.split('#')[1])))}` : '', `- **Code:** ${list(r.code.map((c) => fileLink(c, x)))}`].filter((l, i) => l || i === 1 || i === 3).join('\n');
  }).join('\n\n')}`).join('\n\n')}
`;

  out['decisions.md'] = `${HEAD}# Decision trees

Each tree tests things in the order the code does.

${spec.decisions.map((d) => `## ${d.title}\n\n**Plans:** ${plansOf(d.plans)}. **Code:** ${list(d.code.map((c) => fileLink(c, x)))}.${d.note ? `\n\n${d.note}` : ''}\n\n${decisionChart(d)}`).join('\n\n')}
`;

  const hidden = (id: string) => SETTINGS.some((v) => v.id === id && v.hidden);
  const effect = (id: string, plan: string) => {
    const r = spec.effects.rows.find((v) => v.setting === (CONTROL_OF[id] ?? id) && v.plan === plan);
    if (!r) return '–';
    const count = new Set(r.changes.map((c) => c.split('.')).filter(([a]) => a !== 'baseline').map(([a, v]) => (a === 'proposed' || a === 'transit' ? `${a}.${v}` : a))).size;
    return count ? String(count) : '**0**';
  };
  out['settings-effects.md'] = `${HEAD}# What each setting changes

Each setting was moved on its own, from the default, in ${spec.effects.cities.length} cities. The last three columns count the results that moved in each plan. A 0 means nothing changed. A dash means the setting does not apply there or was not moved. To see which results moved, use the [lookup](index.md#look-something-up). For what each control does, see [Settings](../settings.md).

${table(['Setting', 'Meaning', 'Default and range', 'Repair', 'Clean', 'Growth'], spec.settings.map((s) => {
    const v = s.default === null ? 'None' : typeof s.default === 'object' ? 'None' : typeof s.default === 'boolean' ? (s.default ? 'On' : 'Off') : String(s.default);
    const unit = typeof s.default === 'number' && s.unit && !/^[-\d]/.test(s.unit) ? (s.unit === 'multiplier' ? '' : ` ${s.unit}`) : '';
    return [code(s.id), s.means + (hidden(s.id) && !s.means.includes('No control') ? ' No control.' : ''), `${s.unit === 'multiplier' ? '×' : ''}${v}${unit}${s.range && s.range !== 'off, on' ? ` (${s.range})` : ''}`, ...['repair', 'clean', 'growth'].map((p) => effect(s.id, p))];
  }))}

Defaults that scale with the city, such as the number of new residents, are Boulder's. "Runs to average" shows 0 because the measurement runs one seed at a time.
`;

  // Tables the concept pages include, so that they cannot drift from the code.
  const meters = (v: number) => (v > 0 ? `${v.toLocaleString('en-US')} m` : 'none'), pct = (v: number) => `${Math.round(v * 100)}%`;
  out['parts/rings.md'] = `${HEAD}${table(['Tier', 'T6 within', 'T5 within', 'T4 within', 'Reach', 'Weight'], (['core', 'town', 'neighborhood'] as const).map((k) =>
    [k === 'core' ? 'Core' : `${k[0].toUpperCase()}${k.slice(1)} center`, meters(RINGS[k].t6), meters(RINGS[k].t5), meters(RINGS[k].t4), meters(RINGS[k].reach), RINGS[k].weight.toFixed(2)]))}\n`;
  out['parts/zones.md'] = `${HEAD}${table(['Zone', 'FAR', 'Stories', 'Coverage', 'Residential share'], ['T3 Sub-urban', 'T4 General urban', 'T5 Urban center', 'T6 Urban core'].map((name, k) => {
    const z = ZONE_STANDARDS[k + 3];
    return [name, z.far.toFixed(2), String(z.stories), pct(z.coverage), pct(z.resShare)];
  }))}\n`;
  out['parts/suitability.md'] = `${HEAD}$$\n\\text{suit} = ${Object.entries(SITE_WEIGHTS).map(([k, v], i) => `${i ? (k === 'penalty' ? ' - ' : ' + ') : ''}${v.toFixed(2)}\\,\\text{${k}}`).join('')}\n$$\n`;

  const BASIS: Record<string, string> = { cited: 'Cited', data: 'Data', assumption: 'Assumption', technical: 'Technical' };
  const files = [...new Set(numbers.map((c) => c.file))];
  const guess = numbers.filter((c) => c.basis === 'assumption' && !c.source).length;
  out['numbers.md'] = `${HEAD}# Numbers

The fixed values that decide results. **Basis** says where each comes from: a cited source, the data, an assumption made for this model, or a technical choice such as a grid size. ${guess} are assumptions with no reason written down.

${files.map((f) => `## ${code(f.replace('src/', ''))}\n\n${table(['Name', 'Value', 'Unit', 'Meaning', 'Basis'], numbers.filter((c) => c.file === f).map((c) => [code(c.id.split('#')[1]), code(c.value), c.unit ?? '', c.means, BASIS[c.basis] + (c.source ? `: ${c.source}` : '')]))}`).join('\n\n')}

## Unnamed numbers

These are typed into a formula and have no name of their own.

${table(['Where', 'Value', 'Unit', 'Meaning', 'Basis'], spec.literals.map((l) => [code(l.where), code(String(l.value)), l.unit ?? '', l.means, BASIS[l.basis] + (l.source ? `: ${l.source}` : '')]))}
`;

  const group = (k: string, title: string) => `## ${title}\n\n${table(['Name', 'Meaning', 'Unit'], spec.outputs.filter((o) => o.id.startsWith(`${k}:`)).map((o) => [code(o.id.split(':')[1]), o.means, o.unit ?? '']))}`;
  out['data-and-figures.md'] = `${HEAD}# Data and figures

## Data fields

One value per 100 m cell. For the file format, see [Manifest and bundle fields](../manifest.md).

${table(['Field', 'Meaning', 'Unit', 'Source', 'Prebuilt cities', 'Cities built in the browser'], spec.fields.map((f) => [code(f.id), f.means, f.unit ?? '', f.source, f.pipeline, f.live]))}

${group('metric', 'Figures')}

${group('transit', 'Transit line figures')}

${group('result', 'Maps and other results')}
`;

  const SEV = ['high', 'medium', 'low'] as const, KIND: Record<string, string> = { error: 'Error', conflict: 'Conflict', inconsistency: 'Inconsistency', duplication: 'Duplication', 'dead-end': 'Dead end', assumption: 'Unstated assumption' };
  const count = (s: string, k: string) => spec.findings.filter((f) => f.severity === s && f.kind === k).length;
  // Lines are those of the audited commit, so the links stay right as the code moves.
  const linked = (w: string) => { const m = /^([^:]+)(?::(\d+)(?:-(\d+))?)?/.exec(w)!; return `[${code(w)}](${REPO.replace('/main/', `/${spec.audited}/`)}${m[1]}${m[2] ? `#L${m[2]}${m[3] ? `-L${m[3]}` : ''}` : ''})`; };
  const state = (f: Finding) => (f.status === 'open' ? `Open, [#${f.issue}](https://github.com/brianckeegan/CityMorph/issues/${f.issue})` : f.status === 'fixed' ? 'Fixed' : `Closed: ${f.reason!.replace(/\.$/, '')}`);
  const full = (s: string, h: string) => spec.findings.filter((f) => f.severity === s).map((f) => `${h} ${f.id}: ${f.title}\n\n${KIND[f.kind]}. ${state(f)}. ${f.verified === 'ran' ? 'Confirmed by running the model.' : 'Found by reading the code.'}${f.changesResults ? ' Fixing it changes results.' : ''}\n\n- **What happens:** ${f.evidence}\n- **Effect:** ${f.effect}\n- **Fix:** ${f.fix}\n- **Where:** ${list(f.where.map(linked))}`).join('\n\n');
  const all = (s: string) => table(['Finding', 'Kind', 'Changes results', 'Status'], spec.findings.filter((f) => f.severity === s).map((f) => [`${f.id}: ${f.title}`, KIND[f.kind], f.changesResults ? 'Yes' : 'No', state(f)]));
  out['audit.md'] = `${HEAD}# Audit

${spec.findings.length} findings from reading the whole model against this specification, and running it where a number was in doubt. ${open.length} are open. Fixing them is tracked in [#186](https://github.com/brianckeegan/CityMorph/issues/186) (model), [#187](https://github.com/brianckeegan/CityMorph/issues/187) (docs and slides) and [#188](https://github.com/brianckeegan/CityMorph/issues/188) (web tool).

\`\`\`{toctree}
:hidden:

audit-medium
audit-low
\`\`\`

${table(['Kind', 'High', 'Medium', 'Low'], [...Object.keys(KIND).map((k) => [KIND[k], ...SEV.map((s) => String(count(s, k)))]), ['All', ...SEV.map((s) => String(spec.findings.filter((f) => f.severity === s).length))]])}

- **High:** a figure or picture is wrong in a way that could mislead.
- **Medium:** wrong or inconsistent in some settings or cities. [Details](audit-medium.md)
- **Low:** tidiness, or a small effect. [Details](audit-low.md)

Numbers are for the version that was audited, at the default settings unless a finding says otherwise.

## High

${full('high', '###')}
`;
  out['audit-medium.md'] = `${HEAD}# Audit: medium findings\n\n${all('medium')}\n\n## Details\n\n${full('medium', '###')}\n`;
  out['audit-low.md'] = `${HEAD}# Audit: low findings\n\n${all('low')}\n\n## Details\n\n${full('low', '###')}\n`;
  return out;
}

export { extract };
