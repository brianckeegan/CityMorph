// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { defaultParams } from '../src/sim/presets';
import type { Manifest } from '../src/types';
import { ControlPanel } from '../src/ui/controls';
import { LEVELS, type Level, rank, setLevel } from '../src/ui/levels';

const manifest = JSON.parse(readFileSync('public/data/boulder/manifest.json', 'utf8')) as Manifest;

function levelOk(e: Element, level: Level): boolean {
  for (let n: Element | null = e; n; n = n.parentElement) {
    const need = (n as HTMLElement).dataset?.level as Level | undefined;
    if (need && rank(need) > rank(level)) return false;
    if (level !== 'beginner' && n.classList.contains('beginner-only')) return false;
    if ((n as HTMLElement).hidden) return false;
  }
  return true;
}

/** The plan rules: the old stylesheet's classes, or the new plan-off marks. */
function planOk(e: Element, plan: string, root: HTMLElement): boolean {
  const legacy = !root.querySelector('[data-plans]');
  for (let n: Element | null = e; n && n !== root.parentElement; n = n.parentElement) {
    const c = n.classList;
    if (legacy) {
      if (plan !== 'repair' && c.contains('repair-only')) return false;
      if (plan === 'repair' && c.contains('clean-only')) return false;
      if (plan !== 'growth' && c.contains('growth-only')) return false;
      if (plan === 'growth' && (c.contains('not-growth') || c.contains('clean-slate-only'))) return false;
      if (plan === 'repair' && c.contains('street-pattern')) return false;
    } else {
      const pl = (n as HTMLElement).dataset?.plans;
      if (pl && !pl.split(' ').includes(plan)) return false;
    }
  }
  return true;
}

it('count', () => {
  localStorage.clear();
  const params = defaultParams(1800, 100_000);
  const panel = new ControlPanel(params, manifest, () => {}, () => {});
  document.body.append(panel.root);
  const out: string[] = [];
  const sel = 'input[type=range], select, input[type=checkbox], .segmented[role=radiogroup], .scenario-cards';
  for (const plan of ['repair', 'clean', 'growth'] as const) {
    params.plan = plan;
    (panel as any).paintPlan?.();
    // plan buttons repaint classes through click
    const btn = [...panel.root.querySelectorAll('.plan-switch button')][['repair', 'clean', 'growth'].indexOf(plan)] as HTMLButtonElement;
    btn.click();
    const row: string[] = [];
    for (const level of LEVELS) {
      setLevel(level);
      const els = [...panel.root.querySelectorAll(sel)].filter((e) => !e.closest('.plan-switch') || e.matches('.plan-switch'))
        .filter((e) => !e.matches('.plan-switch') || false)
        .filter((e) => levelOk(e, level) && planOk(e, plan, panel.root));
      row.push(`${level}=${els.length}`);
      if (process.env.LIST) out.push(`  ${plan}/${level}: ` + els.map((e) => (e as HTMLElement).getAttribute('aria-label') ?? e.closest('div')?.textContent?.slice(0, 28) ?? '?').join(' | '));
    }
    out.unshift(`${plan}: ${row.join(' ')}`);
  }
  writeFileSync(process.env.OUT ?? '/tmp/claude-0/s/837932175234/scratchpad/count.txt', out.join('\n'));
});
