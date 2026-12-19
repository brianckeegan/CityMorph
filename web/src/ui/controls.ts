import { GENERATOR_LABELS } from '../scene/palette';
import { PROFILES, applyProfile } from '../sim/presets';
import type { Generator, TransitNetwork } from '../sim/transport';
import type { CenterSiting, GrowthModel, Manifest, NetworkParams, Params, PlanMode, SimResult } from '../types';
import { type Slider, el, fmt, slider, toggle } from './dom';
import { planFitNote, retreatSummary } from './fit';

type Section = { body: HTMLElement; summary: HTMLElement };

/**
 * Left-hand panel: the manual's seven regional steps, each with its controls.
 * Every change mutates `params` and calls `onChange`; the worker coalesces runs.
 */
export class ControlPanel {
  readonly root: HTMLElement;
  private sliders: Record<string, Slider> = {};
  private toggles: Record<string, { set: (v: boolean) => void }> = {};
  private centerList!: HTMLElement;
  private summaries: Record<string, HTMLElement> = {};
  private profileSelect!: HTMLSelectElement;
  private profileBlurb!: HTMLElement;
  private paintSiting?: () => void;
  private paintPlan: () => void = () => {};
  private targetHint: Element | null = null;
  private baselinePop: number | null = null;
  private paintNetwork: () => void = () => {};
  private paintGrowth: () => void = () => {};
  /** Called when only the transit network settings change (no model rerun needed). */
  onNetworkChange: () => void = () => {};

  constructor(
    private params: Params, private manifest: Manifest, private onChange: () => void,
    private onFocusMode: (mode: 'domains' | 'penalty' | 'zones' | 'sectors' | 'suitability' | 'siting') => void,
  ) {
    this.root = el('aside', { class: 'panel controls' });
    this.build();
  }

  private change() {
    this.onChange();
  }

  private section(step: string, title: string, intro: string, mode?: Parameters<ControlPanel['onFocusMode']>[0], cleanNote?: string): Section {
    const summary = el('div', { class: 'step-summary' });
    const show = mode ? el('button', { class: 'link', type: 'button' }, 'Show on map') : null;
    show?.addEventListener('click', () => this.onFocusMode(mode!));
    const body = el('div', { class: 'step-body' });
    const det = el('details', { class: 'step', ...(step === '2' || step === '3' ? { open: '' } : {}) },
      el('summary', {}, el('span', { class: 'step-num' }, step), el('span', { class: 'step-title' }, title)),
      el('p', { class: 'intro' }, intro),
      cleanNote ? el('p', { class: 'intro clean-only clean-note' }, cleanNote) : null,
      summary,
      show,
      body,
    );
    this.root.append(det);
    this.summaries[step] = summary;
    return { body, summary };
  }

  private build(): void {
    const p = this.params;
    // --- scenario --------------------------------------------------------------------------
    this.profileSelect = el('select', { id: 'profile' });
    for (const [key, prof] of Object.entries(PROFILES)) this.profileSelect.append(el('option', { value: key }, prof.label));
    this.profileBlurb = el('p', { class: 'intro' }, PROFILES.optimistic_courtyard_city.blurb);
    this.profileSelect.addEventListener('change', () => {
      Object.assign(this.params, applyProfile(this.params, this.profileSelect.value));
      this.profileBlurb.textContent = PROFILES[this.profileSelect.value].blurb;
      this.sync();
      this.change();
    });
    const target = slider({
      label: 'New residents to welcome', min: 0, max: Math.max(80000, Math.ceil((0.7 * this.manifest.baseline.population) / 10000) * 10000), step: 1000, value: p.targetResidents,
      format: (v) => `+${fmt.int(v)}`,
      hint: 'Target-driven growth: the model places this many people on the most suitable land first.',
      onInput: (v) => { p.targetResidents = v; this.change(); },
    });
    this.sliders.target = target;
    this.targetHint = target.root.querySelector('.hint');
    const planSeg = el('div', { class: 'segmented wide plan-switch', role: 'radiogroup', 'aria-label': 'Plan' });
    const planHint = el('p', { class: 'intro' });
    const plans: [PlanMode, string, string][] = [
      ['repair', 'Sprawl repair', 'Retrofit today\u2019s city as mapped in OpenStreetMap: keep what works, intensify centers, protect the landscape.'],
      ['clean', 'Clean slate', 'Ignore every building, street, and land use. Lay out a new city for the same people on the same land, following the manual\u2019s principles.'],
      ['growth', 'Growth', 'Ignore every building, street, and land use, and let a city for the same people grow on the same land with no plan, by a simple growth model from physics.'],
    ];
    const planButtons = plans.map(([value, label, text]) => {
      const b = el('button', { type: 'button', role: 'radio' }, label);
      b.addEventListener('click', () => {
        this.params.plan = value;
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
      this.root.classList.toggle('plan-clean', plan !== 'repair');
      this.root.classList.toggle('plan-growth', plan === 'growth');
      if (this.targetHint) {
        const today = fmt.int(this.baselinePop ?? this.manifest.baseline.population);
        this.targetHint.textContent = plan === 'clean'
          ? `A clean slate houses today\u2019s ${today} residents and makes room for today\u2019s jobs, plus this many new residents.`
          : plan === 'growth'
            ? `The city grows until it houses today\u2019s ${today} residents and today\u2019s jobs, plus this many new residents.`
            : 'Target-driven growth: the model places this many people on the most suitable land first.';
      }
    };
    planSeg.append(...planButtons.map((x) => x.b));
    this.root.append(
      el('div', { class: 'scenario' },
        el('div', { class: 'field-label' }, 'Plan'), planSeg, planHint, this.growthControls(),
        el('label', { class: 'field-label', for: 'profile' }, 'Profile'),
        this.profileSelect, this.profileBlurb, target.root),
    );
    this.paintPlan();

    // --- 1 domains ---------------------------------------------------------------------------
    this.section('1', 'Repair domains',
      'Classifies every hectare by its street network and land use: connected fabric, cul-de-sac residential, commercial strips and parking, campus, open space.',
      'domains', 'Clean slate: none of this is kept. Today\u2019s domains are shown only for comparison.');

    // --- 2 preservation ----------------------------------------------------------------------
    const s2 = this.section('2', 'Preservation & reservation',
      'Each landscape feature gets a weight (how strongly it repels development) and an offset or threshold.', 'penalty');
    const pen = p.penalties;
    const pair = (key: keyof Params['penalties'], name: string, bufLabel: string, min: number, max: number, step: number,
      f: (v: number) => string, hint: string) => {
      const box = el('div', { class: 'feature' }, el('div', { class: 'feature-name' }, name));
      const w = slider({ label: 'Weight', min: 0, max: 1, step: 0.05, value: pen[key].weight, format: fmt.weight,
        onInput: (v) => { pen[key].weight = v; this.change(); } });
      box.append(w.root);
      this.sliders[`${key}.w`] = w;
      if (bufLabel) {
        const b = slider({ label: bufLabel, min, max, step, value: pen[key].buffer, format: f, hint,
          onInput: (v) => { pen[key].buffer = v; this.change(); } });
        box.append(b.root);
        this.sliders[`${key}.b`] = b;
      } else box.append(el('div', { class: 'hint' }, hint));
      s2.body.append(box);
    };
    pair('flood', 'Floodplains (FEMA)', 'Offset from 100-yr floodplain', 0, 200, 10, fmt.m,
      'Floodway and 100-year zones count fully; 500-year zones count about half.');
    pair('stream', 'Creeks & rivers', 'Riparian setback', 0, 200, 5, fmt.m, 'Mapped rivers and streams and their tributaries.');
    pair('lake', 'Lakes, reservoirs & wetlands', 'Shoreline setback', 0, 250, 5, fmt.m, '');
    pair('slope', 'Steep slopes', 'Slope threshold', 5, 30, 1, fmt.deg, 'Land steeper than this is protected.');
    pair('hilltop', 'Hilltops & prominences', 'Prominence threshold', 3, 40, 1, fmt.m,
      'Height above the surrounding 800 m. Lower values protect more knolls and bluffs.');
    // Cities without a mountain backdrop (no view targets) have no corridors to protect.
    if ((this.manifest.viewTargets ?? 1) > 0)
      pair('views', `${this.manifest.backdropName ?? 'Mountain'} view corridors`, '', 0, 0, 0, fmt.m,
        'Caps building height under sightlines from public parks to the mountain backdrop.');
    const blue = toggle(`Blue Line (${Math.round((this.manifest.blueLine ?? 0) * 3.28084).toLocaleString('en-US')} ft): no development above`,
      p.blueLine.enabled, (v) => { p.blueLine.enabled = v; this.change(); });
    this.toggles.blue = blue;
    const vparks = slider({ label: 'Public view parks', min: 0, max: 20, step: 1, value: p.viewParks, format: (v) => String(v),
      hint: 'Turns the best hilltop vantage points into public parks.',
      onInput: (v) => { p.viewParks = v; this.change(); } });
    this.sliders.viewParks = vparks;
    if (this.manifest.blueLine) s2.body.append(el('div', { class: 'feature' }, blue.root));
    const natFloodway = toggle('Regulatory floodways', p.natural.floodway,
      (v) => { p.natural.floodway = v; this.change(); });
    const natProminence = toggle('Prominences above the threshold', p.natural.prominence,
      (v) => { p.natural.prominence = v; this.change(); });
    this.toggles.natFloodway = natFloodway;
    this.toggles.natProminence = natProminence;
    s2.body.append(el('div', { class: 'feature' },
      el('div', { class: 'feature-name' }, 'Natural by default (T1)'),
      natFloodway.root, natProminence.root,
      el('div', { class: 'hint' },
        'Zoned T1 natural with no new growth. Existing homes stay; Step 6 can move floodway residents.')));
    s2.body.append(el('div', { class: 'feature' }, el('div', { class: 'feature-name' }, 'Public access to views'), vparks.root));

    // --- 3 centers ---------------------------------------------------------------------------
    const s3 = this.section('3', 'Commercial & employment nodes',
      'Centers become regional urban cores, town centers, and neighborhood centers, each with a walk shed measured on the street network.', 'zones',
      'Clean slate: a civic core on the best central ground, then neighborhoods on a half-mile lattice so 5-minute walk sheds just touch. Every third lattice point in each direction is a town center. Each neighborhood gets a civic green, and neighborhoods are built whole, outward from the core, until everyone is housed.');
    s3.body.classList.add('repair-only');
    if (this.manifest.walkGraph) {
      const modes: [CenterSiting, string, string][] = [
        ['activity', 'Existing activity', 'Rank today\u2019s clusters of shops, offices, and services (OpenStreetMap).'],
        ['terrain', 'Terrain only', 'Ignore today\u2019s land use. Site centers on flat, even ground clear of creeks, lakes, floodplains, and knolls, using the Step 2 setbacks and thresholds. Cores stay 2.4 km apart, town centers 1.6 km, neighborhood centers 800 m.'],
        ['blend', 'Blend', 'Terrain score, weighted toward places that already have some shops and services.'],
      ];
      const hint = el('div', { class: 'hint' });
      const seg = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': 'Site centers by' });
      const buttons = modes.map(([value, label, text]) => {
        const b = el('button', { type: 'button', role: 'radio' }, label);
        b.addEventListener('click', () => {
          this.params.centerSiting = value;
          this.params.excludedCenters = [];
          paint();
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
          if (on) hint.textContent = x.text;
        }
      };
      this.paintSiting = paint;
      paint();
      seg.append(...buttons.map((x) => x.b));
      s3.body.append(el('div', { class: 'field-label' }, 'Site centers by'), seg, hint);
    }
    const count = (key: 'regionalCores' | 'townCenters' | 'neighborhoodCenters', label: string, max: number, hint: string) => {
      const s = slider({ label, min: 0, max, step: 1, value: p[key], format: (v) => String(v), hint,
        onInput: (v) => { p[key] = v; this.change(); } });
      this.sliders[key] = s;
      s3.body.append(s.root);
    };
    count('regionalCores', 'Regional urban cores', 2, 'Up to 10 stories at the core, a half-mile of mid-rise around it.');
    count('townCenters', 'Town centers', 6, 'Main-street intensity within a 5-minute walk.');
    count('neighborhoodCenters', 'Neighborhood centers', 16, 'Corner-store scale; townhouses within a quarter mile.');
    this.centerList = el('ol', { class: 'center-list' });
    s3.body.append(el('div', { class: 'field-label' }, 'Chosen centers (click to drop)'), this.centerList);

    // --- 4 transit ---------------------------------------------------------------------------
    const s4 = this.section('4', 'Transit & infrastructure',
      'Frequent bus stops lift nearby land to general-urban intensity; the manual asks for 15 homes per acre to support frequent bus. A transit network is then designed for the plan, by one of three methods.',
      undefined, 'Clean slate: transit corridors link the core and town centers, with stops about every 600 m, on a connected street grid (100 m blocks in T4\u2013T6, 200 \u00d7 100 m in T3). The designed network below replaces them on the map.');
    const tr = slider({ label: 'Transit emphasis', min: 0.6, max: 1.6, step: 0.05, value: p.profile.transit, format: fmt.x,
      onInput: (v) => { p.profile.transit = v; this.change(); } });
    this.sliders.transit = tr;
    s4.body.append(tr.root);
    this.buildNetwork(s4.body);
    // --- 5 targets ---------------------------------------------------------------------------
    const s5 = this.section('5', 'Repair targets & form',
      'Capacity comes from transect zone standards, limited by penalties, view caps, and your height limit.', 'suitability');
    const add = (key: string, s: Slider) => { this.sliders[key] = s; s5.body.append(s.root); };
    add('intensity', slider({ label: 'Intensity', min: 0.6, max: 1.6, step: 0.05, value: p.profile.intensity, format: fmt.x,
      onInput: (v) => { p.profile.intensity = v; this.change(); } }));
    add('maxStories', slider({ label: 'Height limit', min: 2, max: 12, step: 1, value: p.maxStories,
      format: (v) => `${v} stories`,
      hint: this.manifest.slug === 'boulder'
        ? 'Human scale: Boulder caps most buildings at 55 ft (about 5 stories).'
        : 'Human scale: the manual\u2019s town fabric is mostly 2\u20135 stories, more only at urban cores.',
      onInput: (v) => { p.maxStories = v; this.change(); } }));
    add('green', slider({ label: 'Green budget', min: 0.5, max: 2, step: 0.05, value: p.profile.green, format: fmt.x,
      hint: 'Share of each repaired hectare set aside for plazas, courtyards, pocket parks.',
      onInput: (v) => { p.profile.green = v; this.change(); } }));
    const streets = slider({ label: 'Street conversion', min: 0.6, max: 1.6, step: 0.05, value: p.profile.streetConversion, format: fmt.x,
      hint: 'Willingness to cut new streets through superblocks; favors disconnected sites.',
      onInput: (v) => { p.profile.streetConversion = v; this.change(); } });
    streets.root.classList.add('repair-only');
    add('streets', streets);

    add('terrain', slider({ label: 'Terrain sensitivity', min: 0.5, max: 1.5, step: 0.05, value: p.profile.terrainSensitivity, format: fmt.x,
      hint: 'Scales every preservation weight at once.',
      onInput: (v) => { p.profile.terrainSensitivity = v; this.change(); } }));

    // --- 6 TDR --------------------------------------------------------------------------------
    const s6 = this.section('6', 'Managed retreat & transfer of development rights',
      'A share of the homes on hazard land moves to the core and town centers. Floodway and wildland become open space; land near airports, landfills and similar nuisances keeps its jobs but takes no new homes.',
      undefined, 'Clean slate: nothing to transfer. The floodway and any land more than 60% penalized are never built; they become greenways and natural land.');
    s6.body.classList.add('repair-only');
    const retreatSlider = (key: keyof Params['retreat'], label: string, hint: string) => {
      const s = slider({ label, min: 0, max: 1, step: 0.05, value: p.retreat[key], format: fmt.pct, hint,
        onInput: (v) => { p.retreat[key] = v; this.change(); } });
      this.sliders[`retreat.${key}`] = s;
      s6.body.append(s.root);
    };
    retreatSlider('flood', 'Floodway retreat', 'Share of residents in the regulatory floodway who relocate.');
    retreatSlider('fire', 'Wildfire retreat', 'Share of residents in the wildfire transmission zone (wildland vegetation near homes) who relocate.');
    retreatSlider('nuisance', 'Nuisance retreat',
      'Share of residents near airports, ports, landfills, wastewater and power plants who relocate.');

    // --- 7 sector map --------------------------------------------------------------------------
    this.section('7', 'Sector map',
      'Combines everything into SmartCode sectors: preserved and reserved open space, restricted to infill growth, and the G-5 sprawl repair sector.',
      'sectors');
  }

  /** Growth plan settings: how readily newcomers settle, how many seeds, and the random seed. */
  private growthControls(): HTMLElement {
    const g = this.params.growth;
    const num = (key: 'stick' | 'eta' | 'alpha' | 'lambda' | 'seeds', label: string, min: number, max: number, step: number,
      format: (v: number) => string, hint: string) => {
      const s = slider({ label, min, max, step, value: g[key], format, hint, onInput: (v) => { g[key] = v; this.change(); } });
      this.sliders[`growth.${key}`] = s;
      return s.root;
    };
    const models: [GrowthModel, string, string][] = [
      ['dla', 'Aggregation', 'Diffusion-limited aggregation (Witten & Sander): newcomers wander in from beyond the city and settle where they first touch it.'],
      ['dbm', 'Breakdown', 'Dielectric breakdown (Niemeyer, Pietronero & Wiesmann; Batty): the city grows like a spark, fastest where it reaches farthest out. One exponent spans compact to branching growth.'],
      ['percolation', 'Percolation', 'Correlated percolation (Makse, Havlin & Stanley): random, patchy suitability over a density that falls off from the seeds. Builds a dense core, satellite towns and a ragged edge; its pieces need not touch.'],
    ];
    const groups: Record<GrowthModel, HTMLElement> = {
      dla: el('div', { class: 'gen-settings' },
        num('stick', 'Sticking probability', 0.05, 1, 0.05, (v) => v.toFixed(2),
          'Low: newcomers wander into the gaps between branches before settling, and the city fills in compactly. High: they settle on first contact, and it grows thin, branching fingers.')),
      dbm: el('div', { class: 'gen-settings' },
        num('eta', 'Exponent (\u03b7)', 0, 4, 0.25, (v) => v.toFixed(2),
          '0: every edge site is equally likely to grow, and the city grows as a compact blob (Eden growth). 1: like aggregation. Higher: growth races ahead at the tips, in long straight fingers.')),
      percolation: el('div', { class: 'gen-settings' },
        num('alpha', 'Correlation (\u03b1)', 0.1, 1.9, 0.1, (v) => v.toFixed(1),
          'How patchy the land\u2019s appeal is. Low: large, smooth patches, so the city comes in big pieces and satellite towns. Toward 2: fine-grained noise, a speckled edge.'),
        num('lambda', 'Density gradient (\u03bb)', 0.5, 8, 0.5, (v) => `${v} km`,
          'How fast density falls off from the seeds. Short: a compact, dense city. Long: growth scattered far out.')),
    };
    const blurb = el('p', { class: 'hint' });
    const seg = el('div', { class: 'segmented wide', role: 'radiogroup', 'aria-label': 'Growth model' });
    const buttons = models.map(([value, label]) => {
      const b = el('button', { type: 'button', role: 'radio' }, label);
      b.addEventListener('click', () => { g.model = value; this.paintGrowth(); this.change(); });
      return { b, value };
    });
    seg.append(...buttons.map((x) => x.b));
    this.paintGrowth = () => {
      for (const x of buttons) {
        const on = x.value === g.model;
        x.b.classList.toggle('on', on);
        x.b.setAttribute('aria-checked', String(on));
      }
      blurb.textContent = models.find((m) => m[0] === g.model)![2];
      for (const k of Object.keys(groups) as GrowthModel[]) groups[k].hidden = k !== g.model;
    };
    this.paintGrowth();
    const label = el('span', {}, `Run ${g.seed}`);
    const reseed = el('button', { type: 'button', class: 'link' }, 'Grow again');
    reseed.title = 'A different random run with the same settings. Each run is repeatable.';
    reseed.addEventListener('click', () => {
      g.seed += 1;
      label.textContent = `Run ${g.seed}`;
      this.change();
    });
    return el('div', { class: 'growth-only feature' },
      el('div', { class: 'field-label' }, 'Growth model'), seg, blurb, ...Object.values(groups),
      num('seeds', 'Seeds', 1, 8, 1, (v) => String(v),
        'Places growth starts from: a core on the best central ground, then town seeds on flat, clear ground at least 2.4 km apart.'),
      el('div', { class: 'growth-seed' }, label, reseed));
  }

  /** Step 4's network designer: the generator, and its two settings. */
  private buildNetwork(body: HTMLElement): void {
    const n = this.params.network;
    const netChange = () => this.onNetworkChange();
    const blurbs: Record<Generator, string> = {
      fourstep: 'The conventional travel-demand model. Trips between zones follow a gravity model (more between big, close places), are assigned to shortest paths, and lines go on the busiest links until the budget is spent.',
      slime: 'Kay et al. (2022), after the slime mould Physarum: each attractor is joined to its nearest neighbors along the street mesh (today\u2019s streets, or a clean slate\u2019s grid). Links many pairs share carry the most.',
      ot: 'Leite & De Bacco (2024): optimal transport dynamics on a terrain-aware grid. Trips flow to the main center; links that carry flow grow, the rest wither. Economy of scale consolidates traffic into fewer, busier trunks.',
    };
    const segmented = <T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void) => {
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
      return { root: el('div', {}, el('div', { class: 'field-label' }, label), seg), paint };
    };
    const num = (key: keyof NetworkParams & ('decay' | 'budgetKm' | 'proximity' | 'beta'), label: string, min: number, max: number, step: number,
      format: (v: number) => string, hint: string) => {
      const s = slider({ label, min, max, step, value: n[key], format, hint, onInput: (v) => { n[key] = v; netChange(); } });
      this.sliders[`network.${key}`] = s;
      return s.root;
    };
    const blurb = el('p', { class: 'hint' });
    const groups: Record<Generator, HTMLElement> = {
      fourstep: el('div', { class: 'gen-settings' },
        num('decay', 'Distance decay (\u03b3)', 0.5, 3, 0.1, (v) => v.toFixed(1),
          'How sharply trips fall off with distance. Higher keeps trips local; lower sends more across the region.'),
        num('budgetKm', 'Line budget', 10, 300, 5, (v) => `${v} km`, 'Total length of line to build.')),
      slime: el('div', { class: 'gen-settings' },
        num('proximity', 'Neighbors joined (p)', 1, 5, 1, (v) => String(v),
          'Each attractor links to this many nearest attractors. 1 gives a lean tree; more adds loops, which cost length but survive a broken link.'),
        segmented('Attractors', [['centers', 'Centers'], ['density', 'Population peaks']], () => n.attractors,
          (v) => { n.attractors = v; }).root),
      ot: el('div', { class: 'gen-settings' },
        num('beta', 'Economy of scale (\u03b2)', 1, 1.95, 0.05, (v) => v.toFixed(2),
          'At 1, each trip takes a direct line. Toward 2, traffic consolidates onto shared, branching trunks: less line, more transfers.'),
        segmented('Trips from', [['centers', 'Centers'], ['distributed', 'Every home']], () => n.od,
          (v) => { n.od = v; }).root),
    };
    const gen = segmented<Generator>('Network design',
      (['fourstep', 'slime', 'ot'] as Generator[]).map((g) => [g, GENERATOR_LABELS[g].replace(' model', '')]),
      () => n.generator, (v) => { n.generator = v; this.paintNetwork(); });
    this.paintNetwork = () => {
      gen.paint();
      blurb.textContent = blurbs[n.generator];
      for (const g of Object.keys(groups) as Generator[]) groups[g].hidden = g !== n.generator;
    };
    this.paintNetwork();
    this.summaries.network = el('div', { class: 'step-summary' });
    body.append(el('div', { class: 'feature' }, gen.root, blurb, ...Object.values(groups), this.summaries.network));
  }

  /** The active network's headline numbers, under the generator. */
  showNetwork(net: TransitNetwork | undefined): void {
    const m = net?.metrics;
    this.summaries.network.textContent = m
      ? `${fmt.int(m.km)} km of line \u00b7 ${fmt.int(m.stops)} stops \u00b7 ${fmt.pct(m.coverage)} of residents within 400 m`
      : 'Designing the network\u2026';
  }

  /** Push params into widgets (after a profile switch). */
  sync(): void {
    const p = this.params;
    const set = (k: string, v: number) => this.sliders[k]?.set(v);
    set('target', p.targetResidents);
    for (const k of ['flood', 'stream', 'lake', 'slope', 'hilltop', 'views'] as const) {
      set(`${k}.w`, p.penalties[k].weight);
      set(`${k}.b`, p.penalties[k].buffer);
    }
    set('viewParks', p.viewParks);
    set('regionalCores', p.regionalCores);
    set('townCenters', p.townCenters);
    set('neighborhoodCenters', p.neighborhoodCenters);
    set('transit', p.profile.transit);
    set('intensity', p.profile.intensity);
    set('maxStories', p.maxStories);
    set('green', p.profile.green);
    set('streets', p.profile.streetConversion);
    set('terrain', p.profile.terrainSensitivity);
    for (const k of ['flood', 'fire', 'nuisance'] as const) set(`retreat.${k}`, p.retreat[k]);
    this.toggles.blue?.set(p.blueLine.enabled);
    this.toggles.natFloodway?.set(p.natural.floodway);
    this.toggles.natProminence?.set(p.natural.prominence);
    for (const k of ['decay', 'budgetKm', 'proximity', 'beta'] as const) set(`network.${k}`, p.network[k]);
    for (const k of ['stick', 'eta', 'alpha', 'lambda', 'seeds'] as const) set(`growth.${k}`, p.growth[k]);
    this.paintGrowth();
    this.paintSiting?.();
    this.paintPlan();
    this.paintNetwork();
  }

  /** Reflect the latest model result in step summaries and the center list. */
  showResult(r: SimResult): void {
    const counts = new Map<number, number>();
    for (let i = 0; i < r.domain.length; i++) if (r.domain[i]) counts.set(r.domain[i], (counts.get(r.domain[i]) ?? 0) + 1);
    const ha = (d: number) => `${fmt.int(counts.get(d) ?? 0)} ha`;
    this.summaries['1'].textContent = `Sprawl residential ${ha(3)} \u00b7 commercial & parking ${ha(4)} \u00b7 connected fabric ${ha(2)}`;
    let protectedHa = 0, reserved = 0;
    for (let i = 0; i < r.zone.length; i++) {
      if (r.zone[i] === 1) protectedHa++;
      if (r.zone[i] === 2) reserved++;
    }
    this.summaries['2'].textContent = `${fmt.int(protectedHa)} ha preserved \u00b7 ${fmt.int(reserved)} ha reserved`;
    const placed = r.placedResidents;
    this.summaries['5'].textContent = planFitNote(r) ?? (r.shortfall > 1
      ? `Placed ${fmt.int(placed)}; capacity ran out ${fmt.int(r.shortfall)} short. Loosen limits or add centers.`
      : `All ${fmt.int(placed)} new residents placed.`);
    this.summaries['5'].classList.toggle('warn', r.shortfall > 1);
    if (this.baselinePop !== r.baseline.population) {
      this.baselinePop = r.baseline.population;
      this.paintPlan();
    }
    if (r.plan === 'growth') {
      this.summaries['3'].textContent = `Grown from a core seed and ${r.centers.length - 1} town seed${r.centers.length === 2 ? '' : 's'}`;
    } else if (r.plan === 'clean') {
      const t = { core: 0, town: 0, neighborhood: 0 };
      for (const c of r.centers) t[c.tier]++;
      this.summaries['3'].textContent = `Civic core, ${t.town} town centers, ${t.neighborhood} neighborhoods built`;
    } else if (this.summaries['3'].textContent) this.summaries['3'].textContent = '';
    this.summaries['6'].textContent = retreatSummary(r);
    const sectorHa = new Map<number, number>();
    for (let i = 0; i < r.sector.length; i++) if (r.sector[i]) sectorHa.set(r.sector[i], (sectorHa.get(r.sector[i]) ?? 0) + 1);
    this.summaries['7'].textContent = `G-4 centers ${fmt.int(sectorHa.get(6) ?? 0)} ha \u00b7 G-5 repair ${fmt.int(sectorHa.get(7) ?? 0)} ha`;

    this.centerList.replaceChildren(...r.centers.map((c) => {
      const li = el('li', { class: `tier-${c.tier}`, title: 'Click to drop this center' },
        el('span', { class: 'dot' }),
        el('span', { class: 'cname' }, c.name),
        el('span', { class: 'ctier' }, c.tier === 'core' ? 'core' : c.tier === 'town' ? 'town' : 'nbhd'),
        el('span', { class: 'cdens', title: 'Homes per acre within a quarter-mile walk' },
          `${c.duPerAcreBefore.toFixed(0)}\u2192${c.duPerAcre.toFixed(0)} du/ac`));
      li.addEventListener('click', () => this.excludeCenter(c.id));
      return li;
    }));
    if (this.params.excludedCenters.length) {
      const reset = el('li', { class: 'reset' }, `Restore ${this.params.excludedCenters.length} dropped`);
      reset.addEventListener('click', () => { this.params.excludedCenters = []; this.change(); });
      this.centerList.append(reset);
    }
  }

  excludeCenter(id: string): void {
    if (!this.params.excludedCenters.includes(id)) this.params.excludedCenters.push(id);
    this.change();
  }
}
