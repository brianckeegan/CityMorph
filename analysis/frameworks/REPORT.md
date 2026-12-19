# Alternative repair frameworks for City Morph: research and design options (issue #122)

This report covers phases 1 and 2 of [issue #122](https://github.com/brianckeegan/CityMorph/issues/122). It is research
and design only; no app code changes. Phase 1 surveys fifteen candidate frameworks and one the issue did not list.
Phase 2 compares them, recommends a shortlist of three, sketches how each would surface in the model and the
interface, and, in the appendix, drafts one implementation issue per shortlisted framework for review. Nothing
here has been filed.

## 1. What City Morph does today

### 1.1 The design logic

City Morph's repair plan follows the regional sector-mapping method of Tachieva's *Sprawl Repair Manual*
(Tachieva 2010; chapter 3), implemented as seven steps in `web/src/sim/model.ts` and described in
`docs/concepts/seven-steps.md`:

1. classify each 100 m cell into a repair **domain** (`classifyDomains`);
2. compute a compounding **penalty** from hazards and landscape (`penalties`);
3. choose and rank **centers** (`chooseCenters`);
4. weigh **transit** access and design a network (`runSimulation`, `transport.ts`);
5. assign **transect zones** T1 to T6 by walking distance to centers, compute capacity, and allocate new residents
   to the most suitable cells (`assignZones`, `runSimulation`; the consolidation slider of #116 also lives here);
6. **transfer development rights** out of exposed land (`managedRetreat`; the hazard-zone slider of #117 sets its
   shares);
7. assemble **SmartCode sectors** O-1 to G-5 and SD (`sectors`).

The shape of this logic is *centers first, then distance*. A plan is a set of centers with walk sheds; intensity
falls off with walking distance; hazards subtract land; growth fills the most suitable cells until the target is
met. Two further plan types sit beside it: the **clean slate** (`cleanSlate.ts`: a hexagonal lattice of centers on
buildable land, with a street pattern) and **growth** (`growth.ts`: directed aggregation, simulated annealing,
gravity and springs, averaged over several seeds). The ten profiles (Courtyard city, Transit corridors, Bike
supergrid, Green weave, Park city, Safe ground, Transit first, 15-minute city, Missing middle, Compact and
low-carbon) set the five profile scalars (intensity, green, transit, street conversion, terrain sensitivity), the
center counts, a height cap, and a few penalty or retreat settings (`web/src/sim/presets.ts`). Every one of them
works inside the seven steps.

### 1.2 The data the model has

| Level | What the app holds |
|---|---|
| Cell (100 m) | About 70 raster fields (`FieldName`, `web/src/types.ts`): elevation, slope, topographic position; distance to streams and lakes, `ditch`, `water`; FEMA floodway, 100-year, 500-year shares and a terrain-derived estimate (`flood_est`, `hand`); land use shares (`open`, `park`, `parking`, `campus`, `lu_res`, `lu_com`, `lu_ind`, `farm`); building coverage, residential and nonresidential floor area, `pop0`, `jobs0`, `bldg_h`; intersection density, dead-end share, road share, `street`; `d_bus` (distance to a bus stop); `poi` activity; view score and cap; wildfire zone shares; aviation noise; distances to six nuisance kinds and to hospitals, fire and police stations; school grounds. |
| Block and building | Building footprints with floor area and height drive the cell fields; the app flags removed, partly vacated and new buildings (#113); #119 (block redevelopment) and #120 (forms by land use) are in progress. |
| Networks | A walk graph (nodes, arcs, lengths, nearest node per cell, and a street class per arc: 0 path, 1 local, 2 collector, 3 arterial); a road graph for vehicles (issue #85); a street layout generator with seven patterns for the clean slate (square, rotated, hex, triangular, Voronoi, terrain, and `superblock`, which today is geometry only). |
| Transit | Three network generators (four-step, slime mold, optimal transport) over the plan's homes and jobs, with metrics for coverage and line length (`docs/concepts/transit.md`). |
| City | Manifest: Census population for calibration, baseline population, jobs and buildings, center candidates, view targets, hazard notes. |
| Metrics | Population, homes, jobs, green hectares and green per resident, walk-shed share, transit share, residents in flood, fire, nuisance and noise land, impervious share, density, transit-supportive centers, developed hectares and jobs per home. |

What the app does **not** hold, and what several frameworks below need: traffic volumes, street widths and rights of
way, on-street parking, bus frequencies and routes (only a distance to a stop), amenity categories (only a single
`poi` activity score), parcels, land values, assessed value, tenure, vacancy and tax delinquency, rents, incomes,
soils and infiltration, rainfall design storms, storm sewers, utility networks, land surface temperature, and
population or housing change over time.

### 1.3 Work in flight that any new framework must fit beside

- **#116, #117** (shipped): the sliders *Move outlying residents to the centers* (`consolidation`, 0 to 50%) and
  *Move people out of hazard zones* (writes the three `retreat` shares).
- **#121** (in progress): lets the three primary sliders (*New residents to welcome*, consolidation, hazard
  zones) go negative as "provocations": decline, dispersal to the periphery, building in hazard zones.
- **#119** (block-scale redevelopment and a concentration slider) and **#120** (building forms by land use).
- The experience levels (`ui/levels.ts`: Beginner, Intermediate, Advanced), the tours (`ui/tours.ts`), share links
  (`share.ts`, hash format `#v1=`, one `SETTINGS` row per setting) and the sensitivity inventory
  (`analysis/sensitivity/lib/inventory.ts`, checked against `ui/controls.ts` by a test).

## 2. Phase 1: research briefs

Each brief follows one template: principles and problem; key sources; outcome evidence; spatial rules on City
Morph's data; missing data; difference from the seven steps and profiles; best form. Citation numbers refer to
section 6. "Evidence" is graded roughly: strong means peer-reviewed, controlled or quasi-experimental outcome
studies; moderate means observational or modeled studies; thin means mostly plans, case studies and advocacy.
Where a figure is quoted, it comes from the source cited.

### 2.1 Retrofitting Suburbia (Dunham-Jones and Williamson)

- **Principles and problem.** Aging, auto-oriented commercial fabric (dead malls, "greyfield" strip centers,
  office parks, parking lots) can be redeveloped into mixed-use centers, with the surrounding subdivisions
  "re-inhabited" (infill, accessory units, conversions) and "regreened" (restoring creeks and open space under
  paving). The authors catalog typologies and case studies rather than a regional method.
- **Sources.** Dunham-Jones and Williamson (2011, updated edition; first published 2009); Dunham-Jones and
  Williamson (2021, *Case Studies in Retrofitting Suburbia*).
- **Evidence.** Thin and case-based. The books document built projects (for example, mall-to-town-center
  conversions); there is no controlled evaluation of outcomes at the city scale that I could verify.
- **Spatial rules.** Natural fit with the app's domains: *Commercial strips and parking* and *Vacant* cells are
  already the highest repair potential (1.0 and 0.3), and the `parking` field identifies lots. A retrofit overlay
  would label contiguous blocks of high-`parking`, low-`bldg_cov` commercial cells as "greyfield" parcels, assign
  each a typology (mall to town center, office park to mixed-use quarter, strip to boulevard, lot to green or
  stormwater), and set the target form from the nearest center's tier.
- **Missing data.** Parcel ownership, lease status, store vacancy and mall footprints (OpenStreetMap has
  `shop=mall` and retail landuse, which would approximate this).
- **Versus the seven steps.** Very close. Tachieva's manual covers the same greyfield strips and malls (it is a
  sibling book to *Retrofitting Suburbia*). Added value is the typology vocabulary and the explicit regreening
  step, not a different design logic.
- **Best form.** A set of labels and a map layer inside the existing pipeline (an extra output of
  `classifyDomains`), or one more profile. Not a separate framework.

### 2.2 Superblocks (*superilles*), Barcelona

- **Principles and problem.** Group a 3 by 3 set of Cerdà-grid blocks (about 400 m on a side) into a
  "superblock". Through traffic is kept to the perimeter roads. Interior streets are given to pedestrians,
  cyclists, play and trees, with local access, deliveries and emergency vehicles still allowed at low speed. It
  addresses traffic noise, air pollution, lack of public space, and heat in dense cities with wide road grids
  (Rueda 2019).
- **Sources.** Rueda (2018); Mueller et al. (2020), a health impact assessment projecting prevented premature deaths
  from a city-wide superblock program; Zografos et al. (2020), on the politics of the Poblenou pilot; Pérez et al.
  (2025), the evaluation of three Barcelona superblocks (Poblenou, Sant Antoni, Horta); the evaluation reports
  by the city's public health agency (ASPB 2021); Nieuwenhuijsen and Khreis (2016), the car-free-city case.
- **Evidence.** Moderate. In Sant Antoni, NO2 fell about 25% and PM10 about 17% inside the pedestrianized area;
  Horta showed no overall significant change; residents reported better well-being and calmer streets. The
  authors caution that traffic may have moved to surrounding streets, that groups such as older adults felt
  excluded, that comparison groups were missing, and that COVID-19 disrupted one survey (Pérez et al. 2025).
- **Spatial rules.** The app has what the idea needs most: a street-class walk graph (`cls` 0 to 3) and a road
  graph. Rules: label arterial and collector arcs (cls 2 and 3) as the perimeter; take connected components of the
  remaining local graph (cells and arcs) as candidate superblocks; keep those of 250 to 600 m across (area test);
  mark interior arcs as filtered to through vehicles. Then (a) reclaim a share of the interior road area
  (the `street` field, tied to the existing street-conversion scalar) as green or plaza, (b) lower the
  interior's road share in `net land` and impervious calculations, and (c) re-route the road-graph and transit
  routing so through traffic uses the perimeter. The clean-slate `superblock` pattern in `streets.ts` already
  makes such blocks as geometry; this framework would apply the same logic to the repair of today's streets.
- **Missing data.** Traffic volumes, street widths and rights of way, on-street parking, bus lines that run on
  interior streets, emergency access and delivery constraints, building frontages. A first version can work from
  street class and length only.
- **Versus the seven steps.** Different logic: the seven steps are center- and distance-driven and treat the
  street network only as a distance metric and a source of `streetConversion` potential. Superblocks make the
  **street network structure** the primary plan, and reclaim space without necessarily adding floor area.
- **Best form.** A framework with its own overlay step; it composes with the seven steps rather than replacing
  them (see section 4).

### 2.3 Low-traffic neighborhoods and filtered permeability

- **Principles and problem.** Use modal filters (bollards, planters, gates) to block through motor traffic on
  residential streets while keeping them permeable to walking, cycling and (usually) buses and emergency
  vehicles. A lighter, cheaper, faster cousin of the superblock, used widely in the UK, the Netherlands and
  Canada.
- **Sources.** Laverty, Goodman and Aldred (2021, *BMJ*); Aldred and Goodman (2020); Aldred and Goodman (2021);
  Laverty, Aldred and Goodman (2021); Goodman et al. (2021); Marshall and Garrick (2011) on how street network
  type relates to crash risk.
- **Evidence.** Moderate to strong for a policy of this kind: quasi-experimental studies of London's low-traffic
  neighborhoods compare treated and matched areas for car use, active travel and road injuries. The reported
  pattern is less car use and more walking and cycling inside the areas, and fewer injuries inside without a
  matching rise on boundary roads; see the papers for exact estimates and their limits.
- **Spatial rules.** Same graph analysis as superblocks, with lighter cell-level change: for each cluster of
  local streets bounded by cls 2 and 3 arcs, place filters at points that remove through routes (cut the
  shortest through-path, keep every cell reachable on foot) and report the share of residents inside a low-traffic
  cell, the through-route length removed, and the added detour for cars. The walk distances do not change
  because the walk graph stays fully connected; only the vehicle graph changes.
- **Missing data.** As for superblocks; also which streets are bus routes.
- **Versus the seven steps and profiles.** Different. The "Bike supergrid" and "15-minute city" profiles change
  street *conversion* and center counts but do not model through traffic at all.
- **Best form.** Combine with superblocks as one **street-space framework** with two strengths (full
  superblock, filter-only). Treating them separately would duplicate nearly all the graph work.

### 2.4 Transit-oriented development (Calthorpe)

- **Principles and problem.** Concentrate growth in walkable mixed-use districts around rail and frequent-bus
  stations, with intensity falling off with distance from the station, and organize the region as a set of such
  centers connected by transit (Calthorpe and Fulton 2001).
- **Sources.** Calthorpe and Fulton (2001); Cervero et al. (2004), TCRP Report 102; Ewing and Cervero (2010), a
  meta-analysis of how density, diversity, design, destination access and distance to transit relate to travel;
  Cervero and Kockelman (1997); Chapple and Loukaitou-Sideris (2019) on displacement near stations.
- **Evidence.** Strong that density, diversity, design and distance to transit are associated with less
  driving; elasticities are small individually and larger in combination (Ewing and Cervero 2010). Whether TOD
  causes change, or reflects who chooses to live near stations, is debated (self-selection).
- **Spatial rules.** Already largely present: Step 4 plus the transit-corridor and transit-first profiles
  (Step 5 forces T4 within `220 x transit` meters of a bus stop; the model reports transit-supportive centers at
  15 homes per acre). A fuller TOD framework would put the transit network *first* (stations before centers),
  grade intensity by station catchment (400 m walk and 800 m bike), and reserve a share of the new homes for
  affordability.
- **Missing data.** Rail and BRT stations, frequency (the app has distance to a bus stop only), and an
  affordable-housing rule base.
- **Versus the seven steps.** A reordering and a stronger weighting of Step 4, not new logic. In the manual, the
  regional centers are expected to sit on the transit network.
- **Best form.** A profile (exists) plus a "stations first" option in Step 3; not a separate framework.

### 2.5 The 15-minute city (Moreno) as a full framework

- **Principles and problem.** Everyone should reach six social functions (living, working, commerce, health care,
  education, entertainment) within a 15-minute walk or ride (Moreno et al. 2021). It addresses car dependence and
  uneven access, and was popularized by the Paris mayoral program.
- **Sources.** Moreno et al. (2021); Allam et al. (2022); Bruno et al. (2024), a measurement framework in
  *Nature Cities* that scores access to each category and its inclusivity across cities.
- **Evidence.** Moderate and mostly descriptive: access measurement studies and early Paris reports. Causal
  evidence on behavior change is thin.
- **Spatial rules.** A target-driven layer: for each cell, compute walk time on the street graph to the nearest
  instance of each of six amenity categories; the plan places or upgrades centers (and sets their mix of uses)
  so that the share of residents with all six within 15 minutes is maximized under a land budget. The existing
  *Bike supergrid* and *15-minute city* profiles already approximate this with many neighborhood centers and
  reconnected streets, and `centerMix.ts` gives a tier mix.
- **Missing data.** Amenities by category (OpenStreetMap supplies them; the pipeline keeps one `poi` score now),
  and travel times by mode on the real network (the walk graph exists; bike and transit travel times do not).
- **Versus the seven steps.** The seven steps *place* centers by activity and terrain, then zone by distance;
  a 15-minute framework would *start from the access deficit* and add or reshape centers to remove it. That is a
  real difference, but the output lands in the same objects (centers, zones).
- **Best form.** A new first step ("access-led siting") or an upgraded profile plus an access metric. It needs
  the amenity data work whatever form is chosen.

### 2.6 Strong Towns and incremental development

- **Principles and problem.** Cities should grow by small, incremental steps ("the next increment of
  intensity") that existing neighborhoods can absorb, and judge land by **fiscal productivity per acre**: tax
  revenue against the lifetime cost of the streets, pipes and services needed. Suburban growth is seen as a
  deferred-maintenance Ponzi scheme (Marohn 2019).
- **Sources.** Marohn (2019); Carruthers and Ulfarsson (2003), who find that sprawl raises per-capita costs of
  some public services; Hortas-Rico and Solé-Ollé (2010), who find the same pattern for Spanish municipalities;
  Parolek (2020) on missing-middle housing.
- **Evidence.** Moderate for the cost link (two cross-section studies in different countries, with the caveat that
  they are observational and some services show economies); thin for the broader program, which is advocacy.
- **Spatial rules.** Value per acre is not in the data. A proxy: lifetime infrastructure liability per cell from
  road length and network extent (the `street` and `road` fields, walk-graph length) against floor area and
  residents; rank cells by liability per resident; direct growth to cells with the lowest marginal liability,
  allow only the next zoning increment (T3 to T4, T4 to T5) per cell, and report a service-cost index.
- **Missing data.** Assessed value and tax revenue by parcel, utility lengths and age, and maintenance cost
  parameters; without them the framework would measure road length per resident only.
- **Versus the seven steps and profiles.** The *Missing middle* profile already caps heights and spreads growth.
  The distinct piece is the fiscal criterion and the one-step-at-a-time rule.
- **Best form.** A metric overlay (infrastructure cost per resident) and one profile; a full framework needs
  parcel finance data the app lacks.

### 2.7 Lean urbanism and tactical urbanism

- **Principles and problem.** Make "small" possible: cheap, fast, temporary or pre-permitted interventions
  (pop-up bike lanes, plazas, parklets, "pink zones" with simplified permitting) that test ideas and lower the
  barrier for small builders and entrepreneurs (Lydon and Garcia 2015; Project for Lean Urbanism, n.d.).
- **Sources.** Lydon and Garcia (2015); Silva (2016); Finn (2014); Project for Lean Urbanism (n.d.).
- **Evidence.** Thin. The peer-reviewed literature is mostly conceptual or case-based, and reviews raise questions
  about who benefits and about the transition from temporary to permanent.
- **Spatial rules.** The model has no time dimension for it to act on. A rule set could mark low-cost
  conversions (parking lots to plazas, a lane to a bike lane, a vacant lot to a pocket park) and score them by
  cost, but the app has no cost model and no phasing.
- **Missing data.** Costs, phasing, permitting zones.
- **Versus the seven steps.** Different in *process*, not in end-state spatial logic.
- **Best form.** Not a framework. At most a "first-year actions" list in the results, or a docs page.

### 2.8 Sponge city and blue-green infrastructure

- **Principles and problem.** Manage rainfall where it falls, with permeable surfaces, bioswales, rain gardens,
  detention and retention, daylighted creeks and flood-tolerant open space, so that the city absorbs, stores,
  cleans and slows water rather than piping it away. China's national Sponge City program (from 2014), Copenhagen's
  Cloudburst Management Plan (City of Copenhagen 2012), and the "LID, SuDS, WSUD" family of approaches
  (Fletcher et al. 2015) are the main sources.
- **Sources.** Chan et al. (2018); Nguyen et al. (2019); Fletcher et al. (2015); City of Copenhagen (2012);
  Ahern (2011), on "safe-to-fail" design.
- **Evidence.** Moderate. Reviews of China's pilot cities document design capture ratios and runoff reductions
  at project scale, alongside reports of uneven performance, funding and monitoring gaps (Chan et al. 2018;
  Nguyen et al. 2019). Copenhagen's plan is a design standard (surface flooding no more than 10 cm once in
  100 years outside designated flood areas) and a cost-benefit case, not yet a long record of outcomes.
- **Spatial rules.** A water-led plan: route flow over the heightmap and the `ditch` and `d_stream` fields to
  find drainage lines and low points; designate blue-green corridors and storage zones **before** centers; convert
  parking and road share (the `parking` and `street` fields) along them to swales and detention; cap
  `impervious` per cell; steer new floor area away from flow paths and low points; report the runoff coefficient,
  storage volume and residents with pluvial exposure. The app's mitigation step (detention basins, stream
  restoration, levees, fill) already prices some of these as one-measure fixes.
- **Missing data.** Soils and infiltration (SSURGO), design storms (NOAA Atlas 14), imperviousness raster (NLCD),
  storm sewer maps, pluvial flood maps. A first version can derive flow paths from the DEM alone.
- **Versus the seven steps.** Different. In the manual, water is an exclusion (Step 2 penalties) or a retreat
  trigger (Step 6). Here water is the **primary structure** that centers and zones are fitted around.
- **Best form.** A framework with an overlay step (blue-green network first), reusing Step 6 mitigation as the
  detention library.

### 2.9 Landscape urbanism and ecological urbanism

- **Principles and problem.** Treat landscape, not buildings, as the basic unit of city making: a continuous
  ecological infrastructure of watersheds, habitat and open space with urban uses fitted in (McHarg's overlay
  method; Waldheim 2006; Steiner 2011; Ahern 2013).
- **Sources.** Waldheim (2006); Steiner (2011); Ahern (2011, 2013).
- **Evidence.** Thin on outcomes; strong as a design tradition. The sources are mostly theory and projects.
- **Spatial rules.** Largely the Step 2 weights and the *Green weave* profile already (creek and lake setbacks,
  hilltop and slope penalties, view parks). A fuller version would add habitat connectivity (corridor width and
  patch size from `open`, `park`, `farm`, `water`) as a constraint.
- **Missing data.** Habitat and land-cover classes, species ranges.
- **Versus the seven steps.** Overlaps with Step 2 and with sponge city. Sponge city is the more operational,
  better-evidenced form of the same idea for this app.
- **Best form.** A profile and a connectivity metric; absorb into 2.8.

### 2.10 Doughnut economics city portraits

- **Principles and problem.** Cities should meet residents' needs (the social foundation) without overshooting
  ecological limits (the ceiling): "a safe and just space" (Raworth 2017; Rockström et al. 2009; O'Neill et al.
  2018; Fanning et al. 2021). The *City Portraits* method scales this to a city across local and global social and
  ecological lenses (DEAL 2020).
- **Sources.** Raworth (2017); O'Neill et al. (2018); Fanning et al. (2021); Doughnut Economics Action Lab (2020).
- **Evidence.** Thin at city scale; the national-scale studies are peer reviewed.
- **Spatial rules.** It is a set of constraints and indicators, not a spatial method. The app's metrics could be
  arranged as a dashboard (floor: access to transit, green space and walkable amenity; ceiling: impervious share,
  developed hectares, hazard exposure), and a plan could be required to stay inside thresholds.
- **Missing data.** Most social-floor measures (income, housing cost burden, health) and consumption-based
  footprints.
- **Versus the seven steps.** Orthogonal: a way to judge plans, not to make them.
- **Best form.** A results view, not a framework.

### 2.11 Planned shrinkage and right-sizing

- **Principles and problem.** Cities that lost population cannot maintain infrastructure for their peak
  footprint. Right-sizing concentrates remaining residents, decommissions services in the thinnest areas, and puts
  vacated land to green, stormwater or productive use (Schilling and Logan 2008; Hollander and Németh 2011;
  Wiechmann and Pallagst 2012). Detroit Future City (2012) is the largest US plan: it sorts neighborhoods into
  typologies (for example, areas to stabilize and areas to transform into "productive landscapes") under the
  idea that "every neighborhood has a future, just not the same future".
- **Sources.** Schilling and Logan (2008); Hollander and Németh (2011); Wiechmann and Pallagst (2012); Detroit
  Future City (2012); Branas et al. (2018); South et al. (2018).
- **Evidence.** Moderate for the greening component: a citywide cluster randomized trial in Philadelphia found
  that low-cost remediation of vacant lots reduced gun violence, crime and fear, with the largest effects in
  neighborhoods below the poverty line (Branas et al. 2018); a related trial found improved mental health
  (South et al. 2018). Evidence on the full program (service withdrawal, relocation) is thin and contested
  because of fairness concerns (Hollander and Németh 2011).
- **Spatial rules.** Pairs with the decline provocation in #121 and uses machinery that already exists:
  consolidation (#116) moves residents from outlying low-density cells into centers; the model already empties
  cells, flags removed buildings, and turns lots into open space. Right-sizing adds the *selection rule* and the
  *land use of what is freed*: rank cells by a distress score (low population density, low floor area per cell,
  vacant or high-parking domain, long street length per resident), mark the lowest tier "transform", direct freed
  lots to green space, stormwater storage, or managed landscape, and report street length and service area
  decommissioned.
- **Missing data.** Vacancy and tax delinquency by parcel, population change over time (Census tract time series
  would do), housing condition, utility networks. A first version can use `pop0`, building coverage and the
  vacant domain.
- **Versus the seven steps and profiles.** Different in direction. Every step and profile assumes net growth;
  this is subtraction with a rule for where.
- **Best form.** A framework whose engine reuses consolidation and retreat; it supplies the "decline" model for
  #121 with a principled rule.

### 2.12 Managed retreat and climate adaptation beyond the current hazard steps

- **Principles and problem.** Move people and buildings out of places where risk will become unmanageable,
  voluntarily and with compensation, and use adaptation pathways to decide when (Hino et al. 2017; Siders et al.
  2019a; Siders 2019b; Mach et al. 2019; Haasnoot et al. 2013). The Dutch *Room for the River* program is the
  best-known case (Rijke et al. 2012).
- **Sources.** Hino et al. (2017); Siders et al. (2019a); Siders (2019b); Mach et al. (2019); Haasnoot et al.
  (2013); Rijke et al. (2012).
- **Evidence.** Moderate: US buyouts are studied (Mach et al. 2019 study voluntary buyouts of flood-prone properties and what drives participation); the Dutch case is documented as a planning process (Rijke et al. 2012).
- **Spatial rules.** Already in the app (Step 6, the *Safe ground* profile, #117, flood mitigation). Additions
  could be sea-level rise or future flood scenarios, and pathway timing.
- **Missing data.** Future hazard projections, parcel values, buyout program rules.
- **Versus the seven steps.** An extension of Step 6.
- **Best form.** Improve Step 6 (future hazard overlays); not a separate framework.

### 2.13 Community land trusts and anti-displacement planning

- **Principles and problem.** Take land out of the speculative market (a nonprofit holds the land, residents own
  or rent the buildings with resale limits), and plan with displacement risk as a constraint on where new
  investment goes (Davis 2010; Zuk et al. 2017; Chapple and Loukaitou-Sideris 2019).
- **Sources.** Davis (2010); Thaden and Rosenberg (2010); Zuk et al. (2017); Chapple and Loukaitou-Sideris
  (2019); Freeman (2005).
- **Evidence.** Moderate. CLT mortgages show far lower delinquency and foreclosure than market loans in a
  42-CLT sample (about 0.56% foreclosing; prime market loans were 4.3 times more likely to be seriously
  delinquent), though the comparison groups differ (Thaden and Rosenberg 2010). Displacement is
  contested empirically (Freeman 2005 found little evidence of elevated displacement in gentrifying neighborhoods; later reviews
  find risk where investment is concentrated near transit; see Zuk et al. 2017).
- **Spatial rules.** Needs tenure, rent, income and displacement-risk data. As a spatial rule: mark
  displacement-vulnerable cells and cap or condition new intensity there; require a share of new homes to be
  permanently affordable.
- **Missing data.** All of it (tenure, rent, income, ownership); Census tract ACS data would be the first source
  and has no 100 m resolution.
- **Versus the seven steps.** Orthogonal: social and fiscal, not spatial.
- **Best form.** Not now. A later overlay if tract-level ACS data enters the pipeline.

### 2.14 Form-based codes and the SmartCode transect

- **Principles and problem.** Regulate the physical form of buildings and streets by transect zone (T1 to T6),
  not by use, so that code produces the intended places (Duany and Talen 2002; Talen 2009, 2013; Parolek et al.
  2008). The SmartCode (version 9.2) is the open model.
- **Sources.** Duany and Talen (2002); Talen (2009); Talen (2013); Parolek et al. (2008); Duany and Sorlien (2008).
- **Evidence.** Moderate and mostly qualitative: Talen (2013) argues form-based codes are better than
  conventional zoning at limiting sprawl, on the basis of code content analysis.
- **Spatial rules.** City Morph's zones and sectors *are* the SmartCode transect (T1 to T6, O-1 to SD). The seven
  steps end by assembling the sector map. A code-driven approach would be the same output reached from a code
  rather than from a plan.
- **Missing data.** None.
- **Versus the seven steps.** Not different: Tachieva's method is the SmartCode's regional-scale companion.
- **Best form.** Already implemented. At most, export the zone assignments as a code table.

### 2.15 Added: parking reform and parking-lot retrofit

- **Why added.** The app already has a `parking` share per cell, and surface parking is the most abundant
  repairable land in car-oriented cities. Parking policy is a distinct, well-evidenced lever the issue's list does
  not name (Shoup's work, and minimum-parking-requirement reforms).
- **Principles and problem.** Free, mandated parking raises housing costs, spreads destinations and wastes land;
  remove minimums, price curb space, and redevelop surplus parking (Shoup 2005; Gabbe et al. 2020).
- **Sources.** Shoup (2005); Gabbe et al. (2020), on residential minimum parking requirements in Seattle;
  Gabbe and Pierce (2016), on bundled parking and rents.
- **Evidence.** Moderate. Gabbe et al. (2020) study Seattle's removal of residential minimums, using building and
  permit data; Gabbe and Pierce (2016) estimate the cost of bundled parking on rents in the San Francisco
  Bay Area metropolitan region.
- **Spatial rules.** Direct: convert a share of each cell's `parking` to buildable land (a "parking-lot
  redevelopment" potential) and to stormwater or green space; remove the parking minimum from capacity by
  changing the residential area per unit; report parking land recovered.
- **Missing data.** Parking counts (the field is area only), and curb parking.
- **Versus the seven steps.** Partly present: the suitability formula already adds 0.5 times the parking share
  to a cell's repair potential, and Step 5 builds on those cells.
- **Best form.** A single slider or profile setting inside the existing steps. It is cheap, and should ride along
  with the first shortlisted framework, not stand alone.

## 3. Phase 2: comparison

Scores run 1 (poor) to 5 (best) on each criterion. For cost, 5 means cheapest. The sum is a rough guide; the
shortlist also weighs how different the frameworks are from each other and from what exists.

| # | Candidate | Fit with data and model | Distinct from the seven steps and profiles | Evidence base | Implementation cost | Sum |
|---|---|---|---|---|---|---|
| 1 | Retrofitting Suburbia | 5 | 2 | 2 | 4 | 13 |
| 2 | Superblocks | 4 | 5 | 3 | 3 | 15 |
| 3 | Low-traffic neighborhoods | 4 | 4 | 4 | 4 | 16 |
| 4 | Transit-oriented development | 5 | 2 | 4 | 4 | 15 |
| 5 | 15-minute city (full framework) | 4 | 3 | 3 | 3 | 13 |
| 6 | Strong Towns, incremental | 3 | 4 | 3 | 2 | 12 |
| 7 | Lean and tactical urbanism | 2 | 2 | 2 | 3 | 9 |
| 8 | Sponge city, blue-green | 4 | 4 | 3 | 3 | 14 |
| 9 | Landscape and ecological urbanism | 3 | 2 | 2 | 3 | 10 |
| 10 | Doughnut city portraits | 2 | 3 | 2 | 2 | 9 |
| 11 | Planned shrinkage, right-sizing | 4 | 5 | 3 | 3 | 15 |
| 12 | Managed retreat, adaptation | 5 | 1 | 4 | 4 | 14 |
| 13 | Community land trusts, anti-displacement | 1 | 3 | 3 | 1 | 8 |
| 14 | Form-based codes (transect) | 4 | 1 | 3 | 5 | 13 |
| 15 | Parking reform (added) | 5 | 3 | 3 | 5 | 16 |

Notes on the scores:

- **Fit** rewards candidates whose rules can run on fields and graphs the app has today. Superblocks and LTNs
  need only street class and graph structure; right-sizing needs `pop0`, building coverage and the domains;
  sponge city needs the DEM-derived flow and the existing mitigation machinery. Community land trusts and Strong
  Towns' fiscal core need parcel and tenure data the app lacks.
- **Distinct** penalizes candidates already inside the seven steps (TOD, retreat, form-based codes, Retrofitting
  Suburbia) and rewards those that change what drives the plan: the street network (2, 3), water (8), or
  shrinking (11).
- **Evidence** rewards peer-reviewed outcome studies. LTNs (quasi-experimental evaluations in London), TOD (a large
  literature), and parking reform score best; landscape urbanism, tactical urbanism and doughnut portraits score
  lowest because the sources are mostly theory or case studies.
- **Cost** rewards a small change to `model.ts` and the pipeline. Parking and form-based codes are almost free;
  anything that needs parcel data or time is expensive.

Merge 2 and 3 into one candidate (**Street-space framework: superblocks and low-traffic neighborhoods**), since they
share the graph analysis and differ in degree. The merged candidate scores 4, 5, 4, 3 (16).

## 4. Recommendation

### 4.1 Shortlist

1. **Street-space framework: superblocks and low-traffic neighborhoods** (candidates 2 and 3). The graph data
   and the clean-slate `superblock` geometry already exist; the framework changes the plan's logic from
   "centers and distance" to "street-network structure"; the evidence (Barcelona evaluations, London quasi-experiments)
   is the best of the distinct candidates.
2. **Water-led framework: sponge city and blue-green infrastructure** (candidate 8). Turns water from an
   exclusion into the plan's primary structure; runs on DEM-derived flow plus fields the app has (`ditch`,
   `parking`, `street`, impervious share); reuses the Step 6 mitigation library (detention, stream restoration).
   It also absorbs landscape urbanism (candidate 9).
3. **Right-sizing framework** (candidate 11). The only candidate where the plan *subtracts*; it needs the
   decline logic of #121 anyway and can reuse consolidation, retreat and the removed-building flags, so most of
   the engine exists; the greening component has randomized-trial evidence.

Why not the top scorers: 3 and 15 as stand-alone rows are folded into the shortlist or ride along (parking
reform is a cheap setting best added with framework 1 or 2); TOD (4), managed retreat (12), form-based codes (14)
and Retrofitting Suburbia (1) are already inside the seven steps and are better served by polish (a stations-first
option in Step 3, future-hazard overlays in Step 6, a typology label layer) than by a framework selector. The
15-minute city (5) is a strong **fourth** pick if the amenity data work is wanted: it is the best-known
alternative and sits close to an existing profile, but its main cost is the new amenity-category data, and its
output lands in the same objects as the seven steps.

### 4.2 How each would surface

All three share one mechanism. A new top-level setting `framework` (default `'tachieva'`) sits next to the
profile cards and the plan selector (Repair, Clean slate, Growth). `'tachieva'` runs today's seven steps, with
every number identical. Each other framework value runs the seven steps *plus* its own overlay step, and its
own defaults for the existing profile scalars, so a framework can be thought of as a **named overlay on the
seven-step pipeline** and not a second pipeline. This keeps the clean-slate, growth, transit and metrics code
shared, avoids forking `model.ts`, and keeps profiles meaningful (a profile still sets the scalars; the framework
adds a layer on top).

**A. Street-space framework**

- *Model.* A new pre-step between 1 and 3, `streetCells(d, walkGraph)`, labels perimeter and interior arcs and
  yields superblock cells and filter points. Changes: Step 1 adds a *superblock interior* flag; Step 5's
  capacity uses a reduced road share inside reclaimed cells (`net land` gains the reclaimed street area as green
  or plaza); suitability gains a small bonus for cells inside a calm cell (access to a quiet street); Step 4
  routing in `transport.ts` and `thoroughfare.ts` penalizes filtered arcs for vehicle lines (buses stay allowed
  by default). New pipeline data: street width and traffic where available (OpenStreetMap `lanes`, `maxspeed`,
  `oneway`); an AADT layer would be optional.
- *Settings.* `framework.street = { mode: 'off'|'filters'|'superblocks', cellSize: 250..600 m, reclaim: 0..1 }`.
- *UI.* A framework card with three controls (mode, cell size, reclaim share) at Intermediate and Advanced; a
  map layer *Street space* (perimeter, calm interior, filters, reclaimed land); metrics: share of residents in a
  calm cell, interior street area reclaimed (ha), through-route length removed, added detour on perimeter
  roads. Beginner sees the framework card only as a switch.
- *Tours.* One extra tour step, *A different plan*, at the framework card.

**B. Water-led framework**

- *Model.* A new Step 2b, `waterNetwork(d)`: flow accumulation on the DEM (`heightmap`, `slope`, `hand`,
  `ditch`) gives drainage lines and sinks; they become a blue-green corridor network with a width from a setting;
  the corridor cells get a high penalty (reserved open), and storage zones take detention. Changes: Step 2's
  `penalties` adds a *flow path* feature; Step 3 siting avoids corridors; Step 5 caps `impervious` per cell and
  converts a share of `parking` and `street` along the network to swales and detention; Step 6 mitigation's
  detention-basin logic is reused and reported. New metrics: runoff index, storage volume, pluvial exposure.
  Pipeline additions in priority order: NLCD imperviousness (replaces an estimate), SSURGO soils, NOAA rainfall
  frequencies; none is needed for a first version.
- *Settings.* `framework.water = { corridorWidth: 20..120 m, capture: 0..1 (design storm share), depave: 0..1 }`.
- *UI.* A framework card; a map layer *Blue-green network*; the metrics panel gains a *Water* group. The *Green
  weave* and *Park city* profiles are natural pairings.

**C. Right-sizing framework**

- *Model.* A new Step 5b, `rightSize(d, ...)`, scores cells for distress and designates *stabilize*, *reinvent*
  and *transform* tiers (after Detroit Future City's logic). Changes: it supplies the *selection rule* for
  decline in #121 (which cells empty first), reuses `consolidate` and `managedRetreat` to move residents and
  flag removed buildings, and converts the freed lots to a chosen land use (green, stormwater, productive
  landscape). A new metric group reports street length and service area decommissioned and vacated land use.
  New pipeline data: tract-level population change and vacancy (ACS), if wanted.
- *Settings.* `framework.rightsize = { threshold: 0..1 (how much of the city is transformed), reuse: 'green'|'water'|'mixed' }`; it needs a negative target from #121 to be fully expressed, and without it works as consolidation with a rule.
- *UI.* Framework card; a change-map color for *transform* cells; a results note with residents moved, hectares
  freed, kilometers of street decommissioned.

### 4.3 Interactions

| Concern | A. Street space | B. Water-led | C. Right-sizing |
|---|---|---|---|
| **Clean-slate mode** | Use the existing `superblock` pattern in `streets.ts` as the street layout and size the filter cells to match; a clean slate has no existing street class to analyze, so use the layout's own hierarchy. | Run `waterNetwork` before the lattice of centers; corridors replace greenbelt as the first thing laid out. | Not applicable (nothing to shrink). Disable the card. |
| **Growth mode** | Apply to the grown street mesh after the growth model; cheap. | Apply before growth so the aggregation avoids corridors (a weight on the seed field, as for hazards). | Disable, or apply to the grown city's thinnest cells only. |
| **Three sliders (#116, #117, #121)** | Independent. Consolidation can be biased toward cells already inside calm cells. | Hazard-zone slider and pluvial exposure share the same cells; negative hazard provocation should include the flow-path penalty relaxation. | Tightly coupled: the *New residents* slider below zero (#121) is the trigger; the framework chooses which cells empty. Dispersal (negative consolidation) opposes it; state that in help text. |
| **Building forms (#119, #120)** | Reclaimed street area becomes frontage; block redevelopment (#119) should respect superblock perimeters. | Detention and swale area is a form category under #120; block redevelopment avoids corridor cells. | Block-scale demolition and reuse (#119) and the form of reused land (#120) are the key outputs. |
| **Transit models** | Transit generators avoid filtered arcs and favor the perimeter. | Routing cost already stretches by water and hazard penalty; add corridor cost. | Network is regenerated for the smaller footprint; the generators already read the plan's homes and jobs. |
| **Levels and tours** | Card at Beginner as a switch; controls at Intermediate and above; one new tour step. | Same. | Same; card hidden until #121 ships. |
| **Share links** | New keys under `fw`, one `SETTINGS` row per setting; default values omitted so existing links are unchanged. | Same. | Same. |
| **Sensitivity inventory** | New settings appear in `inventory.ts` with ranges; the test that checks `ui/controls.ts` forces the update. Run OAT on `framework` once to say whether it dominates. | Same. | Same. |
| **Defaults** | `framework = 'tachieva'`; every new setting at its off value; a test asserts bit-identical results to today for three cities. | Same. | Same. |

### 4.4 Cross-cutting design choices to decide

1. **Framework as overlay, not fork.** Recommended above. The alternative, one `model.ts` per framework, would
   triple maintenance and break the comparison of plans.
2. **One framework at a time or stackable.** Start with one-at-a-time (a selector), and note that A and B stack
   cleanly in the model (street space and water use different fields). A later version can offer both.
3. **Profiles under a framework.** Profiles remain the scalars and center counts; a framework changes which
   layers run. The profile cards stay as they are.
4. **Per-framework metrics.** The existing metrics panel stays, and each framework adds a group of its own.
5. **Documentation.** Each implemented framework adds a page under `docs/concepts/`, as the issue requires.

## 5. Risks and limits

- Evidence for superblock outcomes comes from a small number of studies, with traffic displacement, equity and
  perception concerns noted by the evaluators themselves (Pérez et al. 2025). The app should report displaced
  traffic next to the benefits.
- The water-led framework without soil and rainfall data is a drainage-line and area-share model, not a hydrologic
  one; documentation must say so.
- Right-sizing is politically and ethically loaded. The fairness critique is in the literature (Hollander and
  Németh 2011). Present it as a what-if with the people moved and their destinations visible, as the other
  provocations of #121 do.
- Time is absent from the model: tactical urbanism, community land trusts and pathway planning all depend on
  sequence.
- Citations not independently verified are marked in section 6.

## 6. References

Every item below was checked against Crossref (DOI), a publisher page, or a library catalog, unless marked
"(unverified)".

**Plans and primary books**

- ASPB (Agència de Salut Pública de Barcelona) (2021). *Salut als Carrers: results report, Superblocks.*
  https://www.aspb.cat/wp-content/uploads/2021/10/English-ASPB_salut-carrers-resultsreport-Superblocks.pdf
- Calthorpe, P., and Fulton, W. (2001). *The Regional City: Planning for the End of Sprawl.* Island Press.
  ISBN 9781559637831. https://doi.org/10.2307/jj.41003550 (reprint record)
- City of Copenhagen (2012). *Cloudburst Management Plan 2012.* Hosted by the European Climate Adaptation
  Platform. https://climate-adapt.eea.europa.eu/en/metadata/case-studies/the-economics-of-managing-heavy-rains-and-stormwater-in-copenhagen-2013-the-cloudburst-management-plan
- Davis, J. E., ed. (2010). *The Community Land Trust Reader.* Lincoln Institute of Land Policy. ISBN
  9781558442054.
- Detroit Future City (2012). *Detroit Strategic Framework Plan* (2nd ed.). Detroit Works Project / Detroit
  Future City. https://detroitfuturecity.com/wp-content/uploads/2014/12/DFC_Full_2nd.pdf
- Doughnut Economics Action Lab, Biomimicry 3.8, C40 Cities, and Circle Economy (2020). *Creating City Portraits:
  A Methodological Guide from the Thriving Cities Initiative.* https://doughnuteconomics.org/tools/14 (the
  Action Lab marks this version as superseded by its 2022 *Doughnut Unrolled* tools)
- Duany, A., and Sorlien, S. (2008). *SmartCode Version 9.2.* Center for Applied Transect Studies (Duany Plater-Zyberk
  and Company). https://transect.org (the model code is free to download; version and author list per a bookseller
  listing and the transect.org site)
- Dunham-Jones, E., and Williamson, J. (2011). *Retrofitting Suburbia: Urban Design Solutions for Redesigning
  Suburbs* (updated ed.). Wiley. ISBN 9780470934326. (First edition 2009, ISBN 9780470041239.)
- Dunham-Jones, E., and Williamson, J. (2021). *Case Studies in Retrofitting Suburbia: Urban Design Strategies
  for Urgent Challenges.* Wiley. (Existence confirmed through a *Journal of Urban Affairs* book review,
  https://doi.org/10.1080/07352166.2022.2069435; ISBN not checked.)
- Lydon, M., and Garcia, A. (2015). *Tactical Urbanism: Short-term Action for Long-term Change.* Island Press.
  https://doi.org/10.5822/978-1-61091-567-0
- Marohn, C. L., Jr. (2019). *Strong Towns: A Bottom-Up Revolution to Rebuild American Prosperity.* Wiley. ISBN
  9781119565154.
- Parolek, D. G. (2020). *Missing Middle Housing.* Island Press. ISBN 9781642830552.
- Parolek, D. G., Parolek, K., and Crawford, P. C. (2008). *Form-Based Codes: A Guide for Planners, Urban
  Designers, Municipalities, and Developers.* Wiley. (Existence confirmed through the *Journal of the American
  Planning Association* review, https://doi.org/10.1080/01944360802540224.)
- Project for Lean Urbanism (n.d.). *What we do.* https://leanurbanism.org/what-we-do/
- Raworth, K. (2017). *Doughnut Economics: Seven Ways to Think Like a 21st-Century Economist.* Random House
  Business. ISBN 9781847941381.
- Shoup, D. C. (2005). *The High Cost of Free Parking.* Planners Press, American Planning Association.
  (Taylor and Francis reissue 2021, https://doi.org/10.4324/9781351179539)
- Tachieva, G. (2010). *Sprawl Repair Manual.* Island Press. ISBN-10 1597267317 (Open Library record).
- Thaden, E., and Rosenberg, G. (2010). *Outperforming the Market: Delinquency and Foreclosure Rates in
  Community Land Trusts.* Lincoln Institute of Land Policy Working Paper (a short version is in *Land Lines*,
  October 2010). https://www.lincolninst.edu/publications/working-papers/outperforming-market
- Cervero, R., Ferrell, C., and Murphy, S. (2004). *Transit-Oriented Development in the United States:
  Experiences, Challenges, and Prospects.* TCRP Report 102, Transportation Research Board.
  https://nap.nationalacademies.org/catalog/23360 (the authors on the NAP catalog include Cervero, Murphy,
  Ferrell, Goguts and Tsai; check the catalog for the full list)
- Waldheim, C., ed. (2006). *The Landscape Urbanism Reader.* Princeton Architectural Press. ISBN 9781568984391.
- Dittmar, H., and Ohland, G., eds. (2004). *The New Transit Town: Best Practices in Transit-Oriented
  Development.* Island Press. (unverified: cited from memory, not checked against a catalog)

**Peer-reviewed**

- Ahern, J. (2011). From fail-safe to safe-to-fail: Sustainability and resilience in the new urban world.
  *Landscape and Urban Planning* 100(4), 341-343. https://doi.org/10.1016/j.landurbplan.2011.02.021
- Ahern, J. (2013). Urban landscape sustainability and resilience: the promise and challenges of integrating
  ecology with urban planning and design. *Landscape Ecology* 28(6), 1203-1212.
  https://doi.org/10.1007/s10980-012-9799-z
- Aldred, R., and Goodman, A. (2020). Low Traffic Neighbourhoods, Car Use, and Active Travel: Evidence from the
  People and Places survey of Outer London active travel interventions. *Findings.*
  https://doi.org/10.32866/001c.17128
- Aldred, R., and Goodman, A. (2021). The Impact of Low Traffic Neighbourhoods on Active Travel, Car Use, and
  Perceptions of Local Environment. *Findings.* https://doi.org/10.32866/001c.21390
- Allam, Z., Nieuwenhuijsen, M., Chabaud, D., and Moreno, C. (2022). The 15-minute city offers a new framework
  for sustainability, liveability, and health. *The Lancet Planetary Health* 6(3), e181-e183.
  https://doi.org/10.1016/S2542-5196(22)00014-6
- Branas, C. C., South, E., Kondo, M. C., Hohl, B. C., et al. (2018). Citywide cluster randomized trial to
  restore blighted vacant land and its effects on violence, crime, and fear. *PNAS* 115(12), 2946-2951.
  https://doi.org/10.1073/pnas.1718503115
- Bruno, M., Monteiro Melo, H. P., Campanelli, B., Loreto, V., et al. (2024). A universal framework for
  inclusive 15-minute cities. *Nature Cities* 1(10), 633-641. https://doi.org/10.1038/s44284-024-00119-4
- Carruthers, J. I., and Ulfarsson, G. F. (2003). Urban sprawl and the cost of public services. *Environment and
  Planning B* 30(4), 503-522. https://doi.org/10.1068/b12847
- Cervero, R., and Kockelman, K. (1997). Travel demand and the 3Ds: Density, diversity, and design.
  *Transportation Research Part D* 2(3), 199-219. https://doi.org/10.1016/S1361-9209(97)00009-6
- Chan, F. K. S., Griffiths, J. A., Higgitt, D., Xu, S., et al. (2018). "Sponge City" in China: A breakthrough of
  planning and flood risk management in the urban context. *Land Use Policy* 76, 772-778.
  https://doi.org/10.1016/j.landusepol.2018.03.005
- Chapple, K., and Loukaitou-Sideris, A. (2019). *Transit-Oriented Displacement or Community Dividends?*
  MIT Press. https://doi.org/10.7551/mitpress/11300.001.0001
- Duany, A., and Talen, E. (2002). Transect planning. *Journal of the American Planning Association* 68(3),
  245-266. https://doi.org/10.1080/01944360208976271
- Ewing, R., and Cervero, R. (2010). Travel and the built environment: A meta-analysis. *Journal of the American
  Planning Association* 76(3), 265-294. https://doi.org/10.1080/01944361003766766
- Fanning, A. L., O'Neill, D. W., Hickel, J., and Roux, N. (2021, issue 2022). The social shortfall and
  ecological overshoot of nations. *Nature Sustainability* 5(1), 26-36.
  https://doi.org/10.1038/s41893-021-00799-z
- Finn, D. (2014). DIY urbanism: implications for cities. *Journal of Urbanism* 7(4), 381-398.
  https://doi.org/10.1080/17549175.2014.891149
- Fletcher, T. D., Shuster, W., Hunt, W. F., Ashley, R., et al. (2015). SUDS, LID, BMPs, WSUD and more: the
  evolution and application of terminology surrounding urban drainage. *Urban Water Journal* 12(7), 525-542.
  https://doi.org/10.1080/1573062X.2014.916314
- Freeman, L. (2005). Displacement or succession? Residential mobility in gentrifying neighborhoods. *Urban
  Affairs Review* 40(4), 463-491. https://doi.org/10.1177/1078087404273341
- Gabbe, C. J., Pierce, G., and Clowers, G. (2020). Parking policy: The effects of residential minimum parking
  requirements in Seattle. *Land Use Policy* 91, 104053. https://doi.org/10.1016/j.landusepol.2019.104053
- Gabbe, C. J., and Pierce, G. (2016). Hidden costs and deadweight losses: Bundled parking and residential rents
  in the metropolitan San Francisco Bay Area. *Housing Policy Debate* 27(2), 217-229.
  https://doi.org/10.1080/10511482.2016.1205647
- Goodman, A., Furlong, J., Laverty, A. A., Thomas, A., et al. (2021). Impacts of 2020 Low Traffic
  Neighbourhoods in London on Road Traffic Injuries. *Findings.* https://doi.org/10.32866/001c.25633
- Haasnoot, M., Kwakkel, J. H., Walker, W. E., and ter Maat, J. (2013). Dynamic adaptive policy pathways: A
  method for crafting robust decisions for a deeply uncertain world. *Global Environmental Change* 23(2),
  485-498. https://doi.org/10.1016/j.gloenvcha.2012.12.006
- Hino, M., Field, C. B., and Mach, K. J. (2017). Managed retreat as a response to natural hazard risk. *Nature
  Climate Change* 7(5), 364-370. https://doi.org/10.1038/nclimate3252
- Hollander, J. B., and Németh, J. (2011). The bounds of smart decline: a foundational theory for planning
  shrinking cities. *Housing Policy Debate* 21(3), 349-367. https://doi.org/10.1080/10511482.2011.585164
- Hortas-Rico, M., and Solé-Ollé, A. (2010). Does urban sprawl increase the costs of providing local public
  services? Evidence from Spanish municipalities. *Urban Studies* 47(7), 1513-1540.
  https://doi.org/10.1177/0042098009353620
- Laverty, A. A., Aldred, R., and Goodman, A. (2021). The Impact of Introducing Low Traffic Neighbourhoods on Road
  Traffic Injuries. *Findings.* https://doi.org/10.32866/001c.18330
- Laverty, A. A., Goodman, A., and Aldred, R. (2021). Low traffic neighbourhoods and population health. *BMJ*
  372, n443. https://doi.org/10.1136/bmj.n443
- Mach, K. J., Kraan, C. M., Hino, M., Siders, A. R., et al. (2019). Managed retreat through voluntary buyouts of
  flood-prone properties. *Science Advances* 5(10), eaax8995. https://doi.org/10.1126/sciadv.aax8995
- Marshall, W. E., and Garrick, N. W. (2011). Does street network design affect traffic safety? *Accident
  Analysis and Prevention* 43(3), 769-781. https://doi.org/10.1016/j.aap.2010.10.024
- Moreno, C., Allam, Z., Chabaud, D., Gall, C., and Pratlong, F. (2021). Introducing the "15-Minute City":
  Sustainability, resilience and place identity in future post-pandemic cities. *Smart Cities* 4(1), 93-111.
  https://doi.org/10.3390/smartcities4010006
- Mueller, N., Rojas-Rueda, D., Khreis, H., Cirach, M., et al. (2020). Changing the urban design of cities for
  health: The superblock model. *Environment International* 134, 105132.
  https://doi.org/10.1016/j.envint.2019.105132
- Nguyen, T. T., Ngo, H. H., Guo, W., Wang, X. C., et al. (2019). Implementation of a specific urban water
  management: Sponge City. *Science of the Total Environment* 652, 147-162.
  https://doi.org/10.1016/j.scitotenv.2018.10.168
- Nieuwenhuijsen, M. J., and Khreis, H. (2016). Car free cities: Pathway to healthy urban living. *Environment
  International* 94, 251-262. https://doi.org/10.1016/j.envint.2016.05.032
- O'Neill, D. W., Fanning, A. L., Lamb, W. F., and Steinberger, J. K. (2018). A good life for all within planetary
  boundaries. *Nature Sustainability* 1(2), 88-95. https://doi.org/10.1038/s41893-018-0021-4
- Pérez, K., Palència, L., López, M. J., León-Gómez, B. B., et al. (2025). Environmental and health effects of the
  Barcelona superblocks. *BMC Public Health* 25, 634. https://doi.org/10.1186/s12889-025-21835-z
- Rijke, J., van Herk, S., Zevenbergen, C., and Ashley, R. (2012). Room for the River: delivering integrated
  river basin management in the Netherlands. *International Journal of River Basin Management* 10(4), 369-382.
  https://doi.org/10.1080/15715124.2012.739173
- Rockström, J., Steffen, W., Noone, K., Persson, A., et al. (2009). A safe operating space for humanity.
  *Nature* 461(7263), 472-475. https://doi.org/10.1038/461472a
- Rueda, S. (2018). Superblocks for the design of new cities and renovation of existing ones: Barcelona's case.
  In *Integrating Human Health into Urban and Transport Planning*, 135-153. Springer.
  https://doi.org/10.1007/978-3-319-74983-9_8
- Schilling, J., and Logan, J. (2008). Greening the Rust Belt: A green infrastructure model for right sizing
  America's shrinking cities. *Journal of the American Planning Association* 74(4), 451-466.
  https://doi.org/10.1080/01944360802354956
- Siders, A. R. (2019b). Managed retreat in the United States. *One Earth* 1(2), 216-225.
  https://doi.org/10.1016/j.oneear.2019.09.008
- Siders, A. R., Hino, M., and Mach, K. J. (2019a). The case for strategic and managed climate retreat.
  *Science* 365(6455), 761-763. https://doi.org/10.1126/science.aax8346
- Silva, P. (2016). Tactical urbanism: Towards an evolutionary cities' approach? *Environment and Planning B*
  43(6), 1040-1051. https://doi.org/10.1177/0265813516657340
- South, E. C., Hohl, B. C., Kondo, M. C., MacDonald, J. M., and Branas, C. C. (2018). Effect of greening
  vacant land on mental health of community-dwelling adults: A cluster randomized trial. *JAMA Network Open*
  1(3), e180298. https://doi.org/10.1001/jamanetworkopen.2018.0298
- Steiner, F. (2011). Landscape ecological urbanism: Origins and trajectories. *Landscape and Urban Planning*
  100(4), 333-337. https://doi.org/10.1016/j.landurbplan.2011.01.020
- Talen, E. (2009). Design by the rules: The historical underpinnings of form-based codes. *Journal of the
  American Planning Association* 75(2), 144-160. https://doi.org/10.1080/01944360802686662
- Talen, E. (2013). Zoning for and against sprawl: The case for form-based codes. *Journal of Urban Design*
  18(2), 175-200. https://doi.org/10.1080/13574809.2013.772883
- Wiechmann, T., and Pallagst, K. M. (2012). Urban shrinkage in Germany and the USA: A comparison of
  transformation patterns and local strategies. *International Journal of Urban and Regional Research* 36(2),
  261-280. https://doi.org/10.1111/j.1468-2427.2011.01095.x
- Zografos, C., Klause, K. A., Connolly, J. J. T., and Anguelovski, I. (2020). The everyday politics of urban
  transformational adaptation: Struggles for authority and the Barcelona superblock project. *Cities* 99,
  102613. https://doi.org/10.1016/j.cities.2020.102613
- Zuk, M., Bierbaum, A. H., Chapple, K., Gorska, K., and Loukaitou-Sideris, A. (2018). Gentrification,
  displacement, and the role of public investment. *Journal of Planning Literature* 33(1), 31-44.
  https://doi.org/10.1177/0885412217716439

Notes on this list. Dittmar and Ohland (2004) is marked unverified; it is not relied on for any claim. The
in-text "Zuk et al. 2017" is the 2018 issue of the journal article above (online 2017). Quantities cited in the
text (Sant Antoni NO2 and PM10; the CLT sample) come from the sources named; effect sizes for the London LTN
studies and the Philadelphia trials are described qualitatively because the abstracts could not be retrieved in
this session; read the papers for numbers before quoting them.

## Appendix: draft implementation issues (not filed)

Each draft keeps today's defaults identical, adds tests, and adds a docs page under `docs/concepts/`.

### Draft 1: Street-space framework (superblocks and low-traffic neighborhoods)

**Title:** Add a street-space framework: superblocks and low-traffic neighborhoods as an alternative to the seven steps

**Body:**

Follow-up to #122 (research report: `analysis/frameworks/REPORT.md`).

#### Today
- The plan follows the seven steps (`docs/concepts/seven-steps.md`). The street network is a distance metric for
  centers and a source of `streetConversion` potential; no step models through traffic, street hierarchy or
  reclaimed street space.
- A `superblock` street pattern exists in `web/src/sim/streets.ts`, used by the clean slate as geometry only.
- The walk graph carries a street class per arc (0 path, 1 local, 2 collector, 3 arterial) and a road graph
  exists for vehicles (#85).

#### Proposal
1. Add a top-level `framework` setting (default `'tachieva'`, today's behavior) next to the profile cards, with
   `'street-space'` as the first alternative. Define it as an overlay on the seven steps, not a fork.
2. New pre-step `streetCells(d, walkGraph)`: perimeter arcs are cls 2 and 3; connected components of the
   remaining local graph, 250 to 600 m across, are candidate calm cells; place modal filters that remove through
   routes while keeping every cell walkable.
3. Settings: `mode` (off, filters, superblocks), `cellSize`, `reclaim` (share of interior road area turned to
   green or plaza). Parking-lot redevelopment (a `parking` share converted to buildable or green land) rides along
   as one option.
4. Model changes: Step 1 gets an interior flag; Step 5 capacity and net land use the reclaimed area; suitability
   gets a small quiet-street bonus; vehicle-line routing in `transport.ts` and `thoroughfare.ts` avoids filtered
   arcs.
5. Metrics: share of residents in a calm cell, reclaimed hectares, through-route length removed, displaced
   traffic on perimeter roads (report it next to the benefits).
6. UI: a framework card (a switch at Beginner; mode, cell size and reclaim at Intermediate and above), a *Street
   space* map layer, one new tour step; add `framework.*` keys to `share.ts` with defaults omitted, and rows to the
   sensitivity inventory.
7. Interactions: reuse the clean-slate `superblock` pattern when the plan is a clean slate; apply after growth
   in growth mode; check beside #116, #117 and the provocations of #121 (#119 block redevelopment respects the
   perimeters).
8. Data to add if available: OpenStreetMap `lanes`, `maxspeed`, `oneway`, bus routes on local streets.

#### Done when
- `framework = 'tachieva'` gives bit-identical results to today on three cities (a test).
- The framework produces calm cells on at least Boulder, Tempe and Madison, with tests for: every cell stays
  walkable, perimeter and interior arcs are disjoint, reclaimed area never exceeds interior road area.
- Metrics, map layer, help text and a docs page `docs/concepts/street-space.md` exist; the settings reference is
  regenerated; the sensitivity inventory and share-link round trip pass.

### Draft 2: Water-led framework (sponge city and blue-green infrastructure)

**Title:** Add a water-led framework: a blue-green network as the first structure of the plan

**Body:**

Follow-up to #122 (research report: `analysis/frameworks/REPORT.md`).

#### Today
- Water is an exclusion in Step 2 (setbacks and floodplain penalties) and a retreat trigger in Step 6; flood
  mitigation (detention, stream restoration, levees, fill) is applied one measure at a time after the plan.
- No step finds drainage lines or low points, and impervious cover is a metric, not a design constraint.

#### Proposal
1. Add `'water-led'` to the `framework` setting introduced by the street-space issue (default `'tachieva'`).
2. New Step 2b `waterNetwork(d)`: flow accumulation on the DEM (`heightmap`, `slope`, `hand`, `ditch`) finds
   drainage lines and sinks; widen them into corridors; mark corridor cells reserved open and storage zones for
   detention.
3. Model changes: `penalties` gains a flow-path feature; Step 3 siting avoids corridors; Step 5 caps `impervious`
   per cell and converts a share of `parking` and `street` along the network to swales and detention; Step 6
   mitigation's detention logic is reused and reported.
4. Settings: `corridorWidth`, `capture` (design-storm share), `depave`.
5. Metrics: runoff index, storage volume, residents with pluvial exposure.
6. UI: framework card, *Blue-green network* map layer, a *Water* metrics group; pair with the *Green weave* and
   *Park city* profiles.
7. Interactions: in the clean slate, lay out the corridors before the center lattice; in growth, weight the seed
   field away from corridors; the hazard-zone provocation of #121 should also relax the flow-path penalty.
8. Optional data later: NLCD imperviousness, SSURGO soils, NOAA Atlas 14 rainfall frequencies, sewer maps. The
   first version works from the DEM and existing fields; the docs say it is not a hydrologic model.

#### Done when
- Defaults are bit-identical to today on three cities (a test).
- Corridors form connected networks to the outlet on Boulder, Tempe and Madison; tests cover: no new floor area
  inside corridors, impervious share falls as `depave` rises, and mitigation numbers stay consistent.
- Docs page `docs/concepts/water-led.md`, help text, settings reference, share-link keys and sensitivity
  inventory rows are in place.

### Draft 3: Right-sizing framework (planned shrinkage)

**Title:** Add a right-sizing framework: decide where a shrinking city empties and what the freed land becomes

**Body:**

Follow-up to #122 (research report: `analysis/frameworks/REPORT.md`) and companion to #121.

#### Today
- Every step and profile assumes net growth. Consolidation (#116) and retreat (#117) move residents toward
  centers or away from hazards; the model can already empty cells, flag removed buildings (#113) and turn lots
  into open space.
- #121 adds a negative *New residents to welcome* range but chooses where people leave by a simple rule.

#### Proposal
1. Add `'right-size'` to the `framework` setting (default `'tachieva'`).
2. New Step 5b `rightSize(d, ...)`: score each cell for distress (low population density, low floor area, vacant
   or high-parking domain, long street length per resident), designate *stabilize*, *reinvent* and *transform*
   tiers, and supply this as the selection rule for decline in #121. Reuse `consolidate` and `managedRetreat` to
   move residents and flag removed buildings.
3. Settings: `threshold` (the share of the city transformed) and `reuse` (green, water or mixed use of the freed
   lots). When #121 is in, pair with the negative target; without it, behave as consolidation with a rule.
4. Metrics: residents moved and where, hectares freed and their use, street length and service area
   decommissioned.
5. UI: framework card (hidden until #121 ships), a *Transform* color on the change map, a results note.
6. Interactions: disabled for the clean slate; growth mode only on the grown city's thinnest cells; coherent with
   #119 and #120 (the form of reused land); and it needs a clear fairness note in the help.
7. Data to add if wanted: tract-level population change and vacancy from the ACS.

#### Done when
- Defaults are bit-identical to today on three cities (a test).
- Tests: population is conserved (today plus change), the transform tier is the lowest-scoring cells, freed land
  is used as `reuse` says, and removed buildings are flagged.
- Docs page `docs/concepts/right-sizing.md` (including the fairness critique), settings reference, share keys and
  sensitivity inventory rows are in place.
