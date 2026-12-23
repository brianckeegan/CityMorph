/**
 * Reads the model's source and works out what depends on what: which settings, data fields, constants and other functions
 * each function reads, and which results it sets. Static: it follows names, aliases (`const w = p.water`), destructuring and
 * template keys (`d_${kind}_min`), so it can miss a value passed along as a plain number, but never invents a link.
 */
import { readFileSync } from 'node:fs';
import { parseSync } from 'vite';

export const MODEL_FILES = [
  'centerEdits', 'centerMix', 'centerNames', 'centers', 'civic', 'cleanSlate', 'compare', 'demographics', 'domains', 'ensemble', 'frequent',
  'growth', 'hazardMove', 'hazards', 'loss', 'math', 'metrics', 'mitigate', 'model', 'moves', 'network', 'newCity', 'penalty', 'presets',
  'ratio', 'relocate', 'routes', 'scaffold', 'sectors', 'siting', 'standards', 'streets', 'thoroughfare', 'today', 'transitAnchor', 'transport',
  'zones',
  'overlays/access', 'overlays/cluster', 'overlays/rightsize', 'overlays/street', 'overlays/water', 'overlays/waterSettings',
].map((f) => `src/sim/${f}.ts`);
export const DRAWING_FILES = ['landUse', 'redevelop', 'drawing', 'placement', 'footprints'].map((f) => `src/scene/${f}.ts`);
export const TYPE_FILE = 'src/types.ts';

/** Types that stand for a part of the settings, the data or the result. */
const TYPE_ROOTS: Record<string, string> = {
  Params: 'setting:', Exposure: 'setting:exposure', NetworkParams: 'setting:network', AccessParams: 'setting:access', WaterParams: 'setting:water',
  StreetOverlay: 'setting:street', ClusterParams: 'setting:cluster', RightsizeParams: 'setting:rightsize', ScaffoldParams: 'setting:scaffold',
  ProfileScalars: 'setting:profile', CellData: 'data:', Fields: 'field:', SimResult: 'result:', Metrics: 'metric:', Manifest: 'manifest:',
};

export interface Fn { id: string; file: string; line: number; exported: boolean; doc: string; reads: string[]; calls: string[]; sets: string[] }
export interface Const { id: string; file: string; line: number; exported: boolean; doc: string; value: string }
export interface Extract { functions: Fn[]; constants: Const[] }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

/** The comment directly above a declaration, or at the end of its line, as plain text. */
function docOf(src: string, at: number, end: number): string {
  const above = src.slice(0, at).replace(/(?:export |async |const |let |static |private |readonly )*$/, '');
  const m = /\/\*\*?((?:(?!\*\/)[\s\S])*)\*\/\s*$/.exec(above) ?? /((?:^[ \t]*\/\/[^\n]*\n)+)[ \t]*$/m.exec(above);
  const eol = /^[;,)\s]*?\/\/ ?([^\n]*)/.exec(src.slice(end, src.indexOf('\n', end) < 0 ? undefined : src.indexOf('\n', end)));
  const text = m && above.endsWith(m[0]) ? m[1].replace(/^\s*(?:\*|\/\/) ?/gm, '') : eol ? eol[1] : '';
  return text.replace(/^-+ .*$/gm, '').replace(/\s+/g, ' ').trim();
}

const nameOf = (file: string) => file.replace(/^src\/(sim|scene)\//, '').replace(/^src\//, '').replace(/\.ts$/, '');
const isFn = (n: Node) => n && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression' || n.type === 'FunctionDeclaration');

/** The settings, data or result path a type annotation stands for, if any. */
function typeRoot(t: Node, src: string): string | null {
  if (!t) return null;
  const text = src.slice(t.start, t.end).replace(/^:\s*/, '');
  if (/^CellData\['fields'\]/.test(text)) return 'field:';
  const pick = /^(?:Partial|Readonly|Pick)<\s*(\w+)/.exec(text);
  const name = pick ? pick[1] : /^(\w+)\s*(?:\||$)/.exec(text)?.[1];
  if (name && name in TYPE_ROOTS && !/\[\]/.test(text)) return TYPE_ROOTS[name];
  const sub = /^Params\['(\w+)'\]/.exec(text);
  return sub ? `setting:${sub[1]}` : null;
}

/** `root` extended by a property: data.fields becomes the fields, data.manifest the manifest. */
function step(root: string, prop: string): string {
  if (root === 'data:') return prop === 'fields' ? 'field:' : prop === 'manifest' ? 'manifest:' : `data:${prop}`;
  if (root === 'result:' && (prop === 'proposed' || prop === 'baseline')) return 'metric:';
  if (/^(field|metric):./.test(root)) return root;
  return root.endsWith(':') ? root + prop : `${root}.${prop}`;
}

const ARRAY_PROPS = new Set(['length', 'map', 'filter', 'some', 'every', 'includes', 'forEach', 'reduce', 'find', 'indexOf', 'slice', 'fill', 'set', 'get', 'has', 'join', 'flatMap', 'sort', 'entries', 'findIndex', 'toFixed']);

function walk(n: Node, visit: (n: Node, parent: Node | null) => boolean | void, parent: Node | null = null): void {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) { for (const c of n) walk(c, visit, parent); return; }
  if (typeof n.type !== 'string') return;
  if (visit(n, parent) === false) return;
  for (const k of Object.keys(n)) if (k !== 'type' && k !== 'typeAnnotation' && k !== 'returnType' && k !== 'typeParameters' && k !== 'typeArguments') walk(n[k], visit, n);
}

export function extract(files = [...MODEL_FILES, ...DRAWING_FILES, TYPE_FILE]): Extract {
  const functions: Fn[] = [], constants: Const[] = [];
  const fieldIds = new Set(unionMembers(TYPE_FILE, 'FieldName'));
  const mods = files.map((file) => {
    const src = readFileSync(file, 'utf8');
    const { program, errors } = parseSync(file, src);
    if (errors.length) throw new Error(`${file}: ${errors[0].message}`);
    const starts = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
    const line = (pos: number) => { let a = 0, b = starts.length; while (b - a > 1) { const m = (a + b) >> 1; if (starts[m] <= pos) a = m; else b = m; } return a + 1; };
    const fns = new Map<string, { node: Node; exported: boolean; at: number }>(), consts = new Map<string, { node: Node; exported: boolean; at: number }>();
    const imports = new Map<string, { file: string; name: string }>();
    const classes = new Set<string>();
    for (const s of (program as Node).body) {
      if (s.type === 'ImportDeclaration' && s.source.value.startsWith('.')) {
        const target = new URL(s.source.value + '.ts', `file:///${file}`).pathname.slice(1);
        for (const i of s.specifiers) if (i.type === 'ImportSpecifier') imports.set(i.local.name, { file: target, name: i.imported.name });
      }
      const exported = s.type === 'ExportNamedDeclaration';
      const decl = exported ? s.declaration : s;
      if (!decl) continue;
      if (decl.type === 'FunctionDeclaration') fns.set(decl.id.name, { node: decl, exported, at: decl.start });
      else if (decl.type === 'ClassDeclaration') {
        classes.add(decl.id.name);
        for (const m of decl.body.body) if (m.type === 'MethodDefinition') fns.set(`${decl.id.name}.${m.key.name}`, { node: m.value, exported, at: m.start });
      } else if (decl.type === 'VariableDeclaration') for (const v of decl.declarations) {
        if (v.id.type !== 'Identifier' || !v.init) continue;
        let init = v.init;
        while (init.type === 'TSAsExpression' || init.type === 'TSSatisfiesExpression') init = init.expression;
        if (isFn(init)) fns.set(v.id.name, { node: init, exported, at: v.start });
        else consts.set(v.id.name, { node: v.init, exported, at: v.start });
      }
    }
    return { file, src, line, fns, consts, imports, classes };
  });
  const byFile = new Map(mods.map((m) => [m.file, m]));
  /** The settings, data or result a call returns, from the function's return type (`accessOf(p)` is the access settings). */
  const returned = (m: (typeof mods)[number], callee: Node): string | null => {
    if (callee?.type !== 'Identifier') return null;
    const at = m.fns.has(callee.name) ? { file: m.file, name: callee.name } : m.imports.get(callee.name);
    const home = at && byFile.get(at.file), f = home?.fns.get(at!.name);
    return f ? typeRoot(f.node.returnType, home!.src) : null;
  };
  for (const m of mods) {
    const own = nameOf(m.file);
    for (const [name, c] of m.consts)
      constants.push({ id: `${own}#${name}`, file: m.file, line: m.line(c.at), exported: c.exported, doc: docOf(m.src, c.at, c.node.end), value: m.src.slice(c.node.start, c.node.end).replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ') });
    for (const [name, f] of m.fns) {
      const reads = new Set<string>(), calls = new Set<string>(), sets = new Set<string>();
      const env = new Map<string, string>();
      const resolve = (n: Node): string | null => {
        if (!n) return null;
        if (n.type === 'ChainExpression' || n.type === 'TSNonNullExpression' || n.type === 'TSAsExpression' || n.type === 'ParenthesizedExpression') return resolve(n.expression);
        if (n.type === 'Identifier') return env.get(n.name) ?? null;
        if (n.type === 'CallExpression') return returned(m, n.callee);
        if (n.type === 'LogicalExpression' && n.operator === '??') return resolve(n.left);
        if (n.type !== 'MemberExpression') return null;
        const root = resolve(n.object);
        if (root === null) return null;
        if (!n.computed) return ARRAY_PROPS.has(n.property.name) ? root : step(root, n.property.name);
        if (n.property.type === 'Literal' && typeof n.property.value === 'string') return step(root, n.property.value);
        if (root === 'field:' && n.property.type === 'TemplateLiteral') return `field:${n.property.quasis.map((q: Node) => q.value.cooked).join('*')}`;
        return root.endsWith(':') ? `${root}*` : root;
      };
      const bind = (pattern: Node, root: string | null): void => {
        if (!pattern) return;
        if (pattern.type === 'AssignmentPattern') return bind(pattern.left, root);
        if (pattern.type === 'Identifier') { if (root) env.set(pattern.name, root); else env.delete(pattern.name); return; }
        if (pattern.type === 'ObjectPattern' && root) for (const p of pattern.properties) {
          if (p.type !== 'Property') continue;
          const next = step(root, p.key.name ?? p.key.value);
          bind(p.value, next);
          reads.add(next);
        }
      };
      const params = (fn: Node) => { for (const p of fn.params) { const q = p.type === 'AssignmentPattern' ? p.left : p; const r = typeRoot(q.typeAnnotation, m.src); if (r) bind(q, r); else if (q.type === 'Identifier') env.delete(q.name); } };
      params(f.node);
      walk(f.node.body, (n, parent) => {
        if (isFn(n)) { params(n); return; }
        if (n.type === 'VariableDeclarator') { const r = typeRoot(n.id.typeAnnotation, m.src) ?? resolve(n.init); if (r !== null || n.id.type === 'Identifier') bind(n.id, r); }
        if (n.type === 'AssignmentExpression') {
          const r = resolve(n.left);
          if (r && /^(result|metric):./.test(r)) sets.add(r);
          else if (n.left.type === 'Identifier' && resolve(n.right)) env.set(n.left.name, resolve(n.right)!);
        }
        if (n.type === 'MemberExpression') { const r = resolve(n); if (r && !(parent?.type === 'MemberExpression' && parent.object === n && resolve(parent))) reads.add(r); }
        if (n.type === 'MemberExpression' && n.object.type === 'ThisExpression' && name.includes('.')) {
          const own2 = `${name.split('.')[0]}.${n.property.name}`;
          if (m.fns.has(own2) && own2 !== name) calls.add(`${own}#${own2}`);
        }
        // A field named in a string is read through a helper: am('am_grocery', i).
        if (n.type === 'Literal' && typeof n.value === 'string' && n.value.includes('_') && fieldIds.has(n.value)) reads.add(`field:${n.value}`);
        if (n.type === 'Identifier') {
          if (parent?.type === 'MemberExpression' && parent.property === n && !parent.computed) return;
          if (parent?.type === 'Property' && parent.key === n && !parent.shorthand) return;
          const at = m.fns.has(n.name) || m.consts.has(n.name) || m.classes.has(n.name) ? { file: m.file, name: n.name } : m.imports.get(n.name);
          const mod = at && byFile.get(at.file);
          if (!mod || (at.file === m.file && at.name === name)) return;
          const methods = [...mod.fns.keys()].filter((k) => k.startsWith(`${at.name}.`));
          for (const k of methods) if (!(at.file === m.file && k === name)) calls.add(`${nameOf(at.file)}#${k}`); // a class: what it does, its methods do
          if (methods.length) return;
          if (mod.fns.has(at.name)) calls.add(`${nameOf(at.file)}#${at.name}`);
          else if (mod.consts.has(at.name)) reads.add(`constant:${nameOf(at.file)}#${at.name}`);
        }
      });
      // A returned object literal sets the result or metric it is typed as.
      const ret = f.node.returnType ? m.src.slice(f.node.returnType.start, f.node.returnType.end).replace(/^:\s*/, '') : '';
      const root = /^SimResult\b/.test(ret) ? 'result:' : /^(Partial<)?Metrics\b/.test(ret) ? 'metric:' : null;
      if (root) walk(f.node.body, (n, parent) => {
        if (n.type === 'ObjectExpression' && (parent?.type === 'ReturnStatement' || (parent?.type === 'VariableDeclarator' && /SimResult|Metrics/.test(m.src.slice(parent.id.start, parent.id.end)))))
          for (const p of n.properties) if (p.type === 'Property' && !p.computed) sets.add(root + (p.key.name ?? p.key.value));
      });
      functions.push({ id: `${own}#${name}`, file: m.file, line: m.line(f.at), exported: f.exported, doc: docOf(m.src, f.at, f.node.start), reads: [...reads].filter((r) => !/^(setting|data|field|result|metric|manifest):$/.test(r)).sort(), calls: [...calls].sort(), sets: [...sets].sort() });
    }
  }
  return { functions, constants };
}

/** The members of an exported interface, with their comments. */
export function interfaceMembers(file: string, name: string): { key: string; doc: string }[] {
  const src = readFileSync(file, 'utf8');
  for (const s of (parseSync(file, src).program as Node).body) {
    const d = s.declaration ?? s;
    if (d.type === 'TSInterfaceDeclaration' && d.id.name === name)
      return d.body.body.filter((m: Node) => m.type === 'TSPropertySignature').map((m: Node) => ({ key: m.key.name ?? m.key.value, doc: docOf(src, m.start, m.end) }));
  }
  throw new Error(`${name} not found in ${file}`);
}

/** The names in an exported union of string literals. */
export function unionMembers(file: string, name: string): string[] {
  const src = readFileSync(file, 'utf8');
  for (const s of (parseSync(file, src).program as Node).body) {
    const d = s.declaration ?? s;
    if (d.type !== 'TSTypeAliasDeclaration' || d.id.name !== name) continue;
    const out: string[] = [];
    const go = (t: Node): void => { if (t.type === 'TSUnionType') t.types.forEach(go); else if (t.type === 'TSLiteralType') out.push(t.literal.value); else if (t.type === 'TSTemplateLiteralType') out.push(src.slice(t.start, t.end)); };
    go(d.typeAnnotation);
    return out;
  }
  throw new Error(`${name} not found in ${file}`);
}
