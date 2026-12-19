/**
 * Settings kept in localStorage, and their migration from the project's old name (issue #47).
 * Imported first by main.ts, so every module that reads a setting sees the new key.
 */

/** Settings keys moved from `civicmorph.*` to `citymorph.*`. */
const MIGRATED = ['explain', 'panels', 'view', 'units', 'overpass.mirror'];

/**
 * Compatibility migration for the rename from CivicMorph to City Morph: copy each old
 * `civicmorph.*` setting to its `citymorph.*` key once (unless one is already set), then delete
 * the old key, so people keep their panel layout, view and units. Safe to run on every load.
 */
export function migrateStorage(store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): void {
  for (const k of MIGRATED) {
    const old = `civicmorph.${k}`; // the pre-rename key, read only to migrate it
    const value = store.getItem(old);
    if (value === null) continue;
    if (store.getItem(`citymorph.${k}`) === null) store.setItem(`citymorph.${k}`, value);
    store.removeItem(old);
  }
}

/** Whether any `citymorph.*` setting is stored (a stored `citymorph.level` aside, which is what the caller asks about). */
export function hasSettings(store: Pick<Storage, 'length' | 'key'>): boolean {
  for (let i = 0; i < store.length; i++) if (store.key(i)?.startsWith('citymorph.')) return true;
  return false;
}

/**
 * Whether this browser had City Morph settings before this page loaded (a returning visitor).
 * Read here, after the migration and before anything else writes a setting, so the experience
 * level (issue #78) can default returning visitors to Advanced and leave nothing they use hidden.
 */
export let returningVisitor = false;

try {
  migrateStorage(localStorage);
  returningVisitor = hasSettings(localStorage);
} catch {
  /* no storage (private mode, a worker or tests): nothing to migrate */
}
