import { describe, expect, it } from 'vitest';
import { DOMAIN_LABELS, GENERATOR_LABELS, SECTOR_LABELS, ZONE_LABELS } from '../src/scene/palette';
import { DOMAIN_HELP, HELP, SECTOR_HELP, ZONE_HELP, targetHelp } from '../src/ui/help';

const BRITISH = /\b(\w*colour\w*|centre\w*|metre\w*|neighbour\w*|behaviour\w*|favour\w*|organis\w*|modell\w*|mould\w*|grey|travell\w*|programme\w*|licence)\b/i;

describe('help text', () => {
  const all = [
    ...Object.values(HELP).flatMap((h) => [h.text, 'source' in h ? h.source ?? '' : '']),
    ...Object.values(ZONE_HELP), ...Object.values(SECTOR_HELP), ...Object.values(DOMAIN_HELP),
    ...(['repair', 'clean', 'growth'] as const).map((p) => targetHelp(p, 100_000).text),
    ...Object.values(GENERATOR_LABELS),
  ];

  it('is written in American English and full sentences', () => {
    for (const t of all) expect(t, t).not.toMatch(BRITISH);
    for (const h of Object.values(HELP)) expect(h.text, h.text).toMatch(/[.)]$/);
  });

  it('explains every legend color', () => {
    for (const k of Object.keys(ZONE_LABELS)) expect(ZONE_HELP[Number(k)]).toBeTruthy();
    for (const k of Object.keys(SECTOR_LABELS)) expect(SECTOR_HELP[Number(k)]).toBeTruthy();
    for (const k of Object.keys(DOMAIN_LABELS)) expect(DOMAIN_HELP[Number(k)]).toBeTruthy();
  });
});
