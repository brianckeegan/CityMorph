// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runSimulation } from '../src/sim/model';
import { defaultParams } from '../src/sim/presets';
import type { ChosenCenter, Params, SimResult } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { params as townParams, town } from './fixtures';

/** The Step 3 list and the "Edit centers on map" toggle (#162): a click selects, removing asks first, dropped centers come back one by one. */
let controls: ControlPanel;
let p: Params;
let result: SimResult;
const select = vi.fn<(id: string, focus?: boolean) => void>(), remove = vi.fn<(id: string) => void>(), restore = vi.fn<(id: string | null) => void>();
const editor = { select, remove, restore, needsConfirm: (c: ChosenCenter) => !c.added };
const changed = vi.fn();

const rows = () => [...controls.root.querySelectorAll<HTMLLIElement>('.center-list li')];

beforeEach(() => {
  localStorage.clear();
  const d = town(60);
  p = townParams((q) => { q.regionalCores = 1; q.townCenters = 1; q.neighborhoodCenters = 0; });
  controls = new ControlPanel(p, d.manifest, changed, () => {});
  select.mockClear(); remove.mockClear(); restore.mockClear();
  controls.editor = editor;
  result = runSimulation(d, p);
  controls.showResult(result);
  changed.mockClear();
});

describe('the Step 3 list', () => {
  it('selects a center on a click and removes nothing', () => {
    const row = rows()[0];
    row.querySelector<HTMLButtonElement>('.crow')!.click();
    expect(editor.select).toHaveBeenCalledWith(result.centers[0].id);
    expect(editor.remove).not.toHaveBeenCalled();
    expect(p.excludedCenters).toEqual([]);
    expect(changed).not.toHaveBeenCalled();
  });

  it('asks before the \u2715 removes a computed center, and Keep leaves it', () => {
    const id = result.centers[1].id;
    rows()[1].querySelector<HTMLButtonElement>('.cx')!.click();
    expect(editor.remove).not.toHaveBeenCalled();
    expect(rows()[1].textContent).toContain('Remove');
    expect(rows()[1].querySelector('.ask-text')!.textContent).toContain(`${result.centers[1].name}?`);
    [...rows()[1].querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Keep')!.click();
    expect(editor.remove).not.toHaveBeenCalled();
    expect(rows()[1].querySelector('.crow')).toBeTruthy();
    rows()[1].querySelector<HTMLButtonElement>('.cx')!.click();
    [...rows()[1].querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Remove')!.click();
    expect(editor.remove).toHaveBeenCalledWith(id);
  });

  it('asks on Delete or Backspace too, and a hand-placed center goes without asking', () => {
    const key = (k: string) => rows()[1].querySelector('.crow')!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    key('Delete');
    expect(editor.remove).not.toHaveBeenCalled();
    expect(rows()[1].querySelector('.ask-text')).toBeTruthy();
    // A hand-placed center has nothing computed to lose.
    const added = { ...result.centers[1], id: 'm0', added: true };
    controls.showResult({ ...result, centers: [result.centers[0], added] } as SimResult);
    rows()[1].querySelector<HTMLButtonElement>('.cx')!.click();
    expect(editor.remove).toHaveBeenCalledWith('m0');
  });

  it('lists dropped centers in a collapsed group and restores each one, or all', () => {
    p.excludedCenters = ['a1', 'a7'];
    controls.showResult(result);
    const box = controls.root.querySelector<HTMLDetailsElement>('.dropped-list')!;
    expect(box.hidden).toBe(false);
    expect(box.open).toBe(false);
    expect(box.querySelector('summary')!.textContent).toBe('Dropped (2)');
    const buttons = [...box.querySelectorAll<HTMLButtonElement>('.dropped .link')];
    expect(buttons).toHaveLength(2);
    buttons[1].click();
    expect(editor.restore).toHaveBeenCalledWith('a7');
    [...box.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Restore all')!.click();
    expect(editor.restore).toHaveBeenCalledWith(null);
    p.excludedCenters = [];
    controls.showResult(result);
    expect(box.hidden).toBe(true);
  });

  it('puts no \u2715 on the clean slate\u2019s civic core', () => {
    const q = townParams((x) => { x.plan = 'clean'; x.townCenters = 2; x.neighborhoodCenters = 3; });
    const clean = runSimulation(town(60), q);
    q.plan = 'clean';
    p.plan = 'clean';
    controls.showResult(clean);
    expect(rows()[0].querySelector('.cx')).toBeNull();
    expect(rows()[1].querySelector('.cx')).toBeTruthy();
  });
});

describe('the edit toggle', () => {
  it('is in Step 3 for every plan, off by default, and reports the mode', () => {
    const on = vi.fn();
    controls.onCenterEditing = on;
    const input = controls.root.querySelector<HTMLInputElement>('.seed-editor input[type=checkbox]')!;
    expect(input.checked).toBe(false);
    expect(controls.centerEditing).toBe(false);
    input.checked = true;
    input.dispatchEvent(new Event('change'));
    expect(on).toHaveBeenCalledWith(true);
    expect(controls.centerEditing).toBe(true);
    controls.stopCenterEditing();
    expect(on).toHaveBeenLastCalledWith(false);
    expect(input.checked).toBe(false);
    expect(controls.root.querySelectorAll('.seed-editor input[type=checkbox]')).toHaveLength(1); // one toggle, not one per plan
  });

  it('keeps centers placed by hand when the siting changes, and resets the dropped ones and tier choices', () => {
    p.addedCenters = [{ x: 500, y: 500, tier: 'town' }];
    p.excludedCenters = ['a1'];
    p.centerTiers = { a0: 'town' };
    const modes = [...controls.root.querySelectorAll<HTMLButtonElement>('[aria-label="Site centers by"] button')];
    expect(modes.length).toBe(3);
    modes.find((b) => b.textContent === 'Terrain only')!.click();
    expect(p.centerSiting).toBe('terrain');
    expect(p.addedCenters).toEqual([{ x: 500, y: 500, tier: 'town' }]);
    expect(p.excludedCenters).toEqual([]);
    expect(p.centerTiers).toEqual({});
    expect(controls.root.querySelector('.seed-note')!.textContent).toContain('reset');
  });
});

describe('defaults', () => {
  it('start with nothing edited', () => {
    const d = defaultParams(null);
    expect(d.addedCenters).toEqual([]);
    expect(d.centerTiers).toEqual({});
    expect(d.excludedCenters).toEqual([]);
  });
});
