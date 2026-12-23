import { GENERATOR_LABELS } from '../scene/palette';
import { NOISE_BANDS, PROFILES, PROFILE_GROUPS, applyProfile, assignInPlace, clampParams, snapNoise, targetRange } from '../sim/presets';
import type { Generator, TransitNetwork } from '../sim/transport';
import { FLAG_VIEW_PARK, NUISANCES, type ChosenCenter, type Nuisance, RELOCATABLE, type Relocatable, RIGHTSIZE_REUSES, type RightsizeReuse, growthModelOf, type CenterSiting, type GrowthMode, type GrowthModel, type Manifest, type NetworkParams, type Params, type PlanMode, type SimResult, type StreetPattern, type PenaltySetting } from '../types';
import { type Slider, el, explainBlock, fieldHead, fmt, infoButton, slider, toggle } from './dom';
import { HELP, type Help, type HelpKey, PROFILE_HELP, targetHelp } from './help';
import { overridden } from './overridden';
import { declineWhere, intoHazardZones, movesNote, planFitNote, provocationNote, relocationNote, retreatSummary, rightsizeNote, sliderConsolidated } from './fit';
import { type SliderKind, bindText, onUnits, tpl } from './units';
import { type ControlId, getLevel, lv, lvMin, onLevel, tour } from './levels';
import { BEGINNER_SCENARIOS, PROFILE_CARDS } from './scenarios';
import { hubNote } from './accessMetrics';
import { applyPlan, onlyIn } from './plans';
import { hazardMove, setHazardMove } from '../sim/hazardMove';
import { CONSOLIDATION_MAX, CONSOLIDATION_MIN, targetFloor } from '../sim/presets';
import { ACCESS_CATEGORIES, ACCESS_LABELS, ACCESS_PROXIES, accessOf } from '../sim/overlays/access';
import { overlayCard, overlaysSection } from './overlays';
import { clusterCard, type ClusterCard } from './clusterOverlay';
import { streetCard } from './streetOverlay';
import { MAX_CENTERS, MIXES, type Tiers, mixOf, setCenters, spread, tiersOf, totalOf } from '../sim/centerMix';

/** Growth models that find their own centers, so have no seeds to place. */
const SEEDLESS: GrowthModel[] = ['annealing'];
const EDIT_HINT = 'Click open land to add a center (a long press on touch), click a center for its options, drag to move it. Ctrl or Cmd+Z undoes the last edit. Esc to finish.';
const SEEDLESS_NOTE = 'This model finds its own centers, so seeds cannot be placed. Pick another model to place them.';

/** Set an element's text from a template that follows the units setting. */
function unitText<T extends HTMLElement>(node: T, template: string): T {
  bindText(node, () => tpl(template));
  return node;
}

type Section = { body: HTMLElement; summary: HTMLElement; root: HTMLElement };

/**
 * Left-hand panel: the manual's seven regional steps, each with its controls.
 * Every change mutates `params` and calls `onChange`; the worker coalesces runs.
 */
export class ControlPanel {
  readonly root: HTMLElement;
  private sliders: Record<string, Slider> = {};
  private toggles: Record<string, { set: (v: boolean) => void }> = {};
  private centerList!: HTMLElement;
  private droppedBox!: HTMLElement;
  private summaries: Record<string, HTMLElement> = {};
  private profileSelect!: HTMLSelectElement;
  private profileCards: { b: HTMLButtonElement; id: string }[] = [];
  private profileBlurb!: HTMLElement;
  private paintSiting?: () => void;
  private paintPlan: () => void = () => {};
  private paintMode: () => void = () => {};
  private baselinePop: number | null = null;
  /** The target slider counts from "None" and runs below 0 (issue #121): its position for a growth target. */
  private toU: (target: number) => number = (t) => t;
  /** The shares the latest result was run with: the counts on the two moving sliders belong to these. */
  private shownShares = { consolidation: 0, hazard: 0, target: 0 };
  private paintNetwork: () => void = () => {};
  private paintGrowth: () => void = () => {};
  private paintStreetPattern: () => void = () => {};
  private paintRetreat: () => void = () => {};
  /** Repaints the two moving sliders under the target from the settings and the latest result. */
  private paintMoves: () => void = () => {};
  /** Under the switch that keeps today's frequent lines: the new and the kept length, and any kept line that meets nothing. */
  private keepNote = el('p', { class: 'move-note muted', role: 'status' });
  private networkNote = el('p', { class: 'hint' });
  private parkingNote = el('p', { class: 'move-note muted', 'data-move': 'parking' });
  private paintMix: () => void = () => {};
  private paintAccess: () => void = () => {};
  private accessNote: HTMLElement = el('p');
  /** Proportions of regional, town and neighborhood centers that the number-of-centers slider keeps. */
  private mixRatio: Tiers = MIXES[1].ratio;
  /** Called when only the transit network settings change (no model rerun needed). */
  onNetworkChange: () => void = () => {};
  /** Editing centers on the map was turned on or off (issue #162). */
  onCenterEditing: (on: boolean) => void = () => {};
  /** Whether centers are being edited on the map. */
  centerEditing = false;
  private paintSeeds: () => void = () => {};
  private paintEdit: () => void = () => {};
  /** What the list and the map ask of the editor on the map: select, remove, restore. Set by the app. */
  editor?: { select(id: string, focus?: boolean): void; remove(id: string): void; restore(id: string | null): void; needsConfirm(c: ChosenCenter): boolean };
  /** The center in the list that is asking "Remove?" now. */
  private asking: string | null = null;
  private droppedOpen = false;
  /** The names of the centers seen so far, by id, so a dropped center can be listed by name. */
  private seen = new Map<string, { name: string; tier: string }>();
  private lastResult?: SimResult;
  private lastNet?: TransitNetwork;
  private editNote = el('p', { class: 'hint seed-note', role: 'status' });
  /** Says when the plan uses settings the current level hides. */
  private levelNote = lv('note.level', el('p', { class: 'level-note', role: 'status' }));
  private cards: { b: HTMLButtonElement; id: string }[] = [];

  constructor(
    private params: Params, private manifest: Manifest, private onChange: () => void,
    private onFocusMode: (mode: 'domains' | 'penalty' | 'zones' | 'sectors' | 'suitability' | 'siting' | 'hazards' | 'access' | 'water') => void,
  ) {
    clampParams(this.params); // settings from an older version or a link may lie outside today's ranges
    this.root = tour('steps', el('aside', { class: 'panel controls' }));
    this.build();
    // Summaries and the center list are built from the latest result; rebuild them in the new units.
    onUnits(() => {
      if (this.lastResult) this.showResult(this.lastResult);
      if (this.lastNet) this.showNetwork(this.lastNet);
    });
    onLevel(() => this.paintLevelNote());
    this.paintLevelNote();
  }

  /**
   * A level only hides controls; it never changes the plan. When the plan on the map uses something
   * the current level hides (another plan, or a scenario that is not one of the three cards), say so.
   */
  private paintLevelNote(): void {
    const level = getLevel();
    const plan = { clean: 'clean slate', growth: 'growth' } as Record<string, string>;
    let text = '';
    if (level === 'beginner' && this.params.plan !== 'repair')
      text = `The map shows the ${plan[this.params.plan]} plan, set at the Advanced level. Pick a scenario to switch back to repairing today\u2019s city, or switch to Advanced to change this plan.`;
    else if (level !== 'advanced' && this.params.plan !== 'repair')
      text = `The map shows the ${plan[this.params.plan]} plan, set at the Advanced level. Its settings are hidden here; switch to Advanced to change them.`;
    else if (level === 'beginner' && this.profileSelect && !BEGINNER_SCENARIOS.some((c) => c.id === this.profileSelect.value))
      text = `The map shows the \u201c${PROFILES[this.profileSelect.value]?.label}\u201d scenario, chosen at a higher level. Pick a card to switch, or switch levels to see its settings.`;
    this.levelNote.textContent = text;
    for (const c of this.cards) {
      // A card describes a repair of today's city, so none is picked while another plan runs.
      const on = this.params.plan === 'repair' && c.id === this.profileSelect?.value;
      c.b.classList.toggle('on', on);
      c.b.setAttribute('aria-checked', String(on));
    }
    this.paintProfileCards();
  }

  /** Intermediate: mark the card of the profile the list holds. */
  private paintProfileCards(): void {
    for (const c of this.profileCards) {
      const on = c.id === this.profileSelect?.value;
      c.b.classList.toggle('on', on);
      c.b.setAttribute('aria-checked', String(on));
    }
  }

  /** The profile chosen in the list (issue #92: a shared link carries it). */
  get profileKey(): string {
    return this.profileSelect.value;
  }

  /** A profile in words. View parks need a mountain backdrop, so in a city without one it says that they are left out. */
  private describeProfile(key: string): string {
    const { blurb, goal, tweak } = PROFILES[key];
    return `${blurb} ${goal}${tweak.viewParks && this.manifest.viewTargets === 0 ? ' This city has no mountain backdrop in its data, so the plan places no view parks.' : ''}`;
  }

  /** Show a profile as chosen without applying it: a shared link carries the settings the profile implies. */
  showProfile(key: string): void {
    if (!PROFILES[key]) return;
    this.profileSelect.value = key;
    this.profileBlurb.textContent = this.describeProfile(key);
    this.profileSelect.title = tpl(PROFILE_HELP[key].text);
    this.paintLevelNote();
  }

  /** Turn center editing off (on leaving a plan or a seeded model, on Esc or Done, or after a reset). */
  stopCenterEditing(): void {
    if (!this.centerEditing) return;
    this.centerEditing = false;
    this.paintEdit();
    this.paintSeeds();
    this.onCenterEditing(false);
  }

  /** Turn center editing on (from the popover of a selected center). */
  startCenterEditing(): void {
    if (this.centerEditing || this.editBlocked()) return;
    this.centerEditing = true;
    this.paintEdit();
    this.onCenterEditing(true);
  }

  /** Seedless growth finds its own centers, so there is nothing to place. */
  private editBlocked(): boolean {
    return this.params.plan === 'growth' && SEEDLESS.includes(this.params.growth.model);
  }

  /** Feedback from the map editor: why a place was refused. */
  setEditNote(text: string): void {
    this.editNote.textContent = tpl(text) || (this.editBlocked() ? SEEDLESS_NOTE : this.centerEditing ? EDIT_HINT : '');
    this.editNote.classList.toggle('warn', text !== '');
  }

  /** Say under a control when another setting switches it off or weakens it (overridden.ts). */
  private idleNotes = new Map<string, HTMLElement>();
  private idleHosts: Record<string, HTMLElement> = {};
  private nuisanceKind: () => Nuisance = () => 'industry';
  private paintIdle(): void {
    const notes = overridden(this.params, this.nuisanceKind());
    for (const key of new Set([...this.idleNotes.keys(), ...Object.keys(notes)])) {
      const host = this.idleHosts[key] ?? this.sliders[key]?.root;
      if (!host) continue; // a control this city does not have
      let line = this.idleNotes.get(key);
      if (!line) {
        line = el('p', { class: 'hint idle-note', role: 'status' });
        this.idleNotes.set(key, line);
        host.append(line);
      }
      line.hidden = !notes[key];
      line.textContent = notes[key]?.text ?? '';
      host.classList.toggle('idle', !!notes[key]?.off);
    }
  }

  private change() {
    // A Step 6 retreat (a scenario's, or a switch turned on) and "into hazard zones" cannot both run: the later one wins.
    if (this.params.hazardInto > 0 && hazardMove(this.params.retreat).value > 0) this.params.hazardInto = 0;
    this.paintIdle();
    this.paintMoves();
    this.paintLevelNote();
    this.onChange();
  }

  private section(step: '1' | '2' | '3' | '4' | '5' | '6' | '7' | 'O', title: string, intro: string, mode?: Parameters<ControlPanel['onFocusMode']>[0], cleanNote?: string, growthNote?: string): Section {
    const summary = el('div', { class: 'step-summary' });
    const show = mode ? el('button', { class: 'link', type: 'button' }, 'Show on map') : null;
    show?.addEventListener('click', () => this.onFocusMode(mode!));
    const body = el('div', { class: 'step-body' });
    const det = el('details', { class: step === 'O' ? 'overlays' : 'step', ...(step === '2' || step === '3' || step === 'O' ? { open: '' } : {}) },
      el('summary', {}, el('span', { class: 'step-num' }, step), el('span', { class: 'step-title' }, title)),
      unitText(el('p', { class: 'intro' }), intro),
      cleanNote ? onlyIn(unitText(el('p', { class: 'intro clean-note' }), cleanNote), 'clean') : null,
      growthNote ? onlyIn(unitText(el('p', { class: 'intro clean-note' }), growthNote), 'growth') : null,
      summary,
      show,
      body,
    );
    if (step === 'O') lv('overlays', det); else lv(`step.${step}`, det);
    this.root.append(det);
    this.summaries[step] = summary;
    return { body, summary, root: det };
  }

  private build(): void {
    const p = this.params;
    // --- scenario --------------------------------------------------------------------------
    this.profileSelect = el('select', { id: 'profile' });
    for (const group of PROFILE_GROUPS) {
      const og = el('optgroup', { label: group });
      for (const [key, prof] of Object.entries(PROFILES))
        if (prof.group === group) og.append(el('option', { value: key }, prof.label));
      this.profileSelect.append(og);
    }
    this.profileSelect.setAttribute('aria-label', 'Scenario');
    this.profileBlurb = el('p', { class: 'intro' }, this.describeProfile('optimistic_courtyard_city'));
    this.profileSelect.addEventListener('change', () => {
      assignInPlace(this.params, applyProfile(this.params, this.profileSelect.value, this.baselinePop ?? this.manifest.baseline.population));
      this.profileBlurb.textContent = this.describeProfile(this.profileSelect.value);
      this.profileSelect.title = tpl(PROFILE_HELP[this.profileSelect.value].text);
      this.paintProfileCards();
      this.sync();
      this.change();
    });
    // 20% to 200% of today's residents, with a "none" stop one step below the minimum.
    const today = this.manifest.baseline.population;
    const todayNow = () => this.baselinePop ?? this.manifest.baseline.population;
    const range = targetRange(today);
    // The slider counts from "None" (0) so that the 20% gap below the first real target is skipped, and runs below 0 into the
    // provocation side (a shrinking city, issue #121): position u below 0 is that target; above 0 it is u + `none`.
    const none = range.min - range.step;
    const floor = targetFloor(today);
    const toU = (t: number) => (t < 0 ? Math.max(floor, t) : t < range.min ? 0 : t - none);
    const fromU = (u: number) => (u < 0 ? u : u <= 0 ? 0 : u + none);
    this.toU = toU;
    const modeSeg = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': 'Growth mode' });
    const modes: [GrowthMode, string][] = [['target', 'Build to a target'], ['buildout', 'Build out the zoning']];
    const modeButtons = modes.map(([value, label]) => {
      const b = el('button', { type: 'button', role: 'radio' }, label);
      b.addEventListener('click', () => { p.growthMode = value; this.paintPlan(); this.change(); });
      return { b, value };
    });
    modeSeg.append(...modeButtons.map((x) => x.b));
    this.paintMode = () => {
      for (const x of modeButtons) {
        x.b.classList.toggle('on', x.value === p.growthMode);
        x.b.setAttribute('aria-checked', String(x.value === p.growthMode));
      }
    };
    const modeField = onlyIn(el('div', {}, fieldHead('Growth', HELP.growthMode), modeSeg), 'repair', 'clean');
    const modeNote = onlyIn(el('p', { class: 'intro' }, 'The growth plan always builds to a target.'), 'growth');
    const target = slider({
      label: 'New residents to welcome', min: floor, max: range.max - none, step: range.step,
      value: toU(p.targetResidents),
      format: (u) => {
        const v = fromU(u);
        return v < 0 ? `Provocation: \u2212${fmt.int(-v)} (\u2212${Math.round((-100 * v) / todayNow())}%)`
          : v === 0 ? 'None' : `+${fmt.int(v)} (+${Math.round((100 * v) / todayNow())}%)`;
      },
      help: targetHelp(p.plan, today),
      onInput: (u) => { p.targetResidents = fromU(u); this.change(); },
    });
    // Two sliders under the target move people who live here today into the centers' walk sheds (issues #116, #117).
    // Under each, a line says how many move once the model has run.
    const moveNote = (key: string) => onlyIn(el('p', { class: 'move-note muted', 'data-move': key }), 'repair');
    const consolidationNote = moveNote('consolidation');
    const targetNote = moveNote('target');
    const consolidation = slider({
      label: 'Move outlying residents to centers', min: CONSOLIDATION_MIN, max: CONSOLIDATION_MAX, step: 0.05, value: p.consolidation,
      format: (v) => (v < 0 ? `Provocation: \u2212${fmt.pct(-v)}, toward the edge` : v <= 0 ? 'None' : fmt.pct(v)),
      help: HELP.consolidation,
      onInput: (v) => { p.consolidation = v; this.change(); },
    });
    this.sliders.consolidation = consolidation;
    consolidation.root.append(consolidationNote);
    // One share for the three hazards (issue #117). It sits at the largest of the three retreat shares and reads
    // "Custom" when the Step 6 switches and shares differ; moving it sets all three.
    const hazardNote = moveNote('hazardMove');
    const hazardValue = () => (p.hazardInto > 0 ? -p.hazardInto : hazardMove(p.retreat).value);
    const hazard = slider({
      label: 'Move people out of hazard zones', min: -1, max: 1, step: 0.05, value: hazardValue(),
      format: (v) => {
        const m = hazardMove(this.params.retreat);
        if (v < 0) return `Provocation: \u2212${fmt.pct(-v)}, into hazard zones`;
        if (v <= 0) return 'None';
        return `${m.custom && Math.abs(m.value - v) < 1e-9 ? 'Custom, up to ' : ''}${fmt.pct(v)}`;
      },
      help: HELP.hazardMove,
      onInput: (v) => {
        // Below 0 the Step 6 shares go to 0 and the Step 2 exposure penalties relax instead (issue #121).
        p.hazardInto = v < 0 ? -v : 0;
        setHazardMove(p.retreat, Math.max(0, v));
        this.paintRetreat();
        this.change();
      },
    });
    this.sliders.hazardMove = hazard;
    hazard.root.append(hazardNote);
    // The provocation side of each slider shows from Intermediate up, or at Beginner when the plan already uses it (issue #121).
    const setProvocationRanges = () => {
      const beginner = getLevel() === 'beginner';
      target.setMin(beginner && p.targetResidents >= 0 ? 0 : floor);
      consolidation.setMin(beginner && p.consolidation >= 0 ? 0 : CONSOLIDATION_MIN);
      hazard.setMin(beginner && !(p.hazardInto > 0) ? 0 : -1);
    };
    onLevel(setProvocationRanges);
    this.paintMoves = () => {
      const m = hazardMove(p.retreat);
      setProvocationRanges();
      consolidation.set(p.consolidation);
      hazard.set(hazardValue());
      target.set(toU(p.targetResidents));
      const r = this.lastResult;
      const fresh = r?.plan === 'repair' && this.shownShares.consolidation === p.consolidation && this.shownShares.hazard === hazardValue()
        && this.shownShares.target === p.targetResidents;
      targetNote.textContent = fresh && (r!.declinedResidents ?? 0) >= 0.5
        ? `Population falls by ${fmt.int(r!.declinedResidents!)}: ${declineWhere(r!)}.` : '';
      consolidationNote.textContent = fresh && (r!.dispersedResidents ?? 0) >= 0.5
        ? `${fmt.int(r!.dispersedResidents!)} residents move out of the centers to new low-density development at the edge${(r!.dispersedPlaced ?? 0) < r!.dispersedResidents! - 0.5 ? ` (room for ${fmt.int(r!.dispersedPlaced ?? 0)})` : ''}.`
        : fresh && sliderConsolidated(r!) >= 0.5
        ? `${fmt.int(sliderConsolidated(r!))} residents move from outlying areas toward centers.` : '';
      const parts = fresh ? ([['flood', 'flood'], ['fire', 'wildfire'], ['nuisance', 'nuisance']] as const).filter(([k]) => r!.retreat[k] >= 0.5) : [];
      hazardNote.textContent = fresh && (r!.intoHazard?.total ?? 0) >= 0.5
        ? `${fmt.int(r!.intoHazard!.total)} residents move into ${intoHazardZones(r!.intoHazard!)}.`
        : p.hazardInto > 0 ? 'Exposed land takes new residents first; with no new residents to welcome, nothing moves.'
        : fresh && r!.retreatedResidents >= 0.5
        ? `${fmt.int(r!.retreatedResidents)} residents move out of ${parts.map(([, n]) => n).join(', ').replace(/, ([^,]*)$/, ' and $1')} zones.${m.custom ? ' Each hazard has its own share (set by the scenario or in Step 6).' : ''}`
        : m.custom ? 'Each hazard has its own share (set by the scenario or in Step 6).' : '';
    };
    this.paintMoves();
    this.sliders.target = target;
    target.root.classList.add('target-field');
    target.root.append(targetNote);
    const planSeg = el('div', { class: 'segmented wide plan-switch', role: 'radiogroup', 'aria-label': 'Plan' });
    const planHint = el('p', { class: 'intro' });
    const plans: [PlanMode, string, string][] = [
      ['repair', 'Sprawl repair', 'Retrofit today\u2019s city as mapped in OpenStreetMap: keep what works, intensify centers, protect the landscape.'],
      ['clean', 'Clean slate', 'Ignore every building, street, and land use except civic land (schools, campuses, hospitals, civic buildings). Lay out a new city for the same people on the same land, following the manual\u2019s principles.'],
      ['growth', 'Growth', 'Ignore every building, street, and land use except civic land (schools, campuses, hospitals, civic buildings), and let a city for the same people grow on the same land with no plan, by a simple growth model from physics.'],
    ];
    const planButtons = plans.map(([value, label, text]) => {
      const b = el('button', { type: 'button', role: 'radio' }, label);
      b.addEventListener('click', () => {
        this.params.plan = value;
        this.stopCenterEditing();
        this.paintPlan();
        this.change();
      });
      return { b, value, text };
    });
    this.paintPlan = () => {
      for (const x of planButtons) {
        const on = x.value === this.params.plan;
        x.b.classList.toggle('on', on);
        x.b.setAttribute('aria-checked', String(on));
        if (on) planHint.textContent = x.text;
      }
      const plan = this.params.plan;
      applyPlan(this.root, plan);
      this.paintIdle();
      this.root.classList.toggle('mode-buildout', plan !== 'growth' && this.params.growthMode === 'buildout');
      this.paintMode();
      this.cluster?.paint();
      this.sliders.target?.setHelp(targetHelp(plan, this.baselinePop ?? this.manifest.baseline.population));
    };
    planSeg.append(...planButtons.map((x) => x.b));
    const group = (...kids: (Node | null)[]) => el('div', { class: 'lvg' }, ...kids);
    // Intensity works with the target (it is what lets a big target fit), so it sits right under it (issue #107).
    const intensity = slider({ label: 'Intensity', min: 0.3, max: 1.3, step: 0.05, value: p.profile.intensity, format: fmt.x, help: HELP.intensity,
      onInput: (v) => { p.profile.intensity = v; this.change(); } });
    this.sliders.intensity = intensity;
    lv('target', target.root);
    lv('consolidation', onlyIn(consolidation.root, 'repair'));
    lv('hazardMove', onlyIn(hazard.root, 'repair'));
    lv('intensity', intensity.root);
    this.root.append(
      el('div', { class: 'scenario' },
        this.levelNote,
        this.scenarioCards(),
        lv('plan', group(fieldHead('Plan', HELP.plan), tour('plan', planSeg), planHint)),
        this.growthControls(),
        lv('profile', tour('profile', group(fieldHead('Scenario', HELP.profile, { for: 'profile' }), this.profileCardGrid(), this.profileSelect, this.profileBlurb))),
        lv('growthMode', group(modeField, modeNote)),
        tour('target', target.root), consolidation.root, hazard.root, intensity.root),
    );
    this.paintPlan();
    this.paintLevelNote();

    // --- 1 domains ---------------------------------------------------------------------------
    this.section('1', 'Repair domains',
      'Classifies every cell of the map by its street network and land use: connected fabric, cul-de-sac residential, commercial strips and parking, campus, open space.',
      'domains', 'Clean slate: none of this is kept. Today\u2019s domains are shown only for comparison.');

    // --- 2 preservation ----------------------------------------------------------------------
    const s2 = this.section('2', 'Preservation & reservation',
      'Each landscape feature gets a weight (how strongly it repels development) and an offset or threshold.', 'penalty');
    const pen = p.penalties;
    const pair = (key: keyof Params['penalties'] & HelpKey, name: string, bufLabel: string, min: number, max: number, step: number,
      f: (v: number) => string, kind: SliderKind = 'none', withWeight = true) => {
      const box = el('div', { class: bufLabel && withWeight ? 'feature pair-grid' : 'feature' }, el('div', { class: 'feature-name' }, name));
      const w = slider({ label: 'Weight', min: 0, max: 1, step: 0.05, value: pen[key].weight, format: fmt.weight,
        help: bufLabel ? HELP.weight : HELP[key], onInput: (v) => { pen[key].weight = v; this.change(); } });
      lv(`${key}.w` as ControlId, w.root);
      if (key === 'flood') tour('flood-weight', w.root);
      // The hilltop weight has no control (issue #106): it never moved 2% of cells, so only the scenarios set it.
      if (withWeight) box.append(w.root);
      this.sliders[`${key}.w`] = w;
      if (bufLabel) {
        const b = slider({ label: bufLabel, min, max, step, value: (pen[key] as PenaltySetting).buffer, format: f, kind, help: HELP[key],
          onInput: (v) => { (pen[key] as PenaltySetting).buffer = v; this.change(); } });
        lv(`${key}.b` as ControlId, b.root);
        box.append(b.root);
        this.sliders[`${key}.b`] = b;
      }
      lvMin(box, ...(bufLabel ? (withWeight ? [`${key}.w`, `${key}.b`] : [`${key}.b`]) : [`${key}.w`]) as ControlId[]);
      s2.body.append(box);
    };
    pair('flood', 'Floodplains (FEMA)', 'Offset from 100-yr floodplain', 0, 200, 10, fmt.len, 'length');
    pair('stream', 'Creeks & rivers', 'Riparian setback', 0, 200, 5, fmt.len, 'length');
    pair('lake', 'Lakes, reservoirs & wetlands', 'Shoreline setback', 0, 250, 5, fmt.len, 'length');
    pair('slope', 'Steep slopes', 'Slope threshold', 5, 30, 1, fmt.deg);
    pair('hilltop', 'Hilltops & prominences', 'Prominence threshold', 3, 40, 1, fmt.len, 'length', false);
    // Older bundles (and cities with none) have no hospitals, stations or schools to treat.
    const quasiCount = Object.entries(this.manifest.hazards?.quasiNuisances ?? {}).filter(([k]) => k !== 'helipad')
      .reduce((a, [, v]) => a + v.count, 0);
    if (quasiCount > 0) pair('quasi', 'Hospitals & emergency stations', 'Hospital buffer', 0, 500, 25, fmt.len, 'length');
    if ((this.manifest.schools?.count ?? 0) > 0) pair('school', 'School grounds & existing parks (protected at 1, off at 0)', '', 0, 0, 0, fmt.len);
    // Cities without a mountain backdrop (no view targets) have no corridors to protect.
    if ((this.manifest.viewTargets ?? 1) > 0)
      pair('views', `${this.manifest.backdropName ?? 'Mountain'} view corridors`, '', 0, 0, 0, fmt.len);
    const blue = toggle(`Blue Line ({elev:${this.manifest.blueLine ?? 0}}): no development above`,
      p.blueLine.enabled, (v) => { p.blueLine.enabled = v; this.change(); }, HELP.blueLine);
    this.toggles.blue = blue;
    if (this.manifest.blueLine) s2.body.append(lv('blueLine', el('div', { class: 'feature' }, blue.root)));
    const natFloodway = toggle('Regulatory floodways', p.natural.floodway,
      (v) => { p.natural.floodway = v; this.change(); });
    const natProminence = toggle('Prominences above the threshold', p.natural.prominence,
      (v) => { p.natural.prominence = v; this.change(); });
    this.toggles.natFloodway = natFloodway;
    const floodwayRow = el('div', {}, natFloodway.root);
    this.idleHosts.natFloodway = floodwayRow;
    this.toggles.natProminence = natProminence;
    s2.body.append(lv('natural', el('div', { class: 'feature' },
      el('div', { class: 'feature-name label-with-info' }, 'Natural by default (T1)', infoButton(HELP.natural, 'Natural by default')),
      explainBlock(HELP.natural), floodwayRow, natProminence.root)));

    // --- 3 centers ---------------------------------------------------------------------------
    const s3 = this.section('3', 'Commercial & employment nodes',
      'Centers become regional urban cores, town centers, and neighborhood centers, each with a walk shed measured on the street network.', 'zones',
      'Clean slate: a civic core on the best central ground, then neighborhoods on a half-mile lattice so 5-minute walk sheds just touch. Every third lattice point in each direction is a town center. Each neighborhood gets a civic green, and neighborhoods are built whole, outward from the core, until everyone is housed.');
    if (this.manifest.walkGraph) {
      const modes: [CenterSiting, string, string][] = [
        ['activity', 'Existing activity', 'Rank today\u2019s clusters of shops, offices, and services (OpenStreetMap).'],
        ['terrain', 'Terrain only', 'Ignore today\u2019s land use. Site centers on flat, even ground clear of creeks, lakes, floodplains, and knolls, using the Step 2 setbacks and thresholds. Cores stay {dist:2.4} apart, town centers {dist:1.6}, neighborhood centers {len:800}.'],
        ['blend', 'Blend', 'Terrain score, weighted toward places that already have some shops and services.'],
      ];
      const hint = el('div', { class: 'hint' });
      const seg = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': 'Site centers by' });
      const buttons = modes.map(([value, label, text]) => {
        const b = el('button', { type: 'button', role: 'radio' }, label);
        b.addEventListener('click', () => {
          this.params.centerSiting = value;
          // The ids of computed centers belong to the siting mode: dropped ones and tier choices are reset, hand-placed centers stay.
          const reset = this.params.excludedCenters.length + Object.keys(this.params.centerTiers).length;
          this.params.excludedCenters = [];
          this.params.centerTiers = {};
          paint();
          if (reset) this.setEditNote('Dropped centers and tier choices were reset for the new siting. Centers you placed stay.');
          this.change();
          if (value !== 'activity') this.onFocusMode('siting');
        });
        return { b, value, text };
      });
      const paint = () => {
        for (const x of buttons) {
          const on = x.value === this.params.centerSiting;
          x.b.classList.toggle('on', on);
          x.b.setAttribute('aria-checked', String(on));
          if (on) hint.textContent = tpl(x.text);
        }
      };
      this.paintSiting = paint;
      onUnits(paint);
      paint();
      seg.append(...buttons.map((x) => x.b));
      s3.body.append(onlyIn(lv('siting', el('div', { class: 'lvg' }, fieldHead('Site centers by', HELP.siting), seg, hint)), 'repair'));
      if (this.hasFrequent) {
        // No link or setting reaches past 0.5: the effect levels off near 0.25 (analysis/transit-scaffold).
        const near = slider({ label: 'Favor frequent transit', min: 0, max: 0.5, step: 0.05, value: p.scaffold.siting,
          format: (v) => (v <= 0 ? 'Off' : fmt.pct(v)), help: HELP.sitingFrequent,
          onInput: (v) => { this.params.scaffold.siting = v; this.change(); } });
        this.sliders.sitingFrequent = near;
        s3.body.append(onlyIn(lv('sitingFrequent', near.root), 'repair'));
      }
    }
    // One number of centers, and a tier mix for how it splits (issue #103). The three counts stay in Params.
    const maxCenters = Math.max(1, Math.min(MAX_CENTERS, this.manifest.centers?.length || MAX_CENTERS));
    this.mixRatio = totalOf(tiersOf(p)) > 0 ? tiersOf(p) : MIXES[1].ratio;
    const total = slider({ label: 'Number of centers', min: 0, max: maxCenters, step: 1, value: Math.min(totalOf(tiersOf(p)), maxCenters),
      format: (v) => String(v), help: { ...HELP.centerCount, text: `${HELP.centerCount.text} ${this.manifest.name} has ${this.manifest.centers?.length ?? 0} candidate centers.` },
      onInput: (v) => { setCenters(p, v, this.mixRatio); this.paintMix(); this.change(); } });
    this.sliders.centerCount = total;
    s3.body.append(onlyIn(lv('centerCount', total.root), 'repair'));
    const mixSeg = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': 'Tier mix' });
    const mixButtons = MIXES.map((m) => {
      const b = el('button', { type: 'button', role: 'radio', title: m.blurb }, m.label);
      b.addEventListener('click', () => {
        this.mixRatio = m.ratio;
        setCenters(p, Math.min(totalOf(tiersOf(p)), maxCenters), m.ratio);
        this.paintMix();
        this.change();
      });
      return { b, m };
    });
    mixSeg.append(...mixButtons.map((x) => x.b));
    this.paintMix = () => {
      const on = mixOf(tiersOf(p));
      for (const x of mixButtons) {
        x.b.classList.toggle('on', x.m === on);
        x.b.setAttribute('aria-checked', String(x.m === on));
      }
      total.set(Math.min(totalOf(tiersOf(p)), maxCenters));
    };
    this.paintMix();
    s3.body.append(onlyIn(lv('centerMix', el('div', { class: 'lvg' }, fieldHead('Tier mix', HELP.centerMix), mixSeg)), 'repair'));
    // Issue #162: one way to edit centers on the map, in every plan and at every level; it is the only way to add one.
    const edit = toggle('Edit centers on map', false, (on) => {
      this.centerEditing = on;
      this.paintEdit();
      this.paintSeeds();
      this.onCenterEditing(on);
    }, HELP.editCenters);
    this.paintEdit = () => {
      edit.root.querySelector('input')!.disabled = this.editBlocked();
      edit.set(this.centerEditing);
      this.setEditNote('');
    };
    s3.body.append(lv('editCenters', el('div', { class: 'lvg seed-editor' }, edit.root, this.editNote)));
    this.centerList = el('ol', { class: 'center-list' });
    this.droppedBox = el('details', { class: 'dropped-list' });
    this.droppedBox.addEventListener('toggle', () => { this.droppedOpen = (this.droppedBox as HTMLDetailsElement).open; });
    s3.body.append(lv('centerList', el('div', { class: 'lvg' }, fieldHead('Chosen centers', HELP.centers), this.centerList, this.droppedBox)));

    // --- 4 transit ---------------------------------------------------------------------------
    const s4 = this.section('4', 'Transit & infrastructure',
      'Frequent bus stops lift nearby land to general-urban intensity; the manual asks for 15 homes per acre to support frequent bus. A transit network is then designed for the plan, by one of three methods.',
      undefined, 'Clean slate: transit corridors link the core and town centers, with stops about every {len:600}, and lighter neighborhood bus routes feed them from every neighborhood center, on a connected street grid ({len:100} blocks in T4\u2013T6, {len:200} \u00d7 {len:100} in T3). The designed network below replaces them on the map.');
    const tr = slider({ label: 'Transit emphasis', min: 0.6, max: 1.6, step: 0.05, value: p.profile.transit, format: fmt.x, help: HELP.transit,
      onInput: (v) => { p.profile.transit = v; this.change(); } });
    this.sliders.transit = tr;
    s4.body.append(lv('transit', onlyIn(tr.root, 'repair', 'clean'))); // growth does not use it
    const bus = toggle('Neighborhood bus routes', p.clean.localBus,
      (v) => { p.clean.localBus = v; this.change(); }, HELP.localBus);
    onlyIn(bus.root, 'clean');
    lv('localBus', bus.root);
    this.toggles.localBus = bus;
    s4.body.append(bus.root);
    if (this.hasFrequent) {
      const keep = toggle('Keep today\u2019s frequent network', p.scaffold.keep,
        (v) => { this.params.scaffold.keep = v; this.paintKeep(); this.onNetworkChange(); }, HELP.keepFrequent);
      this.toggles.keepFrequent = keep;
      s4.body.append(onlyIn(lv('keepFrequent', el('div', { class: 'lvg' }, keep.root, this.keepNote)), 'repair'));
    }
    this.buildNetwork(s4.body);
    // --- 5 targets ---------------------------------------------------------------------------
    const s5 = this.section('5', 'Repair targets & form',
      'Capacity comes from transect zone standards, limited by penalties, view caps, and your height limit.', 'suitability');
    const add = (key: ControlId, s: Slider) => { this.sliders[key] = s; s5.body.append(lv(key, s.root)); };
    add('maxStories', slider({ label: 'Height limit', min: 2, max: 10, step: 1, value: p.maxStories,
      format: (v) => `${v} stories`,
      help: { text: `${HELP.maxStories.text} ${this.manifest.slug === 'boulder'
        ? 'Boulder caps most buildings at {ft:55} (about 5 stories).'
        : 'The manual\u2019s town fabric is mostly 2\u20135 stories, more only at urban cores.'}`, source: 'Tachieva, Sprawl Repair Manual (2010)' },
      onInput: (v) => { p.maxStories = v; this.change(); } }));
    add('green', slider({ label: 'Green budget', min: 0.5, max: 2, step: 0.05, value: p.profile.green, format: fmt.x,
      help: HELP.green,
      onInput: (v) => { p.profile.green = v; this.change(); } }));
    const streets = slider({ label: 'Street conversion', min: 0.6, max: 1.6, step: 0.05, value: p.profile.streetConversion, format: fmt.x,
      help: HELP.streets,
      onInput: (v) => { p.profile.streetConversion = v; this.change(); } });
    onlyIn(streets.root, 'repair');
    add('streets', streets);
    const parking = slider({ label: 'Parking reform', min: 0, max: 1, step: 0.05, value: p.parkingReform,
      format: (v) => (v <= 0 ? 'Keep parking as is' : fmt.pct(v)),
      help: HELP.parkingReform,
      onInput: (v) => { p.parkingReform = v; this.change(); } });
    onlyIn(parking.root, 'repair');
    parking.root.append(this.parkingNote);
    add('parkingReform', parking);
    add('concentration', slider({ label: 'Gather new buildings on fewer blocks (drawing)', min: 0, max: 1, step: 0.05, value: p.concentration,
      format: (v) => (v <= 0 ? 'Spread over every block' : v >= 1 ? 'Fewest blocks' : fmt.pct(v)),
      help: HELP.concentration,
      onInput: (v) => { p.concentration = v; this.change(); } }));

    add('terrain', slider({ label: 'Terrain sensitivity', min: 0.5, max: 1.5, step: 0.05, value: p.profile.terrainSensitivity, format: fmt.x,
      help: HELP.terrain,
      onInput: (v) => { p.profile.terrainSensitivity = v; this.change(); } }));
    s5.body.append(lv('streetPattern', onlyIn(this.buildStreetPattern(), 'clean', 'growth')));

    // --- 6 TDR --------------------------------------------------------------------------------
    const s6 = this.section('6', 'Managed retreat & transfer of development rights',
      'A share of the homes on hazard land moves to the core and town centers. Floodway and wildland become open space; land near airports, landfills and similar nuisances keeps its jobs but takes no new homes.',
      undefined, 'Clean slate: nothing to transfer. A retreat switch that is on keeps new homes off that hazard\u2019s land, whatever the share. Floodplain and wildfire land becomes greenway or fuel break; nuisance buffers take jobs but no homes. Land more than 60% penalized is never built.',
      'Growth: nobody is moved, and the retreat switches do nothing here. Flood mitigation, the wildfire settings and the nuisance buffers still steer where the city grows, through the Step 2 penalties.');
    this.buildRetreat(s6.body);
    const keep = toggle('Keep airports and seaports', p.clean.keepInfrastructure,
      (v) => { p.clean.keepInfrastructure = v; this.change(); }, HELP.keepInfrastructure);
    onlyIn(keep.root, 'clean');
    lv('keepInfrastructure', keep.root);
    this.toggles.keepInfrastructure = keep;
    s6.body.append(keep.root);
    // Jobs for the clean slate (Step 6 sets what land is left): today's jobs, or a jobs-per-home target.
    const jobsNone = 0.7;
    const jobsSlider = slider({
      label: 'Jobs to plan', min: jobsNone, max: 2, step: 0.1, value: p.clean.jobsPerHome ?? jobsNone,
      format: (v) => (v < 0.75 ? 'Today\u2019s jobs' : `${v.toFixed(1)} per home`),
      help: HELP.cleanJobs,
      onInput: (v) => { p.clean.jobsPerHome = v < 0.75 ? null : Math.round(v * 10) / 10; this.change(); },
    });
    onlyIn(jobsSlider.root, 'clean');
    lv('cleanJobs', jobsSlider.root);
    this.sliders.cleanJobs = jobsSlider;
    s6.body.append(jobsSlider.root);

    // --- 7 sector map --------------------------------------------------------------------------
    this.section('7', 'Sector map',
      'Combines everything into SmartCode sectors: preserved and reserved open space, restricted to infill growth, the G-5 sprawl repair sector, and civic and institutional land (CI), which stays as it is.',
      'sectors');
    const overlays = overlaysSection(this.root); // in the contract's order: water, street space, access, right-sizing
    this.buildWaterOverlay(overlays);
    this.buildStreetOverlay(overlays);
    this.buildAccessOverlay(overlays);
    this.buildOverlays();
    this.buildClusterOverlay(overlays); // the clustering overlay (#163), last: it applies to every plan
    this.paintPlan(); // hide the controls that do nothing in the current plan
  }

  // --------------------------------------------------------------------------- overlays
  private paintRightsize?: () => void;
  private relocateNoteEl = el('p', { class: 'hint relocate-note', role: 'status' });
  private rightsizeNoteEl = el('p', { class: 'hint rightsize-note', role: 'status' });

  /** Right-sizing (issue #128): the switch, the share of the city transformed, and what the freed land becomes. */
  private buildOverlays(): void {
    const rs = this.params.rightsize;
    const card = el('div', { class: 'feature overlay-card', 'data-overlay': 'rightsize' }, el('div', { class: 'feature-name' }, 'Right-sizing'));
    const sw = toggle('Right-size the city', rs.on, (on) => { rs.on = on; paint(); this.change(); }, HELP['overlay.rightsize']);
    this.toggles['rightsize.on'] = sw;
    const share = slider({ label: 'Share transformed', min: 0.05, max: 0.6, step: 0.05, value: Math.max(rs.threshold, 0.05), format: fmt.pct,
      help: HELP['rightsize.threshold'], onInput: (v) => { rs.threshold = v; this.change(); } });
    this.sliders['rightsize.threshold'] = share;
    const names: Record<RightsizeReuse, string> = { green: 'Green space', water: 'Stormwater', productive: 'Productive', mixed: 'A mix' };
    const seg = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': 'Freed land becomes' });
    const buttons = RIGHTSIZE_REUSES.map((value) => {
      const b = el('button', { type: 'button', role: 'radio' }, names[value]);
      b.addEventListener('click', () => { rs.reuse = value; paint(); this.change(); });
      return { b, value };
    });
    seg.append(...buttons.map((x) => x.b));
    const reuse = el('div', { class: 'lvg' }, fieldHead('Freed land becomes', HELP['rightsize.reuse']), seg);
    const fair = el('p', { class: 'hint' }, 'A what-if, not a plan: planned shrinkage has a contested history. Check who moves and where they go.');
    const more = lv('overlay.rightsize.more', el('div', { class: 'overlay-more' }, share.root, reuse, fair, this.rightsizeNoteEl));
    const paint = () => {
      sw.set(rs.on);
      share.set(Math.max(rs.threshold, 0.05));
      for (const x of buttons) {
        x.b.classList.toggle('on', x.value === rs.reuse);
        x.b.setAttribute('aria-checked', String(x.value === rs.reuse));
      }
      more.classList.toggle('disabled', !rs.on);
      for (const input of more.querySelectorAll('input, button')) (input as HTMLInputElement | HTMLButtonElement).disabled = !rs.on;
    };
    this.paintRightsize = paint;
    paint();
    card.append(lv('overlay.rightsize', sw.root), more);
    // Nothing to shrink in a clean slate: the card is hidden there.
    overlaysSection(this.root).append(onlyIn(card, 'repair', 'growth'));
  }

  /**
   * The water-led overlay's card (issue #127): a switch at Beginner; its settings from Intermediate.
   */
  private overlayCards: HTMLElement[] = [];
  private paintOverlays: () => void = () => {};
  private buildWaterOverlay(host: HTMLElement): void {
    const p = this.params;
    // --- water-led: a blue-green network laid out before the centers ---
    const w = p.water;
    const note = el('p', { class: 'step-summary overlay-note' });
    const more: HTMLElement[] = [];
    const only = (node: HTMLElement) => { more.push(node); return lv('water.more', node); };
    const on = toggle('Water-led overlay', w.on, (v) => { w.on = v; this.paintOverlays(); this.change(); }, HELP['overlay.water']);
    this.toggles.water = on;
    const width = slider({ label: 'Corridor width', min: 20, max: 120, step: 10, value: w.corridorWidth, format: fmt.len, kind: 'length',
      help: HELP['water.corridorWidth'], onInput: (v) => { w.corridorWidth = v; this.change(); } });
    const capture = slider({ label: 'Storm capture', min: 0, max: 1, step: 0.05, value: w.capture, format: (v) => (v <= 0 ? 'None' : fmt.pct(v)),
      help: HELP['water.capture'], onInput: (v) => { w.capture = v; this.change(); } });
    const depave = slider({ label: 'Depave along the network', min: 0, max: 1, step: 0.05, value: w.depave, format: (v) => (v <= 0 ? 'None' : fmt.pct(v)),
      help: HELP['water.depave'], onInput: (v) => { w.depave = v; this.change(); } });
    Object.assign(this.sliders, { 'water.corridorWidth': width, 'water.capture': capture, 'water.depave': depave });
    const show = el('button', { class: 'link', type: 'button' }, 'Show on map');
    show.addEventListener('click', () => this.onFocusMode('water'));
    const card = el('div', { class: 'overlay-card', 'data-overlay': 'water' }, on.root, only(width.root), only(capture.root), only(depave.root), note, show);
    lv('overlay.card', card);
    this.overlayCards.push(card);
    host.append(card);
    this.paintOverlays = () => {
      for (const m of more) m.classList.toggle('disabled', !w.on);
      note.hidden = !w.on || !this.lastResult?.water;
      show.hidden = !w.on;
      const r = this.lastResult?.water;
      if (r) note.textContent = `${fmt.dist(r.stats.lineKm)} of drainage line \u00b7 ${fmt.area(r.stats.corridorHa)} kept open \u00b7 storage holds ${fmt.pct(r.stats.capture)} of a design storm`
        + (r.stats.full ? `, the most that fits (asked for ${fmt.pct(w.capture)})` : '')
        + (r.stats.reachOutlet ? '' : ' \u00b7 some lines do not reach an outlet');
    };
    this.paintOverlays();
  }

  /** Overlay: the 15-minute city (#129). A switch at every level; the threshold, mode, hub budget and functions from Intermediate. */
  private buildAccessOverlay(host: HTMLElement): void {
    const a = this.params.access;
    const on = toggle('15-minute city', a.on, (v) => { a.on = v; this.paintAccess(); this.change(); }, HELP.access);
    this.toggles.access = on;
    const minutes = slider({ label: 'Minutes to reach everything', min: 10, max: 20, step: 1, value: a.minutes,
      format: (v) => `${v} minutes`, help: HELP['access.minutes'], onInput: (v) => { a.minutes = v; this.change(); } });
    this.sliders['access.minutes'] = minutes;
    const hubs = slider({ label: 'Access hubs', min: 0, max: 12, step: 1, value: a.hubs,
      format: (v) => (v === 0 ? 'None: upgrade the centers only' : `${v} land units`), help: HELP['access.hubs'],
      onInput: (v) => { a.hubs = v; this.change(); } });
    this.sliders['access.hubs'] = hubs;
    onlyIn(hubs.root, 'repair');
    const seg = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': 'Travel by' });
    const modes = (['walk', 'bike'] as const).map((value) => {
      const b = el('button', { type: 'button', role: 'radio' }, value === 'walk' ? 'Walk' : 'Bicycle');
      b.addEventListener('click', () => { a.mode = value; this.paintAccess(); this.change(); });
      return { b, value };
    });
    seg.append(...modes.map((m) => m.b));
    const cats = ACCESS_CATEGORIES.map((c) => {
      const t = toggle(ACCESS_LABELS[c], a.categories[c], (v) => {
        a.categories[c] = v;
        // At least one function always counts.
        if (!ACCESS_CATEGORIES.some((k) => a.categories[k])) a.categories[c] = true;
        this.paintAccess();
        this.change();
      }, { text: `Counts ${ACCESS_LABELS[c].toLowerCase()} toward everything. Read from ${ACCESS_PROXIES[c].proxy}; cities rebuilt with the pipeline\u2019s amenity counts use ${ACCESS_PROXIES[c].osm}.` });
      return { c, t };
    });
    const note = el('p', { class: 'move-note muted', 'data-access': 'note' });
    const show = el('button', { class: 'link', type: 'button' }, 'Show access gaps on map');
    show.addEventListener('click', () => this.onFocusMode('access'));
    this.paintAccess = () => {
      for (const m of modes) {
        m.b.classList.toggle('on', m.value === a.mode);
        m.b.setAttribute('aria-checked', String(m.value === a.mode));
      }
      for (const { c, t } of cats) t.set(a.categories[c]);
      on.set(a.on);
      minutes.set(a.minutes);
      hubs.set(a.hubs);
      hubs.root.classList.toggle('muted', !a.on);
    };
    this.paintAccess();
    // A new city's centers always hold their full mix of uses, and hubs are for a repair, so the switch has no effect there: say so beside it (F157).
    const same = onlyIn(el('p', { class: 'hint' }, 'A new city\u2019s centers always hold their full mix of uses, so the switch changes nothing in this plan.'), 'clean', 'growth');
    const card = overlayCard('access', on.root,
      el('div', { class: 'feature' }, minutes.root, el('div', {}, fieldHead('Travel by', HELP['access.mode']), seg), hubs.root,
        fieldHead('Functions that count', HELP['access.categories']), el('div', { class: 'access-cats' }, ...cats.map((x) => x.t.root))),
      note, show);
    on.root.after(same);
    lv('access.on', same);
    lv('access.on', on.root);
    lv('access.more', card.more);
    host.append(card.root);
    this.accessNote = note;
  }

  /** The overlay card's line under its controls, from the latest result. */
  private paintAccessNote(r: SimResult): void {
    const a = r.access;
    if (!a) { this.accessNote.textContent = ''; return; }
    const all = ACCESS_CATEGORIES.every((c) => accessOf(this.params).categories[c]) ? 'all six' : `all ${a.categories.length} chosen`;
    const now = a.unplaced?.length ? `This plan does not place ${a.unplaced.map((c) => ACCESS_LABELS[c].toLowerCase()).join(' or ')}`
      : `${fmt.pct(a.proposed.all)} of residents reach ${all} within ${a.minutes} minutes`;
    this.accessNote.textContent = `${now} (${fmt.pct(a.today.all)} today).${
      a.hubs.length ? ` ${hubNote(a.hubs)}` : ''}${
      ''}`;
  }

  /** Street space (issue #126): its card (ui/streetOverlay.ts), a switch at Beginner and its controls from Intermediate. */
  private paintStreet: () => void = () => {};
  private buildStreetOverlay(host: HTMLElement): void {
    tour('overlays', host.closest('details') ?? host);
    const street = streetCard(this.params, () => this.change());
    Object.assign(this.sliders, street.sliders);
    Object.assign(this.toggles, street.toggles);
    this.paintStreet = street.paint;
    this.idleHosts.street = street.root;
    host.append(street.root);
  }

  /** Clustering (issue #163): its card (ui/clusterOverlay.ts): the pull slider at every level, the rest from Intermediate. */
  private cluster?: ClusterCard;
  private buildClusterOverlay(host: HTMLElement): void {
    const card = clusterCard(this.params, () => this.change());
    Object.assign(this.sliders, card.sliders);
    this.cluster = card;
    host.append(card.root);
  }

  /** Clean slate and growth: the street pattern, and the settings that apply to it. */
  private buildStreetPattern(): HTMLElement {
    const c = this.params.clean;
    const patterns: [StreetPattern, string][] = [
      ['square', 'Square grid'], ['rotated', 'Rotated grid'], ['hex', 'Hexagonal'],
      ['triangular', 'Triangular (diagonals)'], ['voronoi', 'Organic (Voronoi)'],
      ['terrain', 'Terrain-following'], ['superblock', 'Superblocks (hierarchical)'],
    ];
    const select = el('select', { id: 'street-pattern', 'aria-label': 'Street pattern' });
    for (const [value, label] of patterns) select.append(el('option', { value }, label));
    const blurb = el('p', { class: 'hint' });
    const bearing = slider({
      label: 'Grid rotation', min: -46, max: 45, step: 1, value: c.bearing ?? -46,
      format: (v) => (v < -45 ? 'City\u2019s own' : `${v}\u00b0`), help: HELP.streetBearing,
      onInput: (v) => { c.bearing = v < -45 ? null : v; this.change(); },
    });
    const irregularity = slider({
      label: 'Irregularity', min: 0.05, max: 1, step: 0.05, value: c.irregularity, format: fmt.pct, help: HELP.streetIrregularity,
      onInput: (v) => { c.irregularity = v; this.change(); },
    });
    const blockHa = slider({
      label: 'Block size', min: 0.5, max: 2, step: 0.1, value: c.blockHa ?? 1, format: fmt.area, help: HELP.streetBlockSize,
      onInput: (v) => { c.blockHa = v; this.change(); },
    });
    const arterial = slider({
      label: 'Arterial spacing', min: 400, max: 800, step: 50, value: c.arterial ?? 600, format: fmt.len, help: HELP.streetArterial,
      onInput: (v) => { c.arterial = v; this.change(); },
    });
    this.sliders.streetBlockSize = blockHa;
    this.sliders.streetArterial = arterial;
    this.sliders.streetBearing = bearing;
    this.sliders.streetIrregularity = irregularity;
    const paint = () => {
      select.value = c.pattern;
      blurb.textContent = HELP[`streetPattern.${c.pattern}` as HelpKey].text;
      bearing.root.hidden = !['rotated', 'hex', 'triangular', 'superblock'].includes(c.pattern);
      blockHa.root.hidden = c.pattern === 'square';
      arterial.root.hidden = c.pattern !== 'superblock';
      irregularity.root.hidden = c.pattern !== 'voronoi';
    };
    select.addEventListener('change', () => { c.pattern = select.value as StreetPattern; paint(); this.change(); });
    this.paintStreetPattern = () => { paint(); bearing.set(c.bearing ?? -46); irregularity.set(c.irregularity); blockHa.set(c.blockHa ?? 1); arterial.set(c.arterial ?? 600); };
    paint();
    return el('div', { class: 'feature street-pattern' },
      fieldHead('Street pattern', HELP.streetPattern, { for: 'street-pattern' }), select, blurb, blockHa.root, bearing.root, irregularity.root, arterial.root);
  }

  /** Step 6: one block per hazard (switch, retreat share, extent), then a block for nuisances with a buffer slider per type. */
  private buildRetreat(body: HTMLElement): void {
    const p = this.params;
    const lastShare: Record<keyof Params['retreat'], number> = { flood: 0.25, fire: 0.25, nuisance: 0.25 };
    const paints: (() => void)[] = [];
    const block = (key: keyof Params['retreat'], name: string, switchLabel: string, shareLabel: string): HTMLElement => {
      const box = el('div', { class: 'feature retreat-block' }, el('div', { class: 'feature-name' }, name));
      const share = slider({ label: shareLabel, min: 0.05, max: 1, step: 0.05, value: Math.max(p.retreat[key], 0.05), format: fmt.pct,
        help: HELP[`retreat.${key}`], onInput: (v) => { lastShare[key] = v; p.retreat[key] = v; this.change(); } });
      this.sliders[`retreat.${key}`] = share;
      const sw = toggle(switchLabel, p.retreat[key] > 0, (on) => {
        p.retreat[key] = on ? lastShare[key] : 0;
        paint();
        this.change();
      }, HELP[`retreat.on.${key}`]);
      this.toggles[`retreat.${key}`] = sw;
      const paint = () => {
        const on = p.retreat[key] > 0;
        sw.set(on);
        if (on) { lastShare[key] = p.retreat[key]; share.set(p.retreat[key]); }
        share.root.classList.toggle('disabled', !on);
        share.root.querySelector('input')!.disabled = !on;
      };
      paints.push(paint);
      onlyIn(share.root, 'repair'); // a clean slate keeps homes off the land whatever the share; growth never reads it
      lv(`retreat.${key}.on` as ControlId, onlyIn(sw.root, 'repair', 'clean'));
      lv(`retreat.${key}.more` as ControlId, share.root);
      box.append(sw.root, share.root);
      return box;
    };
    const extent = <T extends string>(label: string, help: Help, options: [T, string][], get: () => T, set: (v: T) => void): HTMLElement => {
      const seg = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': label });
      const buttons = options.map(([value, text]) => {
        const b = el('button', { type: 'button', role: 'radio' }, text);
        b.addEventListener('click', () => { set(value); paint(); this.change(); });
        return { b, value };
      });
      const paint = () => {
        for (const x of buttons) {
          x.b.classList.toggle('on', x.value === get());
          x.b.setAttribute('aria-checked', String(x.value === get()));
        }
      };
      paints.push(paint);
      paint();
      seg.append(...buttons.map((x) => x.b));
      return el('div', {}, fieldHead(label, help), seg);
    };

    const flood = block('flood', 'Floodplains', 'Retreat from flooding', 'Share who move');
    flood.append(lv('extent.flood', onlyIn(extent('Flood extent', HELP['extent.flood'],
      [['floodway', 'Floodway'], ['100yr', '100-year'], ['500yr', '500-year']],
      () => p.exposure.flood, (v) => { p.exposure.flood = v; }), 'repair', 'clean'))); // growth never reads it
    // Flood mitigation: an alternative or complement to retreat. A switch, a measure and how much of the
    // 100- and 500-year floodplain it takes out (nearest the channel first; the floodway never shrinks).
    const lastReduction = { v: p.mitigation.reduction > 0 ? p.mitigation.reduction : 0.25 };
    const mitBox = tour('mitigation', lv('mitigation', el('div', { class: 'feature retreat-block' }, el('div', { class: 'feature-name' }, 'Flood mitigation'))));
    const mitShare = slider({ label: 'Floodplain reduction', min: 0.05, max: 1, step: 0.05, value: lastReduction.v, format: fmt.pct,
      help: HELP['mitigation.reduction'], onInput: (v) => { lastReduction.v = v; p.mitigation.reduction = v; this.change(); } });
    this.sliders['mitigation.reduction'] = mitShare;
    const mitSwitch = toggle('Mitigate flooding', p.mitigation.reduction > 0, (on) => {
      p.mitigation.reduction = on ? lastReduction.v : 0;
      paintMit();
      this.change();
    }, HELP['mitigation.on']);
    this.toggles['mitigation'] = mitSwitch;
    const paintMit = () => {
      const on = p.mitigation.reduction > 0;
      mitSwitch.set(on);
      if (on) { lastReduction.v = p.mitigation.reduction; mitShare.set(p.mitigation.reduction); }
      mitShare.root.classList.toggle('disabled', !on);
      mitShare.root.querySelector('input')!.disabled = !on;
    };
    paints.push(paintMit);
    const mitPenalty = slider({ label: 'Residual-risk penalty', min: 0, max: 1, step: 0.05, value: p.mitigation.penalty, format: fmt.weight,
      help: HELP['mitigation.penalty'], onInput: (v) => { p.mitigation.penalty = v; this.change(); } });
    lv('mitigation.penalty', mitPenalty.root);
    this.sliders['mitigation.penalty'] = mitPenalty;
    const paintLevee = () => {
      mitPenalty.set(p.mitigation.penalty);
    };
    paints.push(paintLevee);
    // The measure only acts once a reduction is on, so it sits with the reduction and dims until then (issue #107).
    const measureField = extent('Measure', HELP['mitigation.measure'],
      [['channel', 'Channel'], ['levee', 'Levee'], ['detention', 'Detention'], ['fill', 'Fill'], ['restoration', 'Stream restoration']],
      () => p.mitigation.measure, (v) => { p.mitigation.measure = v; paintLevee(); });
    const paintMeasure = () => measureField.classList.toggle('measure-off', !(p.mitigation.reduction > 0));
    paints.push(paintMeasure);
    mitSwitch.root.addEventListener('change', paintMeasure);
    mitBox.append(mitSwitch.root, measureField, mitShare.root, mitPenalty.root);
    const fire = block('fire', 'Wildfire', 'Retreat from wildfire', 'Share who move');
    fire.append(lv('extent.fire', extent('Wildfire extent', HELP['extent.fire'],
      [['wildland', 'Transmission zone'], ['exposed', 'Plus directly exposed']],
      () => p.exposure.fire, (v) => { p.exposure.fire = v; })));
    const fireBuf = slider({ label: 'Fire buffer', min: 0, max: 1500, step: 50, value: p.exposure.fireBuffer,
      format: (v) => (v === 0 ? 'off' : fmt.len(v)), kind: 'length', help: HELP['buffer.fire'],
      onInput: (v) => { p.exposure.fireBuffer = v; this.change(); } });
    this.sliders['buffer.fire'] = fireBuf;
    fire.append(lv('buffer.fire', fireBuf.root));
    // The two hazard weights have no retreat switch of their own: they steer where growth goes (issue #102).
    const fireW = slider({ label: 'Avoid wildfire land', min: 0, max: 1, step: 0.05, value: p.penalties.fire.weight, format: fmt.weight,
      help: HELP['penalty.fire'], onInput: (v) => { p.penalties.fire.weight = v; this.change(); } });
    this.sliders['fire.w'] = fireW;
    fire.append(lv('fire.w', fireW.root));
    const nuis = block('nuisance', 'Nuisances & aviation noise', 'Retreat from nuisances', 'Share who move');
    // One buffer control with a kind picker, in place of six sliders (issue #104). Industry carries the effect and
    // is the first kind; the others keep their own distances (different defaults, mostly weak) and are one pick away.
    const found = this.manifest.hazards?.nuisances;
    const kinds = NUISANCES.filter((k) => !found || found[k]?.count > 0);
    let kind: Nuisance = kinds[0] ?? 'industry';
    const kindName = (k: Nuisance) => (found?.[k]?.label ?? k).replace(/^./, (c) => c.toUpperCase());
    const kindSelect = el('select', { id: 'nuisance-kind', 'aria-label': 'Nuisance kind' });
    for (const k of kinds) kindSelect.append(el('option', { value: k }, kindName(k)));
    const buffer = slider({ label: 'Nuisance buffer', min: 0, max: 1000, step: 50, value: p.exposure.nuisance[kind],
      format: (v) => (v === 0 ? 'off' : fmt.len(v)), kind: 'length', help: HELP[`buffer.${kind}`],
      onInput: (v) => { p.exposure.nuisance[kind] = v; this.change(); } });
    kindSelect.addEventListener('change', () => {
      kind = kindSelect.value as Nuisance;
      buffer.set(p.exposure.nuisance[kind]);
      buffer.setHelp(HELP[`buffer.${kind}`]);
      this.paintIdle();
    });
    this.sliders['buffer.nuisance'] = buffer;
    if (kinds.length) nuis.append(lv('nuisance.buffer', el('div', { class: 'lvg' },
      fieldHead('Buffer around', HELP.bufferKind, { for: 'nuisance-kind' }), kindSelect, buffer.root)));
    // Noise is a staircase (the data has contours at a few levels), so it is a choice of bands (issue #105).
    const noise = el('select', { id: 'noise-band', 'aria-label': 'Aviation noise at or above' });
    for (const b of NOISE_BANDS) noise.append(el('option', { value: String(b) }, b === 0 ? 'Off' : `${b} dB`));
    noise.value = String(snapNoise(p.exposure.noise));
    noise.addEventListener('change', () => { p.exposure.noise = Number(noise.value); this.change(); });
    const noiseRow = el('div', { class: 'lvg' }, fieldHead('Aviation noise at or above', HELP.noise, { for: 'noise-band' }), noise);
    this.idleHosts.noise = noiseRow;
    this.nuisanceKind = () => kind;
    nuis.append(lv('noise', noiseRow));
    const nuisW = slider({ label: 'Avoid nuisance land', min: 0, max: 1, step: 0.05, value: p.penalties.nuisance.weight, format: fmt.weight,
      help: HELP['penalty.nuisance'], onInput: (v) => { p.penalties.nuisance.weight = v; this.change(); } });
    this.sliders['nuisance.w'] = nuisW;
    nuis.append(lv('nuisance.w', nuisW.root));
    // Provocation (#154): the facility itself leaves. Only the kinds this city has, each off by default.
    const relocatable = RELOCATABLE.filter((k) => kinds.includes(k));
    if (relocatable.length) {
      const names: Record<Relocatable, string> = {
        airport: 'Relocate the airport', landfill: 'Relocate landfills', wastewater: 'Relocate wastewater plants', power: 'Relocate power plants',
      };
      const group = el('div', { class: 'lvg relocate-group' }, fieldHead('What if the facility itself left?', HELP.relocate));
      for (const k of relocatable) {
        const t = toggle(names[k], p.relocate[k], (v) => { p.relocate[k] = v; this.change(); }, HELP[`relocate.${k}`]);
        this.toggles[`relocate.${k}`] = t;
        group.append(t.root);
      }
      this.relocateNoteEl.hidden = true;
      group.append(this.relocateNoteEl);
      nuis.append(lv('nuisance.relocate', group));
    }
    this.paintRetreat = () => {
      for (const k of ['flood', 'fire', 'nuisance'] as const) this.sliders[`retreat.${k}`].set(Math.max(p.retreat[k], 0.05));
      this.sliders['mitigation.reduction'].set(Math.max(p.mitigation.reduction, 0.05));
      buffer.set(p.exposure.nuisance[kind]);
      noise.value = String(snapNoise(p.exposure.noise));
      this.sliders['buffer.fire'].set(p.exposure.fireBuffer);
      for (const paint of paints) paint();
      this.paintIdle();
    };
    this.paintRetreat();
    body.append(tour('retreat', flood), mitBox, fire, nuis);
    // A city built in the browser has no data for some hazards: say so where they would be set.
    const lacks = this.manifest.live?.unavailable ?? [];
    const lackNote = (text: string) => el('div', { class: 'live-note' }, text);
    if (lacks.includes('flood')) flood.append(lackNote('FEMA flood zones could not be reached when this city was built, so no floodplains are mapped.'));
    if (lacks.includes('fire')) fire.append(lackNote('Wildfire risk data is not available for cities built in the browser; these settings change nothing.'));
    if (lacks.includes('noise')) nuis.append(lackNote('Aviation noise data is not available for cities built in the browser; the noise setting changes nothing.'));
    const show = el('button', { class: 'link', type: 'button' }, 'Show hazards & nuisances on map');
    show.addEventListener('click', () => this.onFocusMode('hazards'));
    body.append(lv('showHazards', el('div', { class: 'label-with-info' }, show, infoButton(HELP.retreatShow, 'Hazards map'))));
  }

  /** Growth plan settings: how readily newcomers settle, how many seeds, and the random seed. */
  private growthControls(): HTMLElement {
    const g = this.params.growth;
    type NumKey = 'directedness' | 'stick' | 'gravity' | 'spring' | 'seeds' | 'runs' | 'coupling' | 'temperature';
    // A setting may appear under more than one model (the sticking probability), so each slider
    // is registered under its model too; sync() sets every copy.
    const num = (key: NumKey, label: string, min: number, max: number, step: number, format: (v: number) => string,
      help: Help = HELP[key], under = '') => {
      const s = slider({ label, min, max, step, value: g[key], format, kind: format === fmt.dist ? 'distance' : 'none', help, onInput: (v) => { g[key] = v; this.change(); } });
      this.sliders[`growth.${key}${under ? `@${under}` : ''}`] = s;
      return s.root;
    };
    const models: [GrowthModel, string, string][] = [
      ['aggregation', 'Directed aggregation', 'Newcomers settle on the city\u2019s edge (Witten & Sander; Niemeyer, Pietronero & Wiesmann; Vold). Low directedness: a compact, filled-in blob. Middle: branching, like diffusion-limited aggregation. High: growth races ahead along fingers and corridors from the seeds.'],
      ['annealing', 'Simulated annealing', 'Simulated annealing of a lattice gas (Ising model): built land attracts built land, each site pays its penalty, and built sites swap places as the system cools. Cold: a few big, compact districts. Warm: a scattered mix. No fixed seeds: the biggest districts become the centers.'],
      ['gravity', 'Gravity and springs', 'Development parcels are pulled toward the seeds and each other by gravity, and push apart like springs when crowded, then settle on buildable land. Strong gravity: a dense core with satellites. Stiff springs: an even spread of towns.'],
    ];
    const groups: Record<GrowthModel, HTMLElement> = {
      aggregation: el('div', { class: 'gen-settings pair-grid' },
        num('directedness', 'Directedness', 0, 1, 0.05, (v) => (v === 0 ? 'compact' : v.toFixed(2))),
        num('stick', 'Sticking probability', 0, 1, 0.05, (v) => v.toFixed(2))),
      annealing: el('div', { class: 'gen-settings pair-grid' },
        num('coupling', 'Agglomeration (J)', 0, 2, 0.1, (v) => v.toFixed(1)),
        num('temperature', 'Temperature (T)', 0.05, 1.5, 0.05, (v) => v.toFixed(2))),
      gravity: el('div', { class: 'gen-settings pair-grid' },
        num('gravity', 'Gravity', 0, 1, 0.05, (v) => v.toFixed(2)),
        num('spring', 'Spring stiffness', 0, 1, 0.05, (v) => v.toFixed(2))),
    };
    const blurb = el('p', { class: 'hint' });
    const select = el('select', { id: 'growth-model', 'aria-label': 'Growth model' });
    for (const [value, label] of models) select.append(el('option', { value }, label));
    select.addEventListener('change', () => { g.model = select.value as GrowthModel; this.paintGrowth(); this.change(); });
    const hand = () => !!g.manual?.length && !SEEDLESS.includes(g.model);
    const seedsSlider = el('div', {}, num('seeds', 'Seeds', 1, 8, 1, (v) => String(v)));
    const handCount = el('div', { class: 'seed-count' });
    const reset = el('button', { type: 'button', class: 'link' }, 'Reset to automatic seeds');
    reset.addEventListener('click', () => {
      g.manual = null;
      this.stopCenterEditing();
      this.paintGrowth();
      this.change();
    });
    const seeds = el('div', { class: 'seed-editor' }, seedsSlider, handCount, reset);
    this.paintSeeds = () => {
      seedsSlider.hidden = hand();
      handCount.hidden = !hand();
      handCount.textContent = `${g.manual?.length ?? 0} seeds placed by hand`;
      reset.hidden = !hand();
      this.paintEdit();
    };
    this.paintGrowth = () => {
      g.model = growthModelOf(g.model); // a saved model since removed grows by directed aggregation
      select.value = g.model;
      blurb.textContent = models.find((m) => m[0] === g.model)![2];
      for (const k of Object.keys(groups) as GrowthModel[]) groups[k].hidden = k !== g.model;
      // Annealing finds its own centers.
      seeds.hidden = g.model === 'annealing';
      if (SEEDLESS.includes(g.model)) this.stopCenterEditing();
      this.paintSeeds();
    };
    this.paintGrowth();
    const label = el('span', {}, `Run ${g.seed}`);
    const reseed = el('button', { type: 'button', class: 'link' }, 'Grow again');
    reseed.addEventListener('click', () => {
      g.seed += 1;
      label.textContent = `Run ${g.seed}`;
      this.change();
    });
    return lv('growth', tour('growth-model', onlyIn(el('div', { class: 'feature' },
      fieldHead('Growth model', HELP.growthModel, { for: 'growth-model' }), select, blurb, ...Object.values(groups), seeds,
      num('runs', 'Runs to average', 1, 8, 1, (v) => String(v)),
      el('div', { class: 'growth-seed' }, label, el('span', { class: 'label-with-info' }, reseed, infoButton(HELP.growAgain, 'Grow again')))), 'growth')));
  }

  /** Beginner: the three scenarios as cards, each with a picture of the outcome and a one-line description. */
  private scenarioCards(): HTMLElement {
    const group = el('div', { class: 'scenario-cards', role: 'radiogroup', 'aria-label': 'Scenario' });
    this.cards = BEGINNER_SCENARIOS.map((s) => {
      const prof = PROFILES[s.id];
      const b = el('button', { type: 'button', role: 'radio', class: 'scenario-card', 'data-profile': s.id, 'aria-checked': 'false' },
        el('span', { class: 'card-art', 'aria-hidden': 'true', html: s.art }),
        el('span', { class: 'card-text' }, el('span', { class: 'card-title' }, prof.label), el('span', { class: 'card-desc' }, s.text)));
      b.addEventListener('click', () => {
        // The cards are repair scenarios: picking one returns to the sprawl repair plan (a Clean slate or
        // Growth plan chosen at Advanced would otherwise keep running behind cards that don't describe it).
        if (this.params.plan !== 'repair') {
          this.params.plan = 'repair';
          this.stopCenterEditing();
          this.paintPlan();
        }
        this.profileSelect.value = s.id;
        this.profileSelect.dispatchEvent(new Event('change'));
      });
      group.append(b);
      return { b, id: s.id };
    });
    const root = el('div', { class: 'lvg beginner-only' },
      fieldHead('Pick a scenario', HELP.scenarios),
      el('p', { class: 'intro' }, 'Each one repairs today\u2019s city in a different way. Pick one, then choose how many new neighbors to welcome.'),
      group);
    return tour('scenarios', lv('scenarios', root));
  }

  /**
   * Intermediate: all ten profiles as compact cards under their group headings (issue #111). The list stays in
   * the panel, hidden at this level, as the one place the profile is held and applied: a card sets it and fires
   * the same change event, so a card does exactly what choosing from the list did. Advanced keeps the list
   * because its panel is already the tallest and a ten-card grid would push the plan settings off screen.
   */
  private profileCardGrid(): HTMLElement {
    const root = el('div', { class: 'profile-cards intermediate-only', role: 'radiogroup', 'aria-label': 'Scenario' });
    this.profileSelect.classList.add('profile-list');
    for (const group of PROFILE_GROUPS) {
      const grid = el('div', { class: 'profile-grid' });
      for (const [key, prof] of Object.entries(PROFILES)) {
        if (prof.group !== group) continue;
        const card = PROFILE_CARDS[key];
        const b = el('button', { type: 'button', role: 'radio', class: 'profile-card', 'data-profile': key, 'aria-checked': 'false', 'aria-label': prof.label, title: card.text },
          el('span', { class: 'card-art', 'aria-hidden': 'true', html: card.art }),
          el('span', { class: 'card-title' }, prof.label));
        b.addEventListener('click', () => {
          this.profileSelect.value = key;
          this.profileSelect.dispatchEvent(new Event('change'));
        });
        grid.append(b);
        this.profileCards.push({ b, id: key });
      }
      root.append(el('p', { class: 'profile-group' }, group), grid);
    }
    return root;
  }

  /** Whether the city has transit lines that run often today; without them the scaffold settings do nothing, so they have no controls. */
  private get hasFrequent(): boolean {
    return (this.manifest.transit?.routes ?? 0) > 0;
  }

  /** The note under the switch that keeps today's frequent lines (issue #160). */
  private paintKeep(): void {
    const on = this.params.scaffold.keep;
    const s = this.lastNet?.scaffold;
    this.keepNote.hidden = !on;
    // A network from before the switch was turned on says nothing of kept lines.
    if (!on || !s || !this.lastNet!.settings.endsWith('k')) { this.keepNote.textContent = on ? 'Designing the network\u2026' : ''; return; }
    const parts = [`${fmt.dist(s.reusedKm)} of the network follows today\u2019s frequent lines; ${fmt.dist(s.newKm)} is new.`];
    if (s.looseKm >= 0.05) parts.push(`${fmt.dist(s.looseKm)} of today\u2019s lines does not meet the new ones: riders there cannot transfer to the rest.`);
    this.keepNote.textContent = parts.join(' ');
  }

  /** Step 4's network designer: the generator, and its two settings. */
  private buildNetwork(body: HTMLElement): void {
    const n = this.params.network;
    const netChange = () => this.onNetworkChange();
    const blurbs: Record<Generator, string> = {
      fourstep: 'The conventional travel-demand model. Trips between zones follow a gravity model (more between big, close places), are assigned to shortest paths, and lines go on the busiest links until the budget is spent.',
      slime: 'Kay et al. (2022), after the slime mold Physarum: each attractor is joined to its nearest neighbors along the street mesh (today\u2019s streets, or a clean slate\u2019s grid). Links many pairs share carry the most.',
      ot: 'Leite & De Bacco (2024): optimal transport dynamics on a terrain-aware grid. Trips flow to the main center; links that carry flow grow, the rest wither. Economy of scale consolidates traffic into fewer, busier trunks.',
    };
    const segmented = <T extends string>(label: string, help: Help, options: [T, string][], get: () => T, set: (v: T) => void) => {
      const seg = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': label });
      const buttons = options.map(([value, text]) => {
        const b = el('button', { type: 'button', role: 'radio' }, text);
        b.addEventListener('click', () => { set(value); paint(); netChange(); });
        return { b, value };
      });
      const paint = () => {
        for (const x of buttons) {
          const on = x.value === get();
          x.b.classList.toggle('on', on);
          x.b.setAttribute('aria-checked', String(on));
        }
      };
      paint();
      seg.append(...buttons.map((x) => x.b));
      return { root: el('div', {}, fieldHead(label, help), seg), paint };
    };
    const num = (key: keyof NetworkParams & ('decay' | 'budgetKm' | 'beta' | 'topology'), label: string, min: number, max: number, step: number,
      format: (v: number) => string) => {
      const s = slider({ label, min, max, step, value: n[key], format, kind: format === fmt.dist ? 'distance' : 'none', help: HELP[key], onInput: (v) => { n[key] = v; netChange(); } });
      this.sliders[`network.${key}`] = s;
      return s.root;
    };
    const blurb = el('p', { class: 'hint' });
    const groups: Record<Generator, HTMLElement> = {
      fourstep: el('div', { class: 'gen-settings' },
        num('decay', 'Distance decay (\u03b3)', 0.5, 3, 0.1, (v) => v.toFixed(1)),
        num('budgetKm', 'Line budget', 10, 300, 5, fmt.dist)),
      slime: el('div', { class: 'gen-settings' },
        segmented('Attractors', HELP.attractors, [['centers', 'Centers'], ['density', 'Population peaks']], () => n.attractors,
          (v) => { n.attractors = v; }).root),
      ot: el('div', { class: 'gen-settings' },
        num('beta', 'Economy of scale (\u03b2)', 1, 1.95, 0.05, (v) => v.toFixed(2)),
        segmented('Trips from', HELP.od, [['centers', 'Centers'], ['distributed', 'Every home']], () => n.od,
          (v) => { n.od = v; }).root),
    };
    const gen = segmented<Generator>('Network design', HELP.network,
      (['fourstep', 'slime', 'ot'] as Generator[]).map((g) => [g, GENERATOR_LABELS[g].replace(' model', '')]),
      () => n.generator, (v) => { n.generator = v; this.paintNetwork(); });
    this.paintNetwork = () => {
      gen.paint();
      blurb.textContent = blurbs[n.generator];
      for (const g of Object.keys(groups) as Generator[]) groups[g].hidden = g !== n.generator;
    };
    this.paintNetwork();
    this.summaries.network = el('div', { class: 'step-summary' });
    this.networkNote.hidden = true;
    // Shared by all three generators (issue #29).
    const topology = num('topology', 'Topology', 0, 1, 0.05,
      (v) => (v < 0.025 ? 'Via the core' : v > 0.975 ? 'Hub to hub' : `Blend, ${Math.round(v * 100)}% hub to hub`));
    body.append(lv('network', tour('transit-network', el('div', { class: 'feature' }, gen.root, blurb, ...Object.values(groups), topology, this.summaries.network, this.networkNote))));
  }

  /** The active network's headline numbers, under the generator. */
  showNetwork(net: TransitNetwork | undefined): void {
    this.lastNet = net;
    const m = net?.metrics;
    this.summaries.network.textContent = m
      ? `${fmt.dist(m.km)} of line \u00b7 ${fmt.int(m.stops)} stops \u00b7 ${fmt.pct(m.coverage)} of residents within ${fmt.len(400)} of a stop on this network`
      : 'Designing the network\u2026';
    this.paintNetworkNote();
    this.paintKeep();
  }

  /** A new city has two sets of stops: say which one the plan itself reads. */
  private paintNetworkNote(): void {
    const r = this.lastResult;
    this.networkNote.hidden = !r || r.plan === 'repair';
    if (!this.networkNote.hidden) this.networkNote.textContent = `The plan\u2019s density follows its own simpler corridors between centers, not this network. \u201cNear a bus stop\u201d counts those corridors\u2019 stops: ${fmt.pct(r!.proposed.transitShare)} of residents.`;
  }

  /** Push params into widgets (after a profile switch). */
  sync(): void {
    const p = this.params;
    clampParams(p);
    this.paintCenterList();
    const set = (k: string, v: number) => this.sliders[k]?.set(v);
    set('target', this.toU(p.targetResidents));
    this.paintMoves();
    for (const k of ['flood', 'stream', 'lake', 'slope', 'hilltop', 'views', 'quasi', 'school', 'fire', 'nuisance'] as const) {
      set(`${k}.w`, p.penalties[k].weight);
      const pen = p.penalties[k];
      if ('buffer' in pen) set(`${k}.b`, pen.buffer);
    }
    // A profile brings its own mix; keep the chosen one while the counts still follow from it.
    if (!spread(totalOf(tiersOf(p)), this.mixRatio).every((v, k) => v === tiersOf(p)[k])) this.mixRatio = totalOf(tiersOf(p)) > 0 ? tiersOf(p) : MIXES[1].ratio;
    this.paintMix();
    set('transit', p.profile.transit);
    set('intensity', p.profile.intensity);
    set('maxStories', p.maxStories);
    set('concentration', p.concentration);
    set('parkingReform', p.parkingReform);
    this.toggles.water?.set(p.water.on);
    set('water.corridorWidth', p.water.corridorWidth);
    set('water.capture', p.water.capture);
    set('water.depave', p.water.depave);
    this.paintOverlays();
    set('green', p.profile.green);
    set('streets', p.profile.streetConversion);
    set('terrain', p.profile.terrainSensitivity);
    this.paintRetreat();
    this.paintRightsize?.();
    this.paintStreet();
    this.cluster?.paint();
    this.paintStreetPattern();
    this.paintAccess();
    set('cleanJobs', p.clean.jobsPerHome ?? 0.7);
    this.toggles.keepInfrastructure?.set(p.clean.keepInfrastructure);
    for (const k of RELOCATABLE) this.toggles[`relocate.${k}`]?.set(p.relocate[k]);
    this.toggles.localBus?.set(p.clean.localBus);
    this.toggles.keepFrequent?.set(p.scaffold.keep);
    this.paintKeep();
    set('sitingFrequent', p.scaffold.siting);
    this.toggles.blue?.set(p.blueLine.enabled);
    this.toggles.natFloodway?.set(p.natural.floodway);
    this.toggles.natProminence?.set(p.natural.prominence);
    for (const k of ['decay', 'budgetKm', 'beta', 'topology'] as const) set(`network.${k}`, p.network[k]);
    for (const [name, sl] of Object.entries(this.sliders)) {
      if (!name.startsWith('growth.')) continue;
      const key = name.slice(7).split('@')[0] as keyof Params['growth'];
      if (typeof p.growth[key] === 'number') sl.set(p.growth[key] as number);
    }
    this.paintGrowth();
    this.paintSiting?.();
    this.paintPlan();
    this.paintNetwork();
  }

  /** Reflect the latest model result in step summaries and the center list. */
  showResult(r: SimResult): void {
    this.lastResult = r;
    this.paintNetworkNote();
    this.paintOverlays();
    this.shownShares = {
      consolidation: this.params.consolidation, target: this.params.targetResidents,
      hazard: this.params.hazardInto > 0 ? -this.params.hazardInto : hazardMove(this.params.retreat).value,
    };
    this.paintMoves();
    const pr = r.plan === 'repair' && this.params.parkingReform > 0 ? r : null;
    this.parkingNote.textContent = pr && (pr.parkingRecoveredHa ?? 0) >= 0.05
      ? `${fmt.area(pr.parkingRecoveredHa!)} of surface parking redeveloped: ${fmt.area(pr.parkingToBuildHa ?? 0)} built on, ${fmt.area(pr.parkingToGreenHa ?? 0)} green and stormwater land.`
      : '';
    const counts = new Map<number, number>();
    for (let i = 0; i < r.domain.length; i++) if (r.domain[i]) counts.set(r.domain[i], (counts.get(r.domain[i]) ?? 0) + 1);
    const ha = (d: number) => fmt.area(counts.get(d) ?? 0);
    this.summaries['1'].textContent = `Sprawl residential ${ha(3)} \u00b7 commercial & parking ${ha(4)} \u00b7 connected fabric ${ha(2)}`;
    let protectedHa = 0, reserved = 0;
    for (let i = 0; i < r.zone.length; i++) {
      if (r.zone[i] === 1) protectedHa++;
      if (r.zone[i] === 2) reserved++;
    }
    const parks = r.flags.reduce((a, v) => a + (v & FLAG_VIEW_PARK ? 1 : 0), 0);
    this.summaries['2'].textContent = `${fmt.area(protectedHa)} preserved \u00b7 ${fmt.area(reserved)} reserved${parks ? ` \u00b7 ${parks} public view park${parks === 1 ? '' : 's'}` : ''}`;
    const placed = r.placedResidents;
    this.summaries['5'].textContent = [planFitNote(r)
      ?? (placed > 0 ? `All ${fmt.int(placed)} new residents placed.` : (r.declinedResidents ?? 0) >= 0.5 ? null : 'No new residents: today\u2019s city, repaired.'),
    movesNote(r), provocationNote(r)].filter(Boolean).join(' ');
    this.summaries['5'].classList.toggle('warn', r.shortfall > 1);
    if (this.baselinePop !== r.baseline.population) {
      this.baselinePop = r.baseline.population;
      this.paintPlan();
      this.sliders.target?.set(this.toU(this.params.targetResidents));
    }
    this.paintAccessNote(r);
    this.cluster?.note(r.cluster);
    if (r.plan === 'growth') {
      this.summaries['3'].textContent = `Grown from a core seed and ${r.centers.length - 1} town seed${r.centers.length === 2 ? '' : 's'}`;
    } else if (r.plan === 'clean') {
      const t = { core: 0, town: 0, neighborhood: 0 };
      for (const c of r.centers) t[c.tier]++;
      this.summaries['3'].textContent = `Civic core, ${t.town} town centers, ${t.neighborhood} neighborhoods built`;
    } else if (this.summaries['3'].textContent) this.summaries['3'].textContent = '';
    this.summaries['6'].textContent = retreatSummary(r);
    this.rightsizeNoteEl.textContent = rightsizeNote(r) ?? '';
    this.relocateNoteEl.textContent = relocationNote(r) ?? '';
    this.relocateNoteEl.hidden = !this.relocateNoteEl.textContent;
    const sectorHa = new Map<number, number>();
    for (let i = 0; i < r.sector.length; i++) if (r.sector[i]) sectorHa.set(r.sector[i], (sectorHa.get(r.sector[i]) ?? 0) + 1);
    this.summaries['7'].textContent = `G-4 centers ${fmt.area(sectorHa.get(6) ?? 0)} \u00b7 G-5 repair ${fmt.area(sectorHa.get(7) ?? 0)}`;

    for (const c of r.centers) this.seen.set(c.id, { name: c.name, tier: c.tier });
    this.paintCenterList();
  }

  /** The name of a center that is no longer in the result (dropped), from when it was last seen, else from the city's candidates. */
  private nameOf(id: string): { name: string; tier: string } {
    const seen = this.seen.get(id);
    if (seen) return seen;
    const k = /^a(\d+)$/.exec(id);
    const cand = k ? this.manifest.centers?.[Number(k[1])] : undefined;
    return { name: cand?.name ?? 'Dropped center', tier: '' };
  }

  /** The Step 3 list (issue #162): each row selects its center and flies to it; the \u2715 removes it (after asking, unless
   *  hand-placed); dropped centers wait in their own group and come back one at a time or all at once. */
  private paintCenterList(): void {
    const r = this.lastResult;
    if (!r) return;
    const plan = r.plan;
    const locked = (c: ChosenCenter) => plan === 'clean' && c.index === 0 && c.tier === 'core' && !c.added;
    const ask = (c: ChosenCenter) => {
      if (this.editor && !this.editor.needsConfirm(c)) this.editor.remove(c.id);
      else { this.asking = c.id; this.paintCenterList(); }
    };
    this.centerList.replaceChildren(...r.centers.map((c) => {
      const tierText = c.tier === 'core' ? 'core' : c.tier === 'town' ? 'town' : 'nbhd';
      const li = el('li', { class: `tier-${c.tier}${this.asking === c.id ? ' asking' : ''}` });
      if (this.asking === c.id) {
        const yes = el('button', { type: 'button', class: 'link danger', 'aria-label': `Remove ${c.name}` }, 'Remove');
        const no = el('button', { type: 'button', class: 'link', 'aria-label': `Keep ${c.name}` }, 'Keep');
        yes.addEventListener('click', () => { this.asking = null; this.editor?.remove(c.id); });
        no.addEventListener('click', () => { this.asking = null; this.paintCenterList(); });
        li.append(el('span', { class: 'ask-text' }, plan === 'growth' ? `Remove ${c.name}? Growth starts from the remaining seeds.` : `Remove ${c.name}? The other centers stay as they are and take in its growth.`), yes, no);
        return li;
      }
      const pick = el('button', { type: 'button', class: 'crow', 'aria-label': `Select ${c.name}` },
        el('span', { class: 'dot' }),
        el('span', { class: 'cname' }, c.name),
        el('span', { class: 'ctier' }, tierText),
        el('span', { class: 'cdens' }, plan === 'repair' ? `${c.duPerAcreBefore.toFixed(0)}\u2192${c.duPerAcre.toFixed(0)} du/ac` : `${c.duPerAcre.toFixed(0)} du/ac`));
      pick.addEventListener('click', () => this.editor?.select(c.id));
      pick.addEventListener('keydown', (e) => {
        // Delete or Backspace asks before it removes: nothing goes with one key press.
        if ((e.key === 'Delete' || e.key === 'Backspace') && !locked(c)) { e.preventDefault(); ask(c); }
      });
      li.append(pick);
      if (!locked(c)) {
        const x = el('button', { type: 'button', class: 'cx', 'aria-label': `Remove ${c.name}`, title: `Remove ${c.name}` }, '\u2715');
        x.addEventListener('click', () => ask(c));
        li.append(x);
      }
      return li;
    }));
    // Dropped centers: sprawl repair and the clean slate (the growth plan deletes seeds; Undo and "Reset to automatic seeds" bring them back).
    const gone = plan === 'growth' ? [] : this.params.excludedCenters;
    this.droppedBox.hidden = gone.length === 0;
    if (!gone.length) return;
    const list = el('ul', { class: 'dropped' }, ...gone.map((id) => {
      const n = this.nameOf(id);
      const b = el('button', { type: 'button', class: 'link', 'aria-label': `Restore ${n.name}` }, 'Restore');
      b.addEventListener('click', () => this.editor ? this.editor.restore(id) : this.restoreFallback(id));
      return el('li', {}, el('span', { class: 'cname' }, n.name), b);
    }));
    const all = el('button', { type: 'button', class: 'link' }, 'Restore all');
    all.addEventListener('click', () => this.editor ? this.editor.restore(null) : this.restoreFallback(null));
    const det = this.droppedBox as HTMLDetailsElement;
    det.replaceChildren(el('summary', {}, `Dropped (${gone.length})`), list, all);
    det.open = this.droppedOpen;
  }

  private restoreFallback(id: string | null): void {
    this.params.excludedCenters = id === null ? [] : this.params.excludedCenters.filter((x) => x !== id);
    this.change();
  }
}
