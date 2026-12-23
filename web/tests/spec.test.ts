// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAGES, SPEC, TRACE, check, extract, graph, graphJson, loadSpec, pages, ruleReads, traceJson } from '../scripts/spec/build';

/** The model specification (spec/, docs/reference/model/) against the code. `npm run docs:spec` sets WRITE_SPEC and rewrites the generated files. */
const spec = loadSpec(), code = extract();
const files = (): Record<string, string> => ({
  [`${SPEC}/graph.json`]: graphJson(graph(spec, code)),
  [TRACE]: traceJson(spec, code),
  ...Object.fromEntries(Object.entries(pages(spec, code)).map(([f, text]) => [`${PAGES}/${f}`, text])),
});

if (process.env.WRITE_SPEC === '1') {
  it('writes the model specification pages', () => {
    expect(check(spec, code)).toEqual([]);
    for (const [f, text] of Object.entries(files())) writeFileSync(f, text);
  });
} else {
  describe('model specification (spec/)', () => {
    it('describes every setting, constant, data field and figure in the code, with the same values', () => {
      expect(check(spec, code), 'Update spec/*.json to match the code, then run `npm run docs:spec` in web/.').toEqual([]);
    });

    it('has up-to-date pages and graph', () => {
      for (const [f, text] of Object.entries(files())) expect(readFileSync(f, 'utf8') === text, `${f} is out of date. Run \`npm run docs:spec\` in web/ and commit the result.`).toBe(true);
    });

    it('reports what is missing, wrong or invented', () => {
      const bad = structuredClone(spec);
      bad.settings.splice(bad.settings.findIndex((s) => s.id === 'maxStories'), 1);
      bad.constants.find((c) => c.id === 'standards#SHORT_WALK')!.value = '500';
      bad.outputs.push({ id: 'metric:happiness', means: 'Not measured.' });
      bad.rules.find((r) => r.id === 'capacity')!.reads!.push('setting:growth.seed');
      bad.rules.find((r) => r.id === 'view-parks')!.reads = [];
      const said = check(bad, code).join('\n');
      expect(said).toContain('setting `maxStories` is in the code but not in spec/settings.json');
      expect(said).toContain('constant `standards#SHORT_WALK` is 400 in the code and 500');
      expect(said).toContain('output `metric:happiness` is in spec/outputs.json but not in the code');
      expect(said).toContain('rule `capacity` says it reads `setting:growth.seed`, but its code does not');
      expect(said).toContain('no rule reads setting `viewParks`');
    });

    it('follows settings through names, helpers and functions', () => {
      const f = (id: string) => code.functions.find((v) => v.id === id)!;
      expect(f('penalty#penalties').reads).toEqual(expect.arrayContaining(['setting:penalties.flood.buffer', 'field:d_flood_min', 'setting:profile.terrainSensitivity']));
      expect(f('zones#capZone').reads).toContain('constant:standards#PENALTY_LIMITS');
      expect(f('overlays/access#placeHubs').reads).toContain('setting:access.on');
      expect(ruleReads(spec, code).get('zone-repair')).toContain('setting:profile.transit');
    });

    it('answers what a setting affects and what a figure depends on', () => {
      const { edges } = graph(spec, code);
      const has = (from: string, to: string, type: RegExp) => edges.some((e) => e.from === from && e.to === to && type.test(e.type));
      expect(has('setting:maxStories', 'rule:capacity', /^reads$/)).toBe(true);
      expect(has('rule:capacity', 'quantity:new-floor', /^caps$/)).toBe(true);
      expect(has('setting:maxStories', 'result:newFloor', /^changes/)).toBe(true);
      // A drawing choice changes no result.
      expect(edges.filter((e) => e.from === 'setting:concentration' && e.type.startsWith('changes'))).toEqual([]);
    });
  });
}
