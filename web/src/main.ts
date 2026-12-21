import './storage'; // first: moves pre-rename settings to their new keys before anything reads them
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import './style.css';
import { type CityBundle, loadCity } from './data/load';
import { ExistingBuildings, Massings } from './scene/buildings';
import { CellPrisms, type Epoch } from './scene/cells';
import { type MapMode, OverlayPainter, type OverlayState } from './scene/overlays';
import { StreetLabelLayer } from './scene/streetLabelLayer';
import { streetNamesShown } from './scene/streetLabels';
import { Terrain } from './scene/terrain';
import { CenterEditor } from './scene/centers';
import { TransitLayer } from './scene/transit';
import { FrequentLayer } from './scene/frequent';
import { routesNear } from './sim/frequent';
import { World } from './scene/world';
import { SimClient } from './sim/client';
import { calibratesByDefault, calibrationScale } from './sim/calibrate';
import { defaultParams, targetFloor, targetRange } from './sim/presets';
import { buildCsv, buildExport, exportName } from './export';
import {
  DEFAULT_PROFILE, LAYERS, isEmpty, type ShareCamera, type ShareContext, type ShareLayer, type ShareState, applyParams, buildLink, cameraMoved,
  decodeState, diffParams, recipeOfSlug,
} from './share';
import { MAX_TILT, bearingFromUp, offsetForView, tiltFromOffset } from './scene/viewmath';
import { GENERATORS, type Generator, type TransitNetwork, settingsKey } from './sim/transport';
import type { Manifest, Params, SimResult } from './types';
import { isLiveSlug, listLive, loadLive } from './live/store';
import { ControlPanel } from './ui/controls';
import { attachTip, el, infoButton, toggle } from './ui/dom';
import { HELP } from './ui/help';
import { Inspector } from './ui/inspector';
import { renderLegend, type BuildingKey } from './ui/legend';
import { USES } from './scene/landUse';
import { flagBlend } from './scene/buildingFlags';
import { liveHref, openLiveDialog } from './ui/liveCity';
import { MetricsPanel } from './ui/metrics';
import { PanelDock } from './ui/panels';
import { type UnitSystem, getUnits, onUnits, setUnits } from './ui/units';
import { LEVELS, LEVEL_INFO, type Level, defaultMapMode, getLevel, levelChosen, lv, onLevel, setLevel, tour, tourSeen } from './ui/levels';
import { type TourHost, startTour } from './ui/tour';
import { openWelcome } from './ui/welcome';
import { ViewCluster } from './ui/viewcluster';
import { downloadText, shareBar } from './ui/shareBar';
import { offerLiveBuild } from './ui/sharedLive';

/** Camera distance (m) below which block-scale buildings replace regional prisms. */
const BLOCK_SCALE_DISTANCE = 4200;

class App {
  world!: World;
  private terrain!: Terrain;
  private painter!: OverlayPainter;
  private prisms!: CellPrisms;
  private transitLayer!: TransitLayer;
  /** Today's frequent transit; only for a bundle that has it (#159). */
  private frequentLayer: FrequentLayer | null = null;
  private existing: ExistingBuildings | null = null;
  private massings: Massings | null = null;
  private sim!: SimClient;
  private params!: Params;
  private result: SimResult | null = null;
  /** Transit networks by generator, and the plan (model result) each was built for. */
  private networks: Partial<Record<Generator, TransitNetwork>> = {};
  private networkPlan = new Map<Generator, number>();
  private planSeq = 0;
  private controls!: ControlPanel;
  private metrics!: MetricsPanel;
  private inspector!: Inspector;
  private legendBody = el('div', { class: 'legend-body' });
  private legend = el('div', { class: 'legend panel' }, this.legendBody);
  private dock!: PanelDock;
  private view!: ViewCluster;
  private centerLabels = new THREE.Group();
  private streetLabels!: StreetLabelLayer;
  private streetNames = true;
  private centerEditor!: CenterEditor;
  private epoch: Epoch = 'proposed';
  /** The settings as they were before a shared link or the visitor changed any: what a link is a difference from (#92). */
  private defaults!: Params;
  /** The camera the city opens with, so a link carries one only when the view was moved. */
  private homeCamera!: ShareCamera;
  /** The state a shared link carried, applied on top of the defaults; null when the page was opened without one. */
  private shared: ShareState | null = null;
  private blockScale = false;
  private overlay: OverlayState = {
    mode: defaultMapMode(getLevel()), flood: true, buffers: true, openSpace: true, roads: true, walksheds: false, viewCorridors: false,
    transit: true, frequent: false,
  };

  constructor(private city: CityBundle) {}

  start(): void {
    const { manifest } = this.city;
    const w = manifest.extent[2] - manifest.extent[0];
    const h = manifest.extent[3] - manifest.extent[1];
    const stage = document.getElementById('stage')!;
    // Center the scene on the city (east of the mountain margin) rather than the extent.
    const cityCx = manifest.centers.length
      ? manifest.centers.reduce((s, c) => s + c.x, 0) / manifest.centers.length
      : w / 2;
    const cityCy = manifest.centers.length
      ? manifest.centers.reduce((s, c) => s + c.y, 0) / manifest.centers.length
      : h / 2;
    this.world = new World(stage, cityCx, cityCy, Math.max(w, h));
    this.terrain = new Terrain(this.world, this.city);
    const target = this.world.toScene(cityCx, cityCy, this.terrain.groundY(cityCx, cityCy));
    this.world.controls.target.copy(target);
    // Frame the city limits: the view Boulder opens with, scaled to each city's footprint.
    const k = cityFootprintSpan(this.city.cells.fields.city, manifest.nx, manifest.ny, manifest.cellSize) / 15300;
    this.world.camera.position.set(target.x + 2500 * k, target.y + 9000 * k, target.z + 10500 * k);
    this.world.sun.target.position.copy(target);
    this.painter = new OverlayPainter(this.terrain, this.city);
    this.prisms = new CellPrisms(this.world, this.terrain, this.city);
    this.transitLayer = new TransitLayer(this.world, this.terrain);
    if (this.city.frequent?.routes.length) this.frequentLayer = new FrequentLayer(this.world, this.terrain, this.city.frequent);
    this.world.scene.add(this.centerLabels);
    this.streetLabels = new StreetLabelLayer(this.world, this.terrain, this.city, stage);

    const calibrate = calibratesByDefault(manifest);
    this.params = defaultParams(manifest.blueLine, calibrate ? (manifest.census2020 as number) : manifest.baseline.population);
    this.params.calibrateCensus = calibrate;
    this.defaults = structuredClone(this.params);
    // A shared link (#92) is applied here, in memory only: nothing it carries is written to this browser's settings.
    this.shared = decodeState(location.hash, this.shareContext());
    if (this.shared) applyParams(this.params, this.shared.params);
    this.metrics = new MetricsPanel(this.baselineNote());
    this.controls = new ControlPanel(this.params, manifest, () => this.run(), (mode) => this.setMode(mode));
    this.controls.onNetworkChange = () => this.redesignNetwork();
    if (this.shared?.profile) this.controls.showProfile(this.shared.profile);
    this.centerEditor = new CenterEditor({
      world: this.world, terrain: this.terrain, data: this.city.cells, params: () => this.params, result: () => this.result ?? undefined,
      change: () => { this.controls.sync(); this.run(); }, note: (msg) => this.controls.setEditNote(msg),
      exit: () => this.controls.stopCenterEditing(), enter: () => this.controls.startCenterEditing(),
    });
    this.controls.editor = this.centerEditor;
    this.controls.onCenterEditing = (on) => this.editCenters(on);
    this.metrics.onPickGenerator = (g) => {
      this.params.network.generator = g;
      this.controls.sync();
      this.redesignNetwork();
    };
    this.inspector = new Inspector(this.city);

    const shell = document.getElementById('app')!;
    const toolbar = this.toolbar();
    this.view = new ViewCluster(this.world, this.terrain.exaggeration, (v) => this.setExaggeration(v));
    shell.append(this.controls.root, this.metrics.root, toolbar, this.legend, this.view.root, this.inspector.root);
    this.dock = new PanelDock(shell);
    this.controls.root.prepend(el('div', { class: 'panel-head sticky' },
      el('div', { class: 'panel-title' }, 'Plan & settings'), this.dock.add('controls', this.controls.root, 'Plan & settings')));
    // Phones hide the toolbar, so the Today / Repaired switch also lives at the top of the Plan panel there.
    this.controls.root.querySelector('.panel-head')!.after(
      lv('epoch', tour('epoch', el('div', { class: 'epoch-phone' }, this.epochSwitch()))));
    this.metrics.head.append(this.dock.add('metrics', this.metrics.root, 'Compared to today'));
    this.legend.prepend(this.dock.add('legend', this.legend, 'Legend'));
    toolbar.append(this.dock.add('toolbar', toolbar, 'Map view'));
    this.view.root.prepend(el('div', { class: 'panel-head' }, el('div', { class: 'panel-title' }, 'View'),
      this.dock.add('view', this.view.root, 'View controls')));
    this.dock.onChange = () => this.refocus();
    lv('legend', tour('legend', this.legend));
    for (const [chip, id] of [['.chip-legend', 'legend'], ['.chip-view', 'view']] as const) {
      const node = shell.querySelector<HTMLElement>(chip);
      if (node) lv(id, node);
    }
    this.brandTools();
    window.addEventListener('resize', () => this.refocus());
    document.getElementById('city-name')!.textContent = manifest.name;
    void cityPicker(manifest.slug);

    this.sim = new SimClient(this.city.cells, (r) => this.onResult(r), (g, net) => this.onNetwork(g, net), (c) => this.metrics.showComparison(c), (done, runs) => this.metrics.setProgress(done, runs));
    this.run();
    this.refocus();
    this.world.onFrame(() => this.checkScale());
    this.world.onFrame(() => {
      this.streetLabels.setEnabled(streetNamesShown(this.streetNames, this.result?.plan, this.epoch));
      this.streetLabels.setCentersVisible(this.centerLabels.visible);
      this.streetLabels.update();
    });
    this.bindPicking();
    this.loadBlockScale();
    this.view.restore();
    this.homeCamera = this.captureCamera();
    if (this.shared) this.applyShared(this.shared);
  }

  // ----------------------------------------------------------------- share and export (#92)
  private shareContext(): ShareContext {
    const { manifest } = this.city;
    return {
      targetMax: targetRange(manifest.baseline.population).max,
      targetMin: targetFloor(manifest.baseline.population),
      width: manifest.nx * manifest.cellSize, height: manifest.ny * manifest.cellSize,
    };
  }

  /** Where the camera is, in the terms a link keeps: the point looked at, bearing, tilt and distance. */
  private captureCamera(): ShareCamera {
    const { camera, controls } = this.world;
    const at = this.world.toLocal(controls.target);
    const offset = camera.position.clone().sub(controls.target);
    camera.updateMatrixWorld();
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    return { x: at.x, y: at.y, bearing: bearingFromUp(up), tilt: Math.min(MAX_TILT, tiltFromOffset(offset)), distance: offset.length() };
  }

  private applyCamera(c: ShareCamera): void {
    const { camera, controls } = this.world;
    controls.target.copy(this.world.toScene(c.x, c.y, this.terrain.groundY(c.x, c.y)));
    const o = offsetForView({ bearing: c.bearing, tilt: c.tilt, distance: c.distance });
    camera.position.set(controls.target.x + o.x, controls.target.y + o.y, controls.target.z + o.z);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
    controls.update();
    this.world.invalidate();
  }

  /**
   * Apply what a shared link carries besides the settings (which were applied before the controls were built).
   * Nothing here is stored: the level is used for this visit only, and the camera is not saved as the view this
   * browser remembers until the visitor moves the map. Either way, the first-visit welcome does not open over the view.
   */
  private applyShared(s: ShareState): void {
    setLevel(s.level ?? getLevel(), false);
    // A link without a layer predates #133, when zones was the default and was left out of links.
    const layer = s.layer ?? 'zones';
    this.overlay.mode = layer;
    this.modeSelect.value = layer;
    if (s.today) {
      this.epoch = 'today';
      for (const b of this.epochButtons) b.classList.toggle('on', b.dataset.epoch === 'today');
      this.centerLabels.visible = false;
    }
    if (s.camera) {
      this.view.holdSaves();
      this.applyCamera(s.camera);
    }
  }

  /** What differs from the defaults, as a link carries it. */
  shareState(): ShareState {
    const s: ShareState = { params: diffParams(this.params, this.defaults) };
    if (this.controls.profileKey !== DEFAULT_PROFILE) s.profile = this.controls.profileKey;
    // The layer is carried when it is not the level's default, and whenever anything else is: a link with no layer means zones.
    if ((LAYERS as readonly string[]).includes(this.overlay.mode) && this.overlay.mode !== defaultMapMode(getLevel())) s.layer = this.overlay.mode as ShareLayer;
    if (this.epoch === 'today') s.today = true;
    if (getLevel() !== 'beginner') s.level = getLevel();
    const cam = this.captureCamera();
    if (cameraMoved(cam, this.homeCamera)) s.camera = cam;
    const { manifest } = this.city;
    if (manifest.live) s.live = recipeOfSlug(manifest.slug, manifest.name) ?? undefined;
    if (!s.layer && !isEmpty(s) && (LAYERS as readonly string[]).includes(this.overlay.mode)) s.layer = this.overlay.mode as ShareLayer;
    return s;
  }

  shareLink(): string {
    return buildLink(location.href, this.city.manifest.slug, this.shareState());
  }

  private shareNote(): string | null {
    const { manifest } = this.city;
    if (!manifest.live) return null;
    return recipeOfSlug(manifest.slug)
      ? `${manifest.name} was built in this browser. The link names the place, so another browser is offered a build (a minute or two); it cannot open until then.`
      : `${manifest.name} was built in this browser; this link only works here.`;
  }

  /** Download the plan as JSON or CSV. False when no result has arrived yet. */
  private download(kind: 'json' | 'csv'): boolean {
    if (!this.result) return false;
    const { manifest } = this.city;
    const file = buildExport({
      city: { slug: manifest.slug, name: manifest.name, state: manifest.state, live: !!manifest.live },
      link: this.shareLink(), params: this.params, defaults: this.defaults, profile: this.controls.profileKey,
      result: this.result, networks: this.networks, stale: this.stale,
    });
    if (kind === 'json') downloadText(exportName(file, 'json'), 'application/json', `${JSON.stringify(file, null, 2)}\n`);
    else downloadText(exportName(file, 'csv'), 'text/csv', buildCsv(file));
    return true;
  }

  /** The footnote under the metrics: where today's population comes from, and which one is in use. */
  private baselineNote(): string {
    const m = this.city.manifest;
    const base = m.live ? `${m.assumptions.baselineNote} ${liveNote(m)}` : m.assumptions.baselineNote;
    if (!m.census2020) return base;
    const fmtN = (v: number) => v.toLocaleString('en-US');
    const note = this.params.calibrateCensus
      ? `${base} Calibrated to the 2020 Census: today\u2019s ${fmtN(m.census2020)} residents (the estimate from buildings is ${fmtN(m.baseline.population)}).`
      : `${base} Today\u2019s estimate is ${fmtN(m.baseline.population)} residents; the 2020 Census counted ${fmtN(m.census2020)}.`;
    // One line saying why a city opens calibrated.
    return calibratesByDefault(m) ? `${note} Calibration starts on because buildings account for ${Math.round(100 * m.baseline.population / m.census2020)}% of the Census count.` : note;
  }

  private run(): void {
    // The subtitle names the plan on the map.
    const plan = document.getElementById('plan-name');
    if (plan) plan.textContent = { repair: 'Sprawl repair', clean: 'Clean slate', growth: 'Growth' }[this.params.plan];
    this.metrics.setNote(this.baselineNote());
    this.sim.run(this.params);
  }

  /** Network settings changed: rebuild the networks only, not the plan. */
  private redesignNetwork(): void {
    this.sim.transport(this.params);
    this.showNetworks();
  }

  private onNetwork(g: Generator, net: TransitNetwork): void {
    // A network for settings already changed again stays out; its replacement is coming.
    if (net.settings !== settingsKey(g, this.params.network, this.params.scaffold)) return;
    this.networks[g] = net;
    this.networkPlan.set(g, this.planSeq);
    this.showNetworks(g === this.params.network.generator);
  }

  /** The active network, while it is still the one for this plan and these settings (or the
   *  last one, kept on the map until its replacement arrives). */
  private get network(): TransitNetwork | null {
    return this.networks[this.params.network.generator] ?? null;
  }

  /** Networks built for an earlier plan or other settings, being rebuilt. */
  private get stale(): Set<Generator> {
    return new Set(GENERATORS.filter((g) => {
      const net = this.networks[g];
      return !net || net.settings !== settingsKey(g, this.params.network, this.params.scaffold) || this.networkPlan.get(g) !== this.planSeq;
    }));
  }

  /** The network drawn on the map: the active one, on the proposed plan, with the layer on. */
  private get shownNetwork(): TransitNetwork | null {
    return this.overlay.transit && this.epoch === 'proposed' ? this.network : null;
  }

  private showNetworks(redraw = true): void {
    const active = this.params.network.generator;
    const stale = this.stale;
    this.metrics.showNetworks(this.networks, active, stale);
    this.controls.showNetwork(stale.has(active) ? undefined : this.networks[active]);
    if (redraw && this.result) {
      this.transitLayer.show(this.shownNetwork);
      this.renderLegend();
    }
  }

  /** Center editing on the map was turned on or off (issue #162). In the growth plan, turning it on starts from the seeds in use. */
  private editCenters(on: boolean): void {
    const g = this.params.growth;
    if (on && !g.manual?.length && this.result?.plan === 'growth') {
      g.manual = this.result.centers.map((c, k) => ({ x: c.x, y: c.y, core: k === 0 }));
      this.controls.sync();
      this.run();
    }
    this.centerEditor.setActive(on);
    this.centerLabels.visible = this.epoch === 'proposed' && !on;
    this.world.invalidate();
  }

  private onResult(r: SimResult): void {
    this.result = r;
    // The new plan's networks follow from the worker; until then the last ones stay drawn.
    this.planSeq++;
    this.showNetworks(false);
    this.metrics.update(r);
    for (const o of Array.from(this.modeSelect.options)) if (o.value === 'footprint') o.disabled = r.plan !== 'growth';
    for (const o of Array.from(this.modeSelect.options)) if (o.value === 'water') o.disabled = !r.water;
    if (!r.water && this.overlay.mode === 'water') this.setMode('zones');
    for (const o of Array.from(this.modeSelect.options)) if (o.value === 'street') o.disabled = !r.street;
    if (!r.street && this.overlay.mode === 'street') this.setMode('zones'); // the overlay was switched off
    this.controls.showResult(r);
    this.repaint();
    this.prisms.update(r, this.epoch, this.overlay.mode, this.params);
    if (this.blockScale) this.massings?.update(r, this.params.concentration);
    this.updateLabels(r);
    this.centerEditor.refresh();
  }

  /** A clean-slate plan shown as proposed: only civic and institutional buildings of today's city are drawn. */
  private get blank(): boolean {
    return this.result?.plan !== 'repair' && this.result !== null && this.epoch === 'proposed';
  }

  private repaint(): void {
    this.painter.paint(this.epoch === 'today' && !['domains', 'penalty', 'siting', 'hazards', 'none'].includes(this.overlay.mode)
      ? { ...this.overlay, mode: 'none', walksheds: false }
      : this.overlay, this.result, this.params, this.blank);
    this.transitLayer.show(this.shownNetwork);
    this.frequentLayer?.show(this.overlay.frequent);
    this.renderLegend();
    this.syncBuildings();
    const proposed = { repair: 'Repaired', clean: 'Clean slate', growth: 'Grown' }[this.result?.plan ?? 'repair'];
    for (const b of this.epochButtons) if (b.dataset.epoch === 'proposed') b.textContent = proposed;
  }

  /** Legend rows for the zoomed-in building flags (#109): null at city scale, on Today, or off Repaired. */
  private buildingKey: BuildingKey | null = null;

  /** Fade the removed / partly vacated / new building flags in as the camera comes close. */
  private updateFlags(): void {
    if (!this.existing || !this.massings) return;
    const on = this.blockScale && this.epoch === 'proposed' && this.result?.plan === 'repair';
    const b = on ? flagBlend(this.world.camera.position.distanceTo(this.world.controls.target)) : 0;
    this.existing.setFlagBlend(b);
    this.massings.setFlagBlend(b);
    const { partly, removed } = this.existing.flagCounts;
    const uses = USES.filter((u) => this.massings!.counts[u] > 0);
    const key: BuildingKey | null = b > 0.5 ? { removed: removed > 0, partly: partly > 0, uses } : null;
    if (key?.removed !== this.buildingKey?.removed || key?.partly !== this.buildingKey?.partly || !key !== !this.buildingKey
      || key?.uses.join() !== this.buildingKey?.uses.join()) {
      this.buildingKey = key;
      this.renderLegend();
    }
  }

  private syncBuildings(): void {
    if (this.existing) {
      // A clean slate or grown city keeps today's buildings only on civic and institutional land (#135).
      const { nx: gx, cellSize: gs } = this.city.manifest;
      const cf = this.city.cells.fields;
      this.existing.setKeepOnly(this.blank && cf.civic ? cf : null, gx, gs);
      this.existing.visible = this.blockScale && (!this.blank || !!cf.civic);
      // Retreat takes today's buildings out of the proposed plan; the "today" view keeps them all.
      const { nx, cellSize } = this.city.manifest;
      const repaired = this.epoch === 'proposed' && this.result?.plan === 'repair';
      if (this.massings) this.massings.active = repaired;
      this.existing.setLoss(repaired ? this.result : null, this.city.cells.fields, nx, cellSize);
      // Block-scale redevelopment replaces buildings only in the repaired plan.
      this.existing.setReplaced(repaired && this.massings ? this.massings.gone : []);
    }
    if (this.massings) this.massings.visible = this.blockScale && this.epoch === 'proposed';
    this.updateFlags();
    this.world.invalidate(true);
  }

  private renderLegend(): void {
    const mode = this.epoch === 'today' && !['domains', 'penalty', 'siting', 'hazards'].includes(this.overlay.mode) ? 'none' : this.overlay.mode;
    renderLegend(this.legendBody, mode, this.overlay.flood, this.blank, this.shownNetwork, this.buildingKey, !!this.result?.rightsize, !!this.frequentLayer && this.overlay.frequent);
  }

  /** Fly-to helper for scripted tours: look at local (x, y) from `dist` meters away. */
  lookAt(x: number, y: number, dist: number, azimuthDeg = 200, elevDeg = 38): void {
    const t = this.world.toScene(x, y, this.terrain.groundY(x, y));
    const az = (azimuthDeg * Math.PI) / 180, el = (elevDeg * Math.PI) / 180;
    this.world.controls.target.copy(t);
    this.world.camera.position.set(
      t.x + dist * Math.cos(el) * Math.sin(az), t.y + dist * Math.sin(el), t.z - dist * Math.cos(el) * Math.cos(az),
    );
    this.world.invalidate();
  }

  private setMode(mode: MapMode): void {
    this.overlay.mode = mode;
    this.modeSelect.value = mode;
    if (!['domains', 'penalty', 'siting', 'hazards'].includes(mode)) this.setEpoch('proposed');
    this.repaint();
    if (this.result) this.prisms.update(this.result, this.epoch, mode, this.params);
  }

  private setEpoch(e: Epoch): void {
    this.epoch = e;
    for (const b of this.epochButtons) b.classList.toggle('on', b.dataset.epoch === e);
    this.repaint();
    if (this.result) this.prisms.update(this.result, e, this.overlay.mode, this.params);
    this.centerLabels.visible = e === 'proposed' && !this.centerEditor?.active;
  }

  // ----------------------------------------------------------------- toolbar
  private epochButtons: HTMLButtonElement[] = [];
  private modeSelect!: HTMLSelectElement;

  /** The Today / Repaired switch. The toolbar has one; phones, which hide the toolbar, get another in the Plan panel. */
  private epochSwitch(): HTMLElement {
    const seg = el('div', { class: 'segmented', role: 'group', 'aria-label': 'Show' });
    for (const [e, label] of [['today', 'Today'], ['proposed', 'Repaired']] as const) {
      const b = el('button', { type: 'button', 'data-epoch': e, class: e === this.epoch ? 'on' : '' }, label);
      b.addEventListener('click', () => this.setEpoch(e));
      this.epochButtons.push(b);
      seg.append(b);
    }
    return seg;
  }

  private toolbar(): HTMLElement {
    const seg = this.epochSwitch();
    const epochInfo = infoButton(HELP.epoch, 'Today or plan');
    this.modeSelect = el('select', { 'aria-label': 'Map colors' });
    const modes: [MapMode, string][] = [
      ['zones', 'Transect zones'], ['sectors', 'Sector map'], ['change', 'Where growth goes'],
      ['domains', 'Repair domains'], ['penalty', 'Development penalty'], ['suitability', 'Repair suitability'],
      ['siting', 'Center siting score'], ['hazards', 'Hazards & nuisances'], ['access', 'Access gaps (15-minute city)'], ['water', 'Blue-green network (water overlay)'], ['footprint', 'Growth footprint (share of runs)'],
      ['street', 'Street space (overlay)'], ['none', 'Terrain only'],
    ];
    for (const [v, l] of modes) this.modeSelect.append(el('option', { value: v }, l));
    this.modeSelect.value = this.overlay.mode;
    this.modeSelect.addEventListener('change', () => this.setMode(this.modeSelect.value as MapMode));

    const layer = (key: keyof Omit<OverlayState, 'mode'>, label: string) =>
      toggle(label, this.overlay[key], (v) => { this.overlay[key] = v; this.repaint(); }, HELP[`layer.${key}`]).root;
    const streetNamesToggle = toggle('Street names', this.streetNames, (v) => { this.streetNames = v; this.world.invalidate(); }, HELP['layer.streetNames']).root;
    const layers = el('details', { class: 'layers' }, el('summary', {}, 'Layers'),
      el('div', { class: 'layers-menu' },
        layer('flood', 'FEMA flood zones'), layer('buffers', 'Setback buffers'), layer('openSpace', 'Parks & open space'),
        layer('roads', 'Streets'), streetNamesToggle, layer('walksheds', '5-minute walk sheds'), layer('viewCorridors', 'View corridors'),
        layer('transit', 'Transit network'),
        ...(this.frequentLayer ? [layer('frequent', 'Today\u2019s frequent transit')] : []),
      ));
    // The Layers menu closes on a click outside it and on Escape.
    document.addEventListener('pointerdown', (e) => {
      if (layers.open && !layers.contains(e.target as Node) && !(e.target as Element).closest?.('.tip')) layers.open = false;
    });
    layers.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && layers.open) {
        layers.open = false;
        layers.querySelector('summary')?.focus();
      }
    });
    lv('epoch', tour('epoch', seg));
    lv('epoch', epochInfo);
    lv('mapColors', this.modeSelect);
    lv('layers', layers);
    const colorsInfo = lv('mapColors', infoButton(HELP.mapColors, 'Map colors'));
    return tour('layers', el('div', { class: 'toolbar panel' }, seg, epochInfo, this.modeSelect, colorsInfo, layers));
  }

  /** Header buttons: explain every setting inline, and hide or show every panel (H). */
  private brandTools(): void {
    const explain = el('button', { type: 'button', class: 'brand-btn', 'aria-pressed': 'false' }, '?');
    explain.setAttribute('aria-label', 'Explain everything');
    tour('help', explain);
    const hide = el('button', { type: 'button', class: 'brand-btn wide' });
    const paint = () => {
      const on = document.body.classList.contains('explain-all');
      explain.setAttribute('aria-pressed', String(on));
      hide.textContent = this.dock.allCollapsed ? 'Show' : 'Hide';
      hide.setAttribute('aria-label', this.dock.allCollapsed ? 'Show all panels' : 'Hide all panels');
    };
    let stored = false;
    try { stored = localStorage.getItem('citymorph.explain') === '1'; } catch { /* no storage */ }
    document.body.classList.toggle('explain-all', stored);
    explain.addEventListener('click', () => {
      const on = document.body.classList.toggle('explain-all');
      try { localStorage.setItem('citymorph.explain', on ? '1' : '0'); } catch { /* no storage */ }
      paint();
    });
    hide.addEventListener('click', () => this.dock.toggleAll());
    // Units: display only; the model keeps meters.
    const units = el('button', { type: 'button', class: 'brand-btn wide units-btn' });
    const paintUnits = () => {
      const now = getUnits(), next: UnitSystem = now === 'metric' ? 'imperial' : 'metric';
      units.textContent = now === 'metric' ? 'Metric' : 'Imperial';
      units.setAttribute('aria-label', `Units: ${now}. Switch to ${next}`);
    };
    units.addEventListener('click', () => setUnits(getUnits() === 'metric' ? 'imperial' : 'metric'));
    onUnits(paintUnits);
    paintUnits();
    attachTip(units, { text: 'Units: switch between metric and imperial units for every length, area and speed. Display only; the plan never changes.' });
    attachTip(explain, { text: 'Explain everything: show every setting\u2019s and metric\u2019s explanation inline. Or use the \u201ci\u201d buttons one at a time.' });
    attachTip(hide, { text: 'Hide every panel to explore the map, or show them again. Shortcut: H.' });
    const prev = this.dock.onChange;
    this.dock.onChange = () => { prev(); paint(); };
    paint();
    document.querySelector('.brand-row')!.append(el('div', { class: 'brand-tools' }, explain, hide));
    document.querySelector('.brand')!.append(this.levelBar(units));
  }

  // ----------------------------------------------------------------- experience level (#78)
  private get tourHost(): TourHost {
    return { openPanel: (key) => { if (!this.dock.isOpen(key)) this.dock.set(key, false); } };
  }

  private runTour(level: Level): void {
    startTour(level, this.tourHost);
  }

  /** The level switch, and the links to the tour and the welcome. Switching never changes the plan. */
  private levelBar(units: HTMLElement): HTMLElement {
    const seg = el('div', { class: 'segmented wide level-switch', role: 'radiogroup', 'aria-label': 'Experience level' });
    const buttons = LEVELS.map((l) => {
      const b = el('button', { type: 'button', role: 'radio' }, LEVEL_INFO[l].label);
      b.addEventListener('click', () => {
        if (l === getLevel()) return;
        setLevel(l);
        if (!tourSeen(l)) window.setTimeout(() => this.runTour(l), 250); // each level's tour runs once by itself
      });
      return { b, l };
    });
    seg.append(...buttons.map((x) => x.b));
    const paint = () => {
      for (const x of buttons) {
        x.b.classList.toggle('on', x.l === getLevel());
        x.b.setAttribute('aria-checked', String(x.l === getLevel()));
      }
    };
    onLevel(paint);
    paint();
    const tourLink = el('button', { type: 'button', class: 'link' }, 'Take the tour');
    tourLink.addEventListener('click', () => this.runTour(getLevel()));
    const welcomeLink = el('button', { type: 'button', class: 'link' }, 'Welcome');
    welcomeLink.addEventListener('click', () => this.welcome(false));
    const docsLink = el('a', { class: 'link', href: DOCS_URL, target: '_blank', rel: 'noopener' }, 'Docs');
    const share = shareBar({ link: () => this.shareLink(), note: () => this.shareNote(), download: (k) => this.download(k) });
    return tour('levels', el('div', { class: 'level-bar' },
      el('div', { class: 'level-row' }, seg, infoButton(HELP.level, 'Experience level')),
      el('div', { class: 'level-links' }, tourLink, welcomeLink, docsLink, units), share));
  }

  /** The welcome: pick a level. On the first visit it opens by itself, and the chosen level's tour follows. */
  welcome(first: boolean): void {
    openWelcome({
      current: getLevel(), first,
      onChoose: (l) => {
        setLevel(l);
        if (first || !tourSeen(l)) window.setTimeout(() => this.runTour(l), 250);
      },
    });
  }

  /** After the scene is up: a first-time visitor sees the welcome. */
  begin(): void {
    if (!levelChosen()) this.welcome(true);
  }

  /** Center the city in the map area the open side panels leave. */
  private refocus(): void {
    const wide = window.innerWidth > 820;
    const left = wide && this.dock.isOpen('controls') ? this.controls.root.getBoundingClientRect().right : 0;
    const right = wide && this.dock.isOpen('metrics') ? window.innerWidth - this.metrics.root.getBoundingClientRect().left : 0;
    this.world.setFocusShift((left - right) / 2);
  }

  private setExaggeration(v: number): void {
    // Keep the view's focus on the ground it was looking at as the relief rises or falls.
    const { camera, controls } = this.world;
    const at = this.world.toLocal(controls.target);
    const before = this.terrain.groundY(at.x, at.y);
    this.terrain.setExaggeration(v);
    this.streetLabels.heightsChanged();
    const dy = this.terrain.groundY(at.x, at.y) - before;
    controls.target.y += dy;
    camera.position.y += dy;
    this.world.invalidate(true);
    if (this.result) {
      this.prisms.update(this.result, this.epoch, this.overlay.mode, this.params);
      this.updateLabels(this.result);
      if (this.blockScale) this.massings?.update(this.result, this.params.concentration);
    }
    this.existing?.build();
    this.transitLayer.show(this.shownNetwork, true);
    this.syncBuildings();
  }

  // ----------------------------------------------------------------- block scale
  private async loadBlockScale(): Promise<void> {
    const [buildings, blocks] = await Promise.all([this.city.buildings, this.city.blocks]);
    this.existing = new ExistingBuildings(this.world, this.terrain, buildings);
    this.existing.build();
    this.existing.visible = false;
    this.inspector.removedBuildings = (i) => this.existing?.removedInCell(i) ?? 0;
    this.inspector.newBuildings = (i) => this.massings?.cells.get(i);
    this.massings = new Massings(this.world, this.terrain, this.city, blocks, this.existing);
    this.massings.visible = false;
    this.checkScale(true);
  }

  private checkScale(force = false): void {
    this.updateFlags();
    const d = this.world.camera.position.distanceTo(this.world.controls.target);
    const want = this.blockScale ? d < BLOCK_SCALE_DISTANCE * 1.15 : d < BLOCK_SCALE_DISTANCE;
    if (want === this.blockScale && !force) return;
    if (!this.existing || !this.massings) return;
    this.blockScale = want;
    this.prisms.mesh.visible = !want;
    this.prisms.ghost.visible = !want;
    this.syncBuildings();
    if (want && this.result) this.massings.update(this.result, this.params.concentration);
    document.body.classList.toggle('block-scale', want);
    this.renderLegend();
    this.world.invalidate(true);
  }

  // ----------------------------------------------------------------- labels
  private updateLabels(r: SimResult): void {
    for (const o of [...this.centerLabels.children]) {
      this.centerLabels.remove(o);
      (o as CSS2DObject).element.remove();
    }
    const clean = r.plan !== 'repair'; // planned or grown from scratch: no "before" density to show
    for (const c of r.centers) {
      const tier = c.tier === 'core' ? (clean ? 'Civic core' : 'Regional core') : c.tier === 'town' ? 'Town center' : 'Neighborhood center';
      // A clean slate has dozens of lattice neighborhoods: mark them with a dot only.
      const quiet = clean && c.tier === 'neighborhood';
      const div = el('div', { class: `center-label tier-${c.tier}${quiet ? ' quiet' : ''}` },
        el('span', { class: 'cl-dot' }),
        quiet ? null : el('span', { class: 'cl-name' }, c.name),
        quiet || clean ? null : el('span', { class: 'cl-tier' }, tier));
      div.title = clean
        ? `${c.name}: ${tier}. ${c.duPerAcre.toFixed(0)} homes/acre within a quarter mile. Click to select.`
        : `${c.name}: ${tier}. ${c.duPerAcreBefore.toFixed(0)} \u2192 ${c.duPerAcre.toFixed(0)} homes/acre within a quarter mile. Click to select.`;
      // A click only selects (issue #162): the map flies to the center and a popover shows it. Removing is a separate, confirmed step.
      div.addEventListener('click', () => this.centerEditor.select(c.id));
      const obj = new CSS2DObject(div);
      obj.position.copy(this.world.toScene(c.x, c.y, this.terrain.groundY(c.x, c.y) + 40));
      this.centerLabels.add(obj);
    }
    this.streetLabels.setCenters(
      r.centers.map((c) => ({ x: c.x, y: c.y, name: clean && c.tier === 'neighborhood' ? '' : c.name, withTier: !clean })),
      this.centerLabels.visible);
    this.world.invalidate();
  }

  // ----------------------------------------------------------------- picking
  private bindPicking(): void {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const canvas = this.world.renderer.domElement;
    let last = 0;
    const show = (ev: PointerEvent) => {
      if (!this.result) return;
      const rect = canvas.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, this.world.camera);
      const hits = ray.intersectObjects([this.prisms.mesh.visible ? this.prisms.mesh : this.terrain.mesh, this.terrain.mesh], false);
      if (!hits.length) return this.inspector.hide();
      const hit = hits[0];
      if (this.frequentLayer && this.overlay.frequent && this.city.frequent) {
        // Today's frequent lines answer the pointer first: within a few pixels of one, its route and headway.
        const { x, y } = this.world.toLocal(hit.point);
        const near = routesNear(this.city.frequent, x, y, Math.max(25, this.world.camera.position.distanceTo(hit.point) * 0.012));
        if (near.length) return this.inspector.showRoutes(near.map((n) => n.route), ev.clientX, ev.clientY);
      }
      let cell: number;
      if (hit.object === this.prisms.mesh && hit.instanceId !== undefined) cell = this.prisms.cellOf[hit.instanceId];
      else {
        const { x, y } = this.world.toLocal(hit.point);
        const { nx, ny, cellSize } = this.city.manifest;
        const col = Math.floor(x / cellSize), row = Math.floor(y / cellSize);
        cell = col >= 0 && row >= 0 && col < nx && row < ny ? row * nx + col : -1;
      }
      this.inspector.show(cell, this.result, ev.clientX, ev.clientY, this.params, calibrationScale(this.city.cells, this.params));
    };
    canvas.addEventListener('pointermove', (ev) => {
      const now = performance.now();
      if (now - last < 50 || ev.buttons) return;
      last = now;
      show(ev);
    });
    // Touch has no hover: a quick one-finger tap shows the inspector there (a second finger makes it a map gesture).
    let tap: { x: number; y: number; t: number } | null = null;
    canvas.addEventListener('pointerdown', (ev) => {
      tap = ev.pointerType === 'touch' && ev.isPrimary ? { x: ev.clientX, y: ev.clientY, t: performance.now() } : null;
    });
    canvas.addEventListener('pointerup', (ev) => {
      const t = tap;
      tap = null;
      if (t && ev.isPrimary && Math.hypot(ev.clientX - t.x, ev.clientY - t.y) < 10 && performance.now() - t.t < 500) show(ev);
    });
    window.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'touch' && !ev.isPrimary) tap = null;
    }, true);
    canvas.addEventListener('pointerleave', () => this.inspector.hide());
    canvas.addEventListener('pointerdown', () => this.inspector.hide());
  }
}

/** What a city built in the browser lacks, for the footnote under the metrics. */
function liveNote(m: Manifest): string {
  const names = { flood: 'flood zones', fire: 'wildfire risk', noise: 'aviation noise', views: 'mountain view corridors' };
  const lacks = (m.live?.unavailable ?? []).map((k) => names[k]);
  return `${m.live?.note ?? ''} No data for ${lacks.join(', ')}.`.trim();
}

/** Larger side (m) of the bounding box of cells mostly inside the city limits. */
function cityFootprintSpan(city: Float32Array, nx: number, ny: number, cellSize: number): number {
  let c0 = nx, c1 = -1, r0 = ny, r1 = -1;
  for (let i = 0; i < nx * ny; i++) {
    if (city[i] < 0.5) continue;
    const c = i % nx, r = (i / nx) | 0;
    c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r);
  }
  return c1 < 0 ? Math.max(nx, ny) * cellSize : Math.max(c1 - c0 + 1, r1 - r0 + 1) * cellSize;
}

const STATE_ABBR: Record<string, string> = {
  Alabama: 'AL', Arizona: 'AZ', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Florida: 'FL', Illinois: 'IL',
  Indiana: 'IN', Iowa: 'IA', Louisiana: 'LA', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', 'New York': 'NY',
  'North Carolina': 'NC', Oregon: 'OR', Pennsylvania: 'PA', Texas: 'TX', Utah: 'UT', Wisconsin: 'WI',
};

interface CityIndex {
  default: string;
  cities: { slug: string; name: string; state?: string; msa?: string; population: number; backdrop?: string | null }[];
}

/** Swap the header's city name for a picker over the prebuilt bundles (data/cities.json), the cities built
 *  in this browser (IndexedDB), and a way to build another. */
async function cityPicker(current: string): Promise<void> {
  let index: CityIndex = { default: 'boulder', cities: [] };
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/cities.json`);
    if (res.ok) index = await res.json();
  } catch {
    // Without the index the picker still offers cached cities and the builder.
  }
  const cached = await listLive();
  const select = el('select', { class: 'city-picker', 'aria-label': 'City' });
  for (const c of index.cities) {
    const st = c.state ? STATE_ABBR[c.state] ?? c.state : '';
    const o = el('option', { value: c.slug }, st ? `${c.name}, ${st}` : c.name);
    o.title = `${c.msa ?? ''} \u00b7 about ${Math.round(c.population / 1000)}K residents (OSM estimate)`;
    select.append(o);
  }
  if (cached.length) {
    const group = el('optgroup', { label: 'Built in this browser' });
    for (const c of cached) {
      const st = c.state ? STATE_ABBR[c.state] ?? c.state : '';
      const o = el('option', { value: c.slug }, st ? `${c.name}, ${st}` : c.name);
      o.title = `About ${Math.round(c.population / 1000)}K residents (OSM estimate), built in this browser`;
      group.append(o);
    }
    select.append(group);
  }
  select.append(el('option', { value: LIVE_OPTION }, 'Load another US city\u2026'));
  select.value = current;
  const go = (slug: string) => location.assign(liveHref(slug)); // a fresh page: every bundle, texture and worker is per city
  select.addEventListener('change', () => {
    if (select.value !== LIVE_OPTION) return go(select.value);
    select.value = current;
    openLiveDialog(go);
  });
  document.getElementById('city-name')!.replaceWith(tour('city', select));
}

const LIVE_OPTION = '__live__';
/** The documentation site, linked from the header. */
const DOCS_URL = 'https://www.brianckeegan.com/CityMorph/docs/';

async function boot(): Promise<void> {
  // Pasting another shared link into this tab changes only the hash: load it as a fresh page (#92).
  window.addEventListener('hashchange', () => location.reload());
  const status = document.getElementById('loading-status')!;
  const slug = new URLSearchParams(location.search).get('city') ?? 'boulder';
  // A shared link to a city built in someone else's browser: offer to build it here (#92).
  if (isLiveSlug(slug) && !(await loadLive(slug).catch(() => undefined))) {
    const ask = decodeState(location.hash, { targetMax: 1e9, targetMin: -1e9, width: 1e9, height: 1e9 })?.live ?? recipeOfSlug(slug);
    if (ask) {
      status.textContent = 'This city is not in this browser';
      offerLiveBuild(ask, () => location.reload(), () => location.assign(`${location.pathname}?city=boulder`));
      return;
    }
  }
  try {
    const city = await loadCity(slug, (m) => (status.textContent = m));
    status.textContent = 'Building the scene';
    await new Promise((r) => requestAnimationFrame(r));
    const app = new App(city);
    app.start();
    (window as unknown as { citymorph: App }).citymorph = app; // handy for debugging and scripted tours
    document.body.classList.add('ready');
    app.begin();
  } catch (err) {
    console.error(err);
    status.textContent = `Could not load city data for "${slug}". Run the pipeline first (see README), or build it from the city picker.`;
    document.body.classList.add('failed');
  }
}

boot();
