/**
 * Which plan each control acts in (issue #101). A control that does nothing in the plan on the map is
 * hidden there; one that acts is shown. The tag is `data-plans="repair clean growth"` (any subset), and
 * `applyPlan` marks the ones to hide with `plan-off`, which the stylesheet turns into `display: none`.
 * Untagged controls act in every plan.
 *
 * Where the settings are read (checked against the model, not the interface):
 *  - Step 2 weights and distances, the wildfire and nuisance extents and buffers, mitigation, height limit,
 *    intensity, green budget and terrain sensitivity: all three plans.
 *  - Center counts and siting, street conversion, retreat shares: sprawl repair only.
 *  - The two sliders under "New residents to welcome" (consolidation, and moving people out of hazard
 *    zones, which sets all three retreat shares): sprawl repair only, as nobody is moved in the other plans.
 *  - The retreat on/off switches and the flood extent: sprawl repair, and clean slate (where a switch only
 *    decides whether that hazard's land is left unbuilt, whatever the share). Growth never reads them.
 *  - Transit emphasis: sprawl repair and clean slate. Growth does not use it.
 *  - Neighborhood bus routes, kept airports and seaports, jobs to plan: clean slate only. Growth always keeps airports and seaports.
 *  - Street pattern: clean slate and growth.
 */
import type { PlanMode } from '../types';

export const PLANS: PlanMode[] = ['repair', 'clean', 'growth'];

/** Tag a control with the plans it acts in. */
export function onlyIn<T extends HTMLElement>(node: T, ...plans: PlanMode[]): T {
  node.dataset.plans = plans.join(' ');
  return node;
}

/** Whether a tagged element acts in `plan` (an untagged one acts in every plan). */
export function actsIn(node: HTMLElement, plan: PlanMode): boolean {
  const tag = node.dataset.plans;
  return !tag || tag.split(' ').includes(plan);
}

/** Whether an element, or any ancestor, is hidden for `plan` by a plan tag. */
export function shownInPlan(node: Element, plan: PlanMode): boolean {
  for (let n: Element | null = node; n; n = n.parentElement) if (!actsIn(n as HTMLElement, plan)) return false;
  return true;
}

/** Hide what does nothing in `plan` and show the rest, under `root`. */
export function applyPlan(root: HTMLElement, plan: PlanMode): void {
  for (const n of root.querySelectorAll<HTMLElement>('[data-plans]')) n.classList.toggle('plan-off', !actsIn(n, plan));
}

/** Plain names for the "Applies to" column of the settings reference. */
export const PLAN_NAMES: Record<PlanMode, string> = { repair: 'Sprawl repair', clean: 'Clean slate', growth: 'Growth' };
