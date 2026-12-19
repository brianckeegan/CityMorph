import { describe, expect, it } from 'vitest';
import { migrateStorage } from '../src/storage';

function memory(init: Record<string, string>) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe('settings migration from the old name (#47)', () => {
  it('moves each old key to its new name and deletes the old one', () => {
    const s = memory({ 'civicmorph.units': 'imperial', 'civicmorph.panels': '{"a":true}', 'civicmorph.overpass.mirror': 'https://x/api' });
    migrateStorage(s);
    expect(Object.fromEntries(s.m)).toEqual({ 'citymorph.units': 'imperial', 'citymorph.panels': '{"a":true}', 'citymorph.overpass.mirror': 'https://x/api' });
  });

  it('keeps a value already set under the new name, and runs safely again', () => {
    const s = memory({ 'citymorph.view': 'new', 'civicmorph.view': 'old', 'other.key': '1' });
    migrateStorage(s);
    migrateStorage(s);
    expect(Object.fromEntries(s.m)).toEqual({ 'citymorph.view': 'new', 'other.key': '1' });
  });
});
