# Changelog

All notable changes to City Morph (formerly CivicMorph) are listed here, newest first. The app (`web/`) and the
pipeline (`pipeline/`) share one version number. City data is released separately under
`data-YYYY-MM-DD` tags (see the README). The format follows
[Keep a Changelog](https://keepachangelog.com/), and versions follow
[semantic versioning](https://semver.org/).

## [Unreleased]

### Internal
- **The model is split along its steps, and shared rules are written once** (#186). `model.ts` ran to 1,130 lines and shared copied rules with
  the clean slate and growth. Each step now has its own file, the numbers all plans use are in `standards.ts`, and one function measures
  the figures of all three plans. Zone rings, penalty limits, view parks, sectors, center density and grid distances each have one
  definition. Four settings that did nothing (the buffers of views, wildfire, nuisances and schools) are gone; older shared links still open.
  No result changes: 48,150 results over all 12 cities and three plans are identical, checked by the new `analysis/spec/fingerprint.ts`.
  This closes 20 of the audit's findings.

### Added
- **See where a result comes from** (#188). From Intermediate up, the **i** beside a figure lists the data it is measured from, the settings behind it that you
  changed, and every setting that can change it in the plan on the map. The map's hover card says why each spot has its zone, its use and its new floor area, in the
  reasons the model recorded as it decided. A setting that another one switches off is dimmed and says so. The legend and hover card mark what is only a drawing.
  New tests check that every control moves a setting the specification describes, that every figure can be traced, and that every "no effect" note is true.
- **A model specification and audit** (#185). `spec/` describes all 122 settings, 278 constants, 84 data fields, 108 outputs and 68 rules, and
  a new test fails when the code and the specification disagree. The docs gain a *Model specification*
  section with the rules, 39 decision trees, where each fixed number comes from, what each setting was measured to change, and a lookup that shows what
  anything depends on and affects. The audit lists 158 findings, 24 of them high, to be fixed in #186, #187 and #188. Nothing in the model changes.

### Fixed
- **Spreading out a growth plan takes more land, not more density** (#205). With the clustering slider moved, a grown city could end up with too little room for
  workplaces and then built 25% denser or more while open land was still free. It now keeps growing until everyone fits, and density rises only when the land it can
  reach runs out: checked in all 12 cities and all three growth models. In Ann Arbor at 60% spread out, that means 1,690 ha at the planned density. Nothing changes with the
  slider at *As today*.
- **The slide decks read more plainly, and an error about transit is corrected.** All three decks and their shared slides had an editing pass. Only the
  four-step transit method has a line budget; the decks said all three do. "Near a stop" now says whether it means today's bus stops or the new lines,
  and the limits slide now says that people in homes replaced by new buildings are not counted as moving. No figure changes.
- **The documentation, the slides and the app say the same thing** (#187). Every page was read against the code and the specification. 24 of the 39 decision trees
  described older behavior or left a case out, and are corrected. So are the pages: a clean slate and a grown city keep civic land, airports and seaports;
  the walking detour in a new city is the one its street pattern has (1.27 for the square grid, not 1.15); homes per acre divides by developed land; and two hazard sliders show from
  Intermediate. This closes the audit's last 14 findings.
- **One name for each idea** (#187). The ten presets are *scenarios* at every level (Intermediate and Advanced called them profiles; shared links still open). *Near frequent
  transit* is now *Near today's frequent transit*, since a new city's own lines never counted. The legend puts towers under mixed use, where the model draws them. The glossary gains 24 terms.
- **Street space says when it does nothing** (#188). In a clean slate or growth plan it acts only on the Superblocks street pattern; on any other, its switch
  looked live and changed nothing. A note under the card now says so.
- **The legend no longer runs off the top of a small window** when the map is zoomed in: it scrolls instead (#188).
- **Controls and figures say what they do** (#188). Removing or moving a center leaves the others where they were, and a move no longer deletes the center
  when 16 are already placed by hand. The map draws exactly the stops the model counts (Boulder's four-step network showed 73 for 59), travel time starts
  from a stop and not from the nearest point of a line, and short branches fold into the route they leave. Notes now say which of a new city's two
  sets of stops each figure uses, when storm storage has reached its limit, how much of the new floor is outside any node, how much land outlying moves open,
  and how many view parks were placed. The clustering slider is off while a repair builds out the zoning, where it does nothing. Help for jobs, sectors, wildfire,
  civic land and the levels matches the model.
- **Cities built in the browser follow the same rules as the prebuilt ones** (#188). Outlines of multipolygons never arrived, so a browser-built
  Boulder lost 58% of its open land, which then took new homes, and 8% of its jobs. Untagged houses held 23% more residents than in the pipeline, untagged apartment
  buildings 50% more, and `building=residential` more than twice as many. Shallow flood zones and land behind levees counted as safe. Town halls, libraries,
  government offices and military land were not kept. All of this now matches the pipeline, and tests compare the two sets of rules. Boulder built both ways
  agrees within 6% in every total compared but residents, which need the Census. **A city already saved in your browser keeps its old data: remove it and build it again.**
- **Ditches count in the water-led overlay** (#188). A mapped canal or ditch had to cover a quarter of a cell, which almost none does. Now one that crosses
  about half of a cell counts, as the page always said. With the overlay on, drainage lines grow in 8 of the 12 cities (Boulder 54 to 61 km, Baton Rouge 93 to 119 km).
- **A full pipeline build counts dentists, food halls and arts centers** (#188), as the add-on step and the browser do.
- **The buildings you see when you zoom in follow the plan** (#188). In sprawl repair, homes on commercial land were drawn as offices and
  shops (91% of new homes in Tempe). In new cities, buildings had the wrong use for half to nine tenths of the floor area, and the amount
  drawn ran from 72% to 194% of the plan's. Towers and some other buildings stood above the height limit or in view corridors.
  Now each building takes its use from the homes and workplaces the plan puts on its block, all three plans draw 82% to 103% of their floor
  area in all 12 cities however much new building is gathered, and no building passes the height limit or the plan's view limits, or stands on a street.
  This is a drawing: no homes, jobs or other results change. It closes eight of the audit's findings.
- **The model is cleaned up: what changed overall** (#186). The entries below give each cause, measured when it was fixed. This is the total
  in Boulder at the defaults, before → after (growth is one run). Totals of residents and homes do not move in any plan, except 0.7% fewer homes in new cities.

  | | Today | Sprawl repair | Clean slate | Growth |
  |---|---|---|---|---|
  | Developed land (ha) | 4,339 → 4,259 | 4,339 → 4,247 | 2,559 → 2,697 | 1,823 → 2,424 |
  | Homes per acre | 3.7 → 4.5 | 4.6 → 5.6 | 10.0 → 9.4 | 14.1 → 10.5 |
  | Green and open space (ha) | 1,529 → 2,472 | 1,562 → 2,491 | 4,403 → 4,240 | 5,078 → 4,479 |
  | Near green space | 86% → 93% | 86% → 94% | 98% → 99% | 100% → 99% |
  | 5-minute walk to a center | 6% → 5% | 18% | 71% → 66% | 10% → 7% |
  | Jobs | 124,382 | 131,930 → 131,598 | 124,382 | 124,382 |
  | In the 100-year floodplain | 12,487 | 12,236 → 12,022 | 2,513 → 2,440 | 2,557 → 2,393 |

- **A grown city's shape is measured on the city** (#186). In a city short of land, growth joins every park and creek it can cross, and all of it counted as the city.
  Boulder's grown city now spans 743 ha of greenways, not 5,489, and its fractal dimension responds to the settings. The plan itself does not change. (F161)
- **Guides, slides and screenshots show the new figures** (#186). `docs/shots/numbers.cjs` now really sets *Sticking* to 1 for its example of growth at the tips.
- **Transit figures and clustering do what they say** (#186, 7 findings). The lines themselves change in the four-step network of a new city, and in the slime
  mold where a plan has no core center or follows population peaks.
  - *Residents near a stop* now counts the walk along streets, as the app does for today's stops. The designed networks used to look much better than they are. In Boulder the
    four-step network reaches 38% of residents (was 58%), optimal transport 30% (was 45%) and slime mold 23% (was 48%). (F15)
  - *Optimal transport* reports the real length of a trip: 4.4 km in Boulder, not 2.2. (F61)
  - Networks for a clean slate or a grown city serve the jobs at universities, hospitals and other civic land the plan keeps, about a fifth of all jobs in Boulder. (F62)
  - Without a core center, every design and figure uses the same hub. (F72)
  - *Spread out or cluster*: following transit more closely now always leaves fewer new homes far from it. With *Follow transit* at 1 and full spreading, 16% of Boulder's new homes are far
    from frequent transit (was 34%). (F63)
  - On a clean slate and in growth the pull moves density without adding room for more people. Clustering used to raise Boulder's build-out population by 21%. It still saves land on a clean slate, but less: Tempe goes from 6,140 to 5,540 ha at full pull, not 4,850. (F64)
  - In growth, spreading out no longer builds a denser, smaller city. In Madison it used 6,400 ha against 9,200 with no pull; it now uses 9,500. (F82)
- **The overlays agree with the plans they sit on** (#186, 11 findings). Nothing changes while an overlay is off.
  - *Right-sizing* no longer builds in the tier it empties. The transform tier takes no new homes and no access hubs. Land no one lives on, such as parking lots and shopping
    strips, has no tier and is still built on. At the defaults, Boulder used to place about 7,200 new residents in the tier while moving 3,300 out; it now moves 5,800 out and
    places none. (F17, F67)
  - It moves only as many residents as the stabilize tier has room for after retreat and consolidation are housed, so no one is left without a home. (F68)
  - In a grown city it moves a cell's homes and workplaces together, so the land it frees is really open: 225 ha in Boulder, 669 ha in Tempe. Before, it reported freed land
    that stayed built. (F19) Workplaces that stay keep their land. (F69)
  - Lots it gives to stormwater hold water when the water overlay is on: 580,000 m³ more storage in Boulder. (F81)
  - *15-minute city*: the results say that hubs are assumed to open, and how many get no new floor area. (F20)
  - *Water-led*: a corridor takes its real share of each cell, so every width changes what sprawl repair can build. Widths of 50 to 100 m used to give the same plan. No center sits in
    the network, whichever way centers are sited. (F65, F74)
  - *Street space* splits streets by the widths in the city data, which raises the street given back by 26% to 63%: 4 ha in Boulder (was 3), or 78 ha with superblocks (was 62). In a new
    city with superblocks, that street now counts as green space. (F71, F80)
- **The clean slate and growth follow their own rules** (#186, 14 findings). Figures are at the defaults. Sprawl repair does not change.
  - *The clean slate builds outward from the core.* Past a half-hour walk it used to house every town center first, up to 8.5 km out in Boulder and 10.6 km in Madison. The
    farthest center is now 3.1 and 7.2 km out. Developed land rises 2% in Boulder and 10% in Madison, where nearer land holds less. (F9)
  - *Its transit* runs only between neighborhoods that get built: 14 km of trunk line in Boulder (was 25), 39 km in Madison (was 75). Every center sits on land it can build
    on. (F44, F54)
  - *Today's jobs* means today's jobs: Fort Collins plans 91,700, not 103,700. The homes that replace them take 9% more land. (F42)
  - *Build-out* fills the pockets the neighborhood lattice missed: 166,400 people in Boulder (was 128,700). (F43)
  - *Growth* counts room the way it builds, so it stops when homes and jobs fit. Gravity and annealing lay the city out on the number of sites it needs. The note gives the land
    built on and the greenways spanned separately, and averages the shape of the city over the runs. (F8, F45, F46, F47)
  - *Land left alone*: wildfire and nuisance land stays unbuilt unless its protection is off; it used to depend on the weight being exactly 0.60. Growth keeps airports and
    seaports, and makes view parks. (F14, F50, F120)
  - Street figures count the whole built area, and growth's suitability map no longer changes with a setting two of its models ignore. (F123, F125)
- **Repair plans and hazards follow their own rules** (#186, 23 findings). Figures are at the defaults unless a setting is named.
  - *Tempe has urban centers again.* The 500-year floodplain alone held every center there to four stories. It still lowers how much land holds, but no longer the
    zone: Tempe goes from 0 to 97 cells of T5 and T6, and 10.7% of residents live near a center (was 8.1%). It affects Baton Rouge and new cities in both too. (F3)
  - *Moving people to the edge* no longer stops all new homes in the centers: at 1%, 18.2% of Boulder's residents live near a center (was 11.5%), and Cambridge fits everyone (was
    6,380 short). (F4)
  - *Flood works* are sized to the city's own floodplain. Fill at 50% in Cambridge takes 0.4 million cubic meters, not 3.1 million. The setback moves with the
    new edge of the floodplain, so protected land takes more homes. (F5, F25)
  - *Land people leave* becomes open space where their homes stood, not where streets, parks or workplaces are: 15 ha in Boulder (was 25). Developed land shrinks when a
    neighborhood empties, and a cell is marked reserved once half its residents go. (F34, F35, F36, F39, F102)
  - *Build-out* uses poor sites too: 268,600 more residents in Boulder (was 236,900). Parks no longer count twice against the land around them. (F38, F104)
  - *When a plan runs short*, the note prices intensity at the slider's real top (about half of what it said), and people who had to move but found no home are
    reported at build-out too. (F6, F27)
  - *Centers*: only a regional core has T6, and a tier with no room no longer blocks smaller ones. (F26, F28)
  - *A relocated airport* leaves bare land rather than a park, and frees 696 people in Boulder (was 798, with some outside the city). (F32, F40)
  - Also: parking built on is limited to what new buildings cover, a falling population empties the least central land first in every zone, the flood comparison works
    with *Into hazard zones* on, view conflicts are labeled as new buildings, and help says why homes and jobs rise when people move. (F31, F98, F100, F101, F103, F143)
- **One definition for every plan** (#186, 16 findings). Today, sprawl repair, the clean slate and growth used different rules for the same figure, so comparisons
  between them were partly comparisons of rules. Figures are at the defaults, before and after.
  - *Developed or open land*: one rule for every cell. All undeveloped dry land is now green and open space in every plan, not only in new cities: 2,472 ha in Boulder today (was 1,460), 8,822 ha in Madison (was 4,466). (F13)
  - *Homes per acre* are over developed land everywhere, for the city and for each center. Boulder today is 4.5 (was 3.7), repaired 5.6 (4.6), clean slate 9.4
    (10.0). In Tempe's clean slate 8 centers reach 15 homes per acre once constrained land counts (was 75). (F10, F11, F59)
  - *Growth* fills offices to the planned intensity, as the clean slate does, not to the largest building the zone allows. Boulder's grown city takes 2,424 ha (was 1,823), near the clean slate's
    2,697: most of its lead came from the office rule. The city also grows until its blocks
    really hold everyone under the height limit, so 8 cities no longer need extra intensity; Madison, Tempe and Cambridge need more. (F12)
  - *Walks in new cities* use the detour measured on the street pattern (1.27 for the square grid, was 1.15), so fewer people are close to a center: 66% within 5 minutes in Boulder's
    clean slate, was 71%. The plan adds neighborhoods to cover the land. Cambridge's clean slate no longer fits all of its planned jobs; the note says so. (F55)
  - *Sectors* follow one set of rules, so a color means the same in every plan. (F56)
  - *Homes*: people on kept civic land live in today's homes in new cities too. (F57)
  - *Relocating a facility* no longer rewrites the Today column. (F33)
  - *Transit stops* sit evenly along each line, about every 500 m, and lines see hazards outside the city limits. In Boulder's repaired city that takes the four-step network from 59 to
    80 stops. (F132, F133)
  - *Retreat vs. mitigation* is not shown for growth, which never retreats. (F58)
  - Cells on the city's edge, thresholds for empty land, walkable ground, grid distances and the concentration index each have one definition. (F107, F108, F134, F135)
- **Figures that were measured wrongly** (#186, 20 of the audit's findings). The plans themselves are the same at the defaults; what is reported about them is not.
  Boulder's figures below are at the defaults unless a setting is named.
  - *Residents left on hazard land after a retreat* no longer include people whose homes are off the hazard. With everyone moving out
    of the 100-year floodplain, 2,036 residents are left, not 5,621. *Who retreats* and the exposure figures now agree. (F1, F99)
  - *Green space* counts each piece of land once. Parks were counted one and a half times: today's green space is 1,460 ha, not 1,529, and 15% lower
    in Tempe. Corridors, depaving, parking reform, right-sizing and street space no longer add land another setting had already turned green, and *near
    green space* includes what the water overlay adds. (F16, F66, F75, F92, F129)
  - *Today* is the same in every plan, whatever the flood works, protections and center settings. The share who live within a 5-minute walk of a center today is
    5.2% (was 5.8%), and centers that support transit today are no longer 0 in new cities. (F2, F51, F52, F109)
  - *Residents who move into the centers*: the note says how many the centers had room for. In Tempe at 50% consolidation that is 17,195 of 47,301. (F7)
  - *Paved cover* follows the height limit: lower buildings need more ground. (F37)
  - *Street space* counts calm cells in the city only (37 in Boulder, was 62), and a road two cells share once. (F18, F77)
  - *Clean slate*: airports and seaports that stay are developed land, not green space or preserve; a cleared airport is no longer a nuisance; and a city too small for
    today's residents says how many fit instead of reporting negative newcomers. Civic buildings that stay count in floor area and height, and their homes are not
    new homes behind flood works. (F48, F49, F53, F60, F159)
  - New tests check that residents, floor area and land add up in every plan.

### Changed
- **Docs point to one source for rules and numbers** (#187). Each concept page explains the reasons and links to its exact rules, decision trees and fixed values. The tables of zones, walking
  distances and site scores are generated from the specification.
- **The slide decks are rebuilt from the cleaned model** (#187). The planners' deck adds the dependency graph and the decision tree for repair domains, drawn from the
  specification when the deck is built. The other two decks add a six-step picture of how repair works.
- **Zoomed in, sprawl repair now draws at least 80% of the floor area it plans** (#189), over and above what it replaces, in all 12
  cities at the defaults: 95% in Boulder (was 25%) and 87% in Madison (was 16%). A cell's floor area is shared among the blocks it
  overlaps, large blocks are built up as if new streets ran through them, courtyard buildings stand behind the street fronts,
  and neighboring blocks take what one cannot hold. Existing houses are replaced where new buildings need the site. Schools,
  hospitals and other civic buildings stay, and nothing is drawn on a dead-end street. Only the drawing changes: homes, jobs
  and floor area do not, and people in replaced homes are not counted as displaced.
- **New buildings replace the existing ones in their way** (#183). Zoomed in on a sprawl repair plan, new buildings used to be
  squeezed into the gaps between today's buildings, narrowed or left out. They now stand where their setback calls for them, and
  the buildings they land on or crowd become red ghosts, at every setting of *Gather new buildings on fewer blocks*.
- **Today's residents come from the 2020 Census** (#174, #175). In the 12 prebuilt cities, residents are now Census block counts
  placed within each block by residential floor area, instead of an estimate from building footprints and levels. Every city is
  within 2% of its Census count: Boulder is 108,142 (was 92,818) and New Haven 133,744 (was 52,950). Missing buildings and tags no
  longer change the total. Plans start from these counts, so their totals and per-resident figures change; jobs, land and
  buildings are as before. New pipeline step `python -m citymorph_pipeline.census`; preset builds run it. The estimate is kept in each
  manifest as `residents.fromBuildings`. A city you build in the browser still uses the estimate.
  The docs, tutorials and screenshots use the new counts.
- **The *Calibrate to Census* switch is gone,** because there is nothing left to calibrate. Older shared links that carry it still open.
- **Tutorials, screenshots and docs brought up to date** (#168). Figures, tables, control names and claims now match the
  app and today's city data, every screenshot is regenerated (the README picture too, now by `docs/shots/shots.cjs`), and
  the new `docs/shots/numbers.cjs` gathers the figures the pages quote. No change to the model or data.
- **One visual language for the transit overlay** (#158). The designed network is read into routes and drawn like a
  transit map, the same for all three generators in every plan: routes numbered R1 upward by load times length, the six
  busiest each in a color of their own from one color-blind-checked palette with a label on the line (the rest of a busy
  network, such as Cambridge's four-step model with 18 routes, in one dark neutral); five widths by quantile of length
  instead of `floor(load * 5)`, which had put almost every four-step route in the thinnest class; crosstown links dashed;
  parallel routes offset side by side as you zoom; and one set of stop, terminal and transfer symbols. The method is named
  by the legend's title, never by a different drawing style. Lines stay on the true geometry, so they drape on the terrain
  and follow tilt and rotation. Presentation only: the networks, metrics and comparisons are unchanged (a test compares
  the network byte for byte; the Boulder defaults are pinned). New `web/src/sim/routes.ts`, ported from the transitive.js
  evaluation in `analysis/transit-schematic/`; no new dependency.

### Fixed
- **Clean slate and growth plans no longer show 0% for everyday needs** (#178). They now count what the plan lays out: its homes
  and open land, the schools and hospitals it keeps, and a full mix of uses at every center. In Boulder, 60% of residents reach
  all six in the clean slate (it read 0%). A function that a plan does not place reads "not modeled". By bicycle, these plans now
  measure distance over their own ground instead of today's streets. Sprawl repair is unchanged.
- **An averaged growth plan reports everyday needs and keeps the street space overlay** (#178). Averaging several runs, the default,
  dropped both. The everyday-needs figures are now the mean of the runs.
- **Inspector labels:** a park no longer appears in a row called "School", and the distance to a hospital or station follows the unit
  switch (it was always in meters).
- **Right-sizing no longer says "No one has to move" when no one can** (#167). Where the stabilize tier has no room, as in Boulder's
  growth plan at the default threshold, the note now says how many residents stay for want of room. Results are unchanged.

### Added
- **Slide decks** (#177). Three PDF decks about City Morph, for residents, for policymakers and for planners and researchers, each with
  speaker notes. The sources are Markdown in `docs/slides/`, built with pandoc and Typst by `docs/slides/build.py`. Every figure
  comes from `numbers.json`, which a script reads from the app. The published docs serve the PDFs on a new Slides page.
- **Two controls for today's frequent transit** (#160), shown only where a city has frequent lines and only in sprawl repair.
  *Keep today's frequent network* (Step 4, from Intermediate) adds the designed lines to today's instead of replacing them, and
  says how much of the network follows today's lines, how much is new, and how much of what was kept meets nothing else.
  *Favor frequent transit* (Step 3, Advanced) pulls centers toward frequent stops. Both are off by default, and results with them
  off are unchanged. `scaffold.siting` now stops at 0.5, where its effect has already leveled off.
- **Today's frequent transit as a scaffold** (#160), an experiment. Three options, all off by default
  and with results identical while off: siting that favors cells near today's frequent stops, more where frequent lines meet
  (`scaffold.siting`); the frequent lines as a prior for each generator, with cheaper links along them for the four-step model
  and optimal transport and cheaper streets for the slime mold (`scaffold.prior`); and keeping today's frequent network so the
  generators only add to it (`scaffold.keep`). They act in sprawl repair on a bundle with frequent lines, and do nothing on a
  clean slate, a grown city, a live-built city or Baton Rouge. Hand-placed centers keep priority over the siting term. The
  settings are shared in links and listed in the sensitivity inventory, and a network built with one on reports the length it
  shares with today's lines and the length that is new. `analysis/transit-scaffold/` evaluates all twelve cities and recommends
  what to expose; a section is added to the Transit networks page.
- **Clustering overlay** (#163): one slider under Overlays, at every level, from *Spread out* through *As today* to *Clustered
  on transit*, that sets how new, denser development sits relative to itself, in all three plans. In sprawl repair, Step 5c
  allocates in 12 batches when the pull is not 0, and each batch sees where the last went: clustered adds to the appeal of
  sites near new floor (along today's frequent lines, and around their stops, with *Follow transit* above 0; every stop
  where the bundle has no frequent data), spread out takes it away near new floor, with a soft minimum spacing, and
  keeps a site to part of its capacity. On a clean slate the blocks at the planned stops are built denser (or the
  density gradient flattens), and in growth the city grows along the corridors between its seeds (or between them).
  Intermediate adds *Follow transit* and a note that reports the number of new-development nodes, the share of new homes
  within a 5-minute walk of frequent transit and a Gini index of the new floor over neighborhoods; Advanced adds the
  *Reach of the pull*. A shared transit anchor (`transitAnchor`, `web/src/sim/transitAnchor.ts`) gives any plan a
  per-cell score for closeness to transit, for the transit-grid seeds of #160. With a pull of 0 every result is
  identical (a test checks three cities and all three plans). New concept page: Clustering.
- **Today's frequent transit** (#159). Every bundle carries the transit lines that run every 20 minutes or better today,
  read from each agency's GTFS schedule (median midday headway on a representative weekday; the AM peak is kept too), with
  OpenStreetMap `interval` tags as the fallback for a city with no usable feed. New `python -m citymorph_pipeline.transit
  --all` writes `frequent.json`, the cell fields `d_freq` and `freq_stops`, and a manifest `transit` summary with the agencies,
  feed dates, license and attribution. The app gets a **Today's frequent transit** layer (Layers menu, off by default, thin
  muted lines in the agency's color under the designed network, hover for the route and headway) and a **Near frequent
  transit** meter (residents within a 5-minute walk of frequent service, today and in the plan). Defaults give identical
  results, and a bundle without the data, and every live city, hides both.
- **Edit centers on the map, in every plan** (#162). A click on a center label or a row of the Step 3 list no longer removes it: it
  selects the center, the map flies there and a popover shows its name, tier and homes per acre, today and after the plan.
  A new **Edit centers on map** switch in Step 3 (shown at every level, replacing "Edit seeds on map" in the growth plan)
  turns on a banner with the instructions and lets you click open land to add a center (a long press on touch; a ghost marker and a
  neighborhood, town or core chooser with Add and Cancel; a spot that cannot be built on is refused with a crosshair or
  not-allowed cursor), click a center for Move, Change tier, Make core and Remove (which asks first, except for a center you
  placed), and drag one to move it. Every edit shows an Undo toast for about 8 seconds, and Ctrl or Cmd+Z undoes the last one;
  Esc or Done leaves the mode. The Step 3 list has a remove button on each row (and Delete or Backspace on a focused row, both
  after asking) and a collapsed **Dropped (N)** group that restores centers one at a time or all at once. Sprawl repair and the
  clean slate gain the settings `addedCenters` (centers placed by hand, on top of the number of centers; one within the spacing of
  a computed center replaces it) and `centerTiers` (a tier chosen for a computed center), both carried by shared links; the growth
  plan keeps its seeds in `growth.manual`, so links made before still open. Changing how centers are sited keeps the centers you
  placed. With no edits every result is identical.
- A provocation that relocates the nuisance itself (#154). At Advanced, Step 6 gets a switch per facility kind (airport,
  landfills, wastewater plants, power plants; ports and industry are left out), all off by default. With a kind on, its
  buffer (and an airport's aviation noise contour) stops counting as nuisance exposure in the Step 2 penalty, retreat,
  the hazard slider, the clean slate and the metrics, and its footprint becomes ordinary developable land in sprawl
  repair and the clean slate (an airport is no longer kept infrastructure). No center is added by rule; the usual
  scoring decides. A new metrics group reports the land freed, the residents no longer exposed, the jobs at the sites
  and the centers that landed there, and the help says plainly that moving a facility moves its burden onto another
  community. Defaults give identical results (a test checks three cities and all three plans).
- **Who retreats** (#153, from #14): a table in the metrics panel (Intermediate and up, sprawl repair) with the renter share,
  the share of renters paying 30% or more of income on rent and the median-income band of
  the residents each managed retreat moves and of those left on exposed land, next to the whole city. The model is
  unchanged and every default result is identical. All twelve bundles carry five new cell fields from the Census Bureau's
  ACS 5-year estimates (2019 to 2023, block groups spread to cells by residential floor area), added by the new
  `python -m citymorph_pipeline.acs --all`. The figures are block-group estimates with margins of error and are never
  shown per cell. Bundles without the fields show no table.

### Changed
- **Population estimates use lower default occupancy** (#157). Buildings without a levels tag now count as 1.3 floors for
  houses and detached homes (was 1.6) and 2.0 for apartments (was 3.0), and `residential` counts as attached only at 3 or
  more levels. Across the 12 cities the gap between the modeled population and the 2020 Census falls from about 14.5% to
  7.6% on average (Pasadena from 35% over to under 1%, Eugene from 28% over to 3%). Boulder's estimate falls from 113,684 to
  92,818 (Census 108,250), so its default growth target is now +25,000. Two cities held out of the tuning got worse
  (Durham from 9% to 18% under, Evanston from 47% to 56% under); see #167. A city now opens calibrated to the Census when
  its estimate is more than 20% off in either direction (was 20% short only): Berkeley and New Haven. All 12 bundles were
  rebuilt; `analysis/population/` has the diagnosis.
- The drawing-only slider of #119 is now labeled *Gather new buildings on fewer blocks (drawing)* (it was *Concentrate new
  building*), and both help texts say that it changes no homes, jobs or floor area, where the new Clustering overlay does.
  Its share-link key, `concentration`, is unchanged.
- The app release workflow also runs when a `v*` release is published from the web page (#21). It attaches the site
  zip, the wheel and `SHA256SUMS` to that release, and fills in the changelog notes when the description was left empty.
- The app release workflow can be run by hand for an existing tag (**Actions → Release → Run workflow**, #21). It
  builds the tagged commit with the workflow from `main`, so a failed release can be redone after a fix.

### Removed
- The compatibility aliases kept for one release after the rename from CivicMorph (#79, #47): the `civicmorph-build`
  and `civicmorph-release` commands, `window.civicmorph`, and the `CIVICMORPH_REPO` variable read by `fetch-data`.
  Use `citymorph-build`, `citymorph-release`, `window.citymorph` and `CITYMORPH_REPO`. The settings migration and the
  `civicmorph-live` IndexedDB name stay, so returning visitors keep their settings and their browser-built cities.

## [0.3.0] - 2026-12-19

### Added
- A **Data release** workflow (`.github/workflows/data-release.yml`, #21), run by hand from the Actions tab. It packs
  the city bundles committed on the chosen branch with `citymorph-release` and publishes `data-YYYY-MM-DD`, so a data
  release no longer needs a local checkout with `gh` signed in.
- Real amenities and civic schools and hospitals in the 15-minute city overlay (#142): all twelve bundles now carry
  the `am_*` amenity counts (grocery, pharmacy, clinic, library, food, culture) from OpenStreetMap, added by the new
  targeted `python -m citymorph_pipeline.amenities --all` (no other layer is rebuilt), so the overlay no longer falls back
  to its proxies. A civic cell (at least half civic land) of schools and universities now counts as an education
  destination, and one of hospitals and clinics as a health care destination, with or without the `am_*` fields; a cell
  is still one destination per function. Defaults with the overlay off are unchanged.
- Civic and institutional land (#135): a new sector, **CI**, for schools, universities, hospitals and civic or
  municipal buildings (city hall, courthouse, library, fire and police stations, post office, community centers,
  government offices, military land), kept as they are in every plan. The pipeline reads them from OpenStreetMap
  (`pipeline/citymorph_pipeline/civic.py`) into a `civic` share and a `civic_kind` field per cell. A cell at least half
  civic takes no new floor area and loses no buildings, residents or jobs: no retreat, consolidation, dispersal,
  decline, block replacement, parking recovery or detention basin, whatever the plan and the settings. A partly civic
  cell exempts its civic share. A clean slate and a growth plan keep their residents and jobs and house the rest,
  and draw their buildings. The Sector map has a CI row (pale slate blue) and the inspector names the category.
  Places of worship are not civic land; military land is. Bundles without the layer behave as before.
  **Behavior change:** universities and colleges were the *campus* repair domain, intensified like a commercial
  strip; they are now civic land, so college towns gain less new floor area and fewer homes (before and after
  figures for every city are in the pull request). **Data:** all twelve bundles gain two fields (a data release
  is due); `python -m citymorph_pipeline.civic --all` adds them to existing bundles without a rebuild. The pipeline
  also tries `overpass.openstreetmap.fr` when the other mirrors fail, and caches no empty civic layer.
- Parking reform (#130): a new Step 5 slider, *Parking reform* (`parkingReform`, 0 to 1, default 0), at Intermediate
  and Advanced, for sprawl repair. It redevelops up to 80% of each cell's surface parking: where the cell takes
  new homes, 70% of the released land is built on and 30% becomes green and stormwater land, and elsewhere all of it
  becomes green. Capacity rises (the built land counts as buildable and the floor-area ratio rises by up to 15%
  where parking is common), the parking term in suitability and block-scale redevelopment score weigh parking
  more, and green space rises and impervious cover falls (Shoup 2005; Gabbe et al. 2020). The note under the
  slider reports the hectares recovered and where they went; the change map shows recovered lots in teal. At 0
  results are identical. It is in share links, the sensitivity inventory, the help and the settings reference.
- Right-sizing overlay (#128). A new **Overlays** section in the settings panel (a switch at Beginner, its controls
  from Intermediate) with the first overlay, off by default. Step 5b ranks every built cell by distress (few
  residents, little floor area, vacant land or parking, a lot of street per resident) and sorts the city into
  *stabilize*, *reinvent* and *transform* tiers, after Detroit Future City. With a negative *New residents to
  welcome* the ranking replaces the decline rule of #121: the most distressed cells empty first, a whole cell at a
  time. With a target of zero or more, the transform tier's residents move into the stabilize tier (consolidation by
  a rule). In growth it moves the grown city's thinnest cells; it is off in the clean slate. Freed lots become green
  space, stormwater land, productive landscape or a mix (stormwater when the water overlay is on). The change map
  colors the tiers, the metrics panel reports residents moved, land freed by use and the street length and service
  area that could be decommissioned, and the help and a docs page (*Right-sizing*) carry a fairness note on planned
  shrinkage. New settings `rightsize.on`, `rightsize.threshold` and `rightsize.reuse` in links, the sensitivity
  inventory and the settings reference. With the overlay off, results are bit-identical.
- The 15-minute city overlay (#129), the first of the stackable framework overlays: a new **Overlays** section in the
  settings panel (a switch at Beginner; threshold, travel mode, hub budget and the six functions from Intermediate) and a
  new `access` setting group (`access.on`, `access.minutes`, `access.mode`, `access.hubs`, `access.categories.*`; share
  links, the sensitivity inventory and the settings reference follow). For every city, with the overlay off too, the
  metrics panel reports the share of residents who reach all six everyday functions (living, working, commerce, health
  care, education, recreation) within 10 to 20 minutes on foot or by bicycle, each function's share, and the land of homes
  that lacks each, by a multi-source Dijkstra on the walk graph; an **Access gaps** map layer colors homes by how many are
  within reach. The functions come from proxies in the existing bundles (jobs, commercial land and `poi`, hospital
  grounds, school grounds, parks and open space), documented in `docs/concepts/fifteen-minute.md`. With the overlay on,
  sprawl repair adds small mixed-use access hubs where the most residents lack the most functions, under a land budget,
  and every center supplies its tier's full mix of uses, so full-access coverage rises (Boulder, Tempe and Madison). With
  it off, every result of the seven steps is identical to before (a test compares three cities and the clean slate and growth
  plans with runs recorded before the overlay). The pipeline gains `amenities.py`: grocery, pharmacy, clinic, library,
  food and culture counts per cell (`am_*` fields, from the OpenStreetMap features it already downloads), with tests;
  the app uses them when a bundle has them. The city bundles have not been rebuilt with them yet.
- Water-led overlay (#127), the first of the framework overlays (a new **Overlays** section in the settings panel, off
  by default). A deterministic D8 flow accumulation over the terrain (priority-flood, so every cell drains to an outlet)
  finds drainage lines and low points; the lines are widened to a corridor of the chosen width and reserved as open
  space, and the low points become storage zones sized to hold a share of an illustrative design storm. The Step 2
  penalties gain a flow-path term (relaxed by the "into hazard zones" provocation), Step 3 sites centers and growth
  seeds off the network, Step 5 caps impervious cover beside it and turns a share of the parking and a quarter of
  the street area into swales, and Step 6 detention basins and restored greenway count as storage. New `water`
  settings (`on`, `corridorWidth`, `capture`, `depave`) in share links, the sensitivity inventory and the settings
  reference; a Water group in the metrics (design-storm runoff index, storm storage, residents on flow paths and low
  points); a *Blue-green network* map color; help text and `docs/concepts/water-led.md`, which says plainly that this is
  not a hydrologic model. With the overlay off, results are bit-identical to before, on Boulder, Tempe and Madison in
  all three plans.
- Street space, an overlay (#126). A new *Overlays* section in the plan panel holds stackable alternatives to the
  seven steps, all off by default; the first is street space, after Barcelona's superblocks and low-traffic
  neighborhoods. Collectors and arterials form the perimeter, and the local streets between them become calm
  cells with modal filters that leave no through route but stay walkable and reachable by car. Part of the interior
  street area is given back as green space, plaza or frontage. The new step runs before Step 3 and adds an interior
  flag, reclaimed land in Step 5 capacity and net land, and a small quiet-street bonus to suitability; transit lines
  already run on thoroughfares only, so no filter touches them. Metrics put the costs next to the benefits: residents
  in a calm cell, street given back, through-route length removed, the added detour per displaced trip, and the
  trips that move to the perimeter roads. Settings `street.on`, `street.mode` (filters or superblocks),
  `street.cellSize` (250 to 600 m) and `street.reclaim`; a *Street space* map layer and legend; a tour step; help;
  `docs/concepts/street-space.md`. A clean slate or growth plan on the superblock pattern reports on the pattern's
  own hierarchy. With the overlay off every result is identical to before (tested on three cities).
- Research and design options for alternative repair frameworks (#122). `analysis/frameworks/REPORT.md` surveys
  fifteen candidates (Retrofitting Suburbia, superblocks, low-traffic neighborhoods, transit-oriented
  development, the 15-minute city, Strong Towns, lean and tactical urbanism, sponge city, landscape urbanism,
  doughnut city portraits, right-sizing, managed retreat, community land trusts, form-based codes, and parking
  reform), with cited sources, a scored comparison, a shortlist of three (street space, water-led, right-sizing),
  design sketches and draft implementation issues. A short summary is in `docs/concepts/alternatives.md`. Docs
  only: no app code or defaults change.
- Provocations: the three primary sliders also run the other way (#121), at Intermediate and Advanced (Beginner
  hides the negative side, unless a shared plan already uses it). *New residents to welcome* goes down to -25% of
  today's residents: sprawl repair removes them from the most exposed and then least central cells first, a
  cell at a time, so vacated buildings show as removed (the #109 flags) and their lots become open space.
  *Move outlying residents to centers* goes down to -25%, moving that share of every center walk shed's residents to
  new low-density (T3) development on vacant land at the edge. *Move people out of hazard zones* goes down to
  -100% (new `hazardInto` setting): the Step 2 flood, wildfire and nuisance weights shrink in proportion, the natural
  floodway protection is lifted and exposed land is favored, so the new residents fill it. The negative side has its own
  track color and help saying these are not recommendations, and the fit note says what
  happened ("Population falls by N", "N residents moved into flood, wildfire and nuisance zones"). Population
  stays today's plus the target in every case, and defaults give identical results. `targetResidents` and
  `consolidation` accept negative values in share links, `clampParams` and the sensitivity inventory; the
  settings reference and the FAQ are updated.
- Block-scale redevelopment and a concentration slider (#119). Zoomed in, new floor area is no longer all
  courtyard-compatible liners. A new *Concentrate new building* slider (Step 5, from Intermediate, default 0)
  moves the drawing from every eligible block (0, today's look) to the fewest blocks that can hold the floor
  area (1), inside neighborhoods of three by three cells. The best-ranked sites (surface parking, thin footprint,
  single-story or dated buildings, commercial and industrial land) are redeveloped as one large building at a
  lower floor-area ratio that replaces what stands on the block: the existing buildings turn into red ghosts
  (#109) and the new block is green. It is a drawing choice, so no model result changes at any value, and it is
  a new `concentration` setting in links, the sensitivity inventory and the settings reference.
- New buildings follow land use (#120). Each new building is residential, mixed use, commercial or office, or
  industrial, from its cell's repair domain, sector and zone residential share. Residential keeps the liners,
  courtyards and towers; mixed use gets liners with a taller ground floor; commercial and office land gets
  large two- to four-story buildings at a lower floor-area ratio; industrial and special-district land gets
  low, wide sheds. The uses are lightness shades of the new-building green (color-blind safe), named in the
  legend and the inspector. Homes and jobs are unchanged. See *Building forms and land use* in the concepts docs.
- Move people out of hazard zones (#117). A third slider under *New residents to welcome* and the consolidation
  slider, at every level including Beginner and in sprawl repair only, sets one share (0 to 100%) for flood,
  wildfire and nuisance retreat. It adds no setting: it writes the three existing `retreat` shares, so shared
  links and the sensitivity inventory keep their per-hazard fields, and the Step 6 switches (Intermediate) and
  shares (Advanced) stay as per-hazard overrides. When they differ the slider reads *Custom, up to* the largest
  share, and moving it sets all three. The help says in plain words what counts as a hazard zone, the label shows
  how many residents move, and the Step 5 note reports the two moves apart ("N move out of hazard zones, M move
  from outlying areas"). Defaults are unchanged: the floodway-only default reads as Custom, up to 25%.
- Move outlying residents to the centers (#116). A slider directly under *New residents to welcome*, at every
  level including Beginner and in sprawl repair only, relocates 0 to 50% of the residents of outlying
  low-density cells (cul-de-sac residential land that is still sub-urban T3 and outside every center's walk
  shed) into the walk sheds of the core and town centers, where they are housed first. Their lots become open
  space and the cells take no new homes; retreat applies first, so no one moves twice. The result reports
  `consolidatedResidents` apart from `retreatedResidents`, the Step 5 note says how many move from each kind of
  place, and the change map and the removed-building flags show it as they show retreat. Default 0, so results
  are unchanged. New `consolidation` setting in share links, the sensitivity inventory and the settings
  reference.
- Card art for all ten profiles, shown as cards at Intermediate (#111). Bike supergrid, Transit first,
  15-minute city, Green weave, Park city, Missing middle and Compact & low-carbon join the three Beginner cards'
  pictures and plain-language lines, all in one `PROFILE_CARDS` table. Intermediate replaces the Profile list with
  a two-column grid of compact cards under the four group headings (keyboard and touch work like the Beginner
  cards; hover shows the one-line description, and the chosen profile's aim is written underneath). Picking a card
  applies the profile exactly as the list did, so shared links keep working. Advanced keeps the compact list.
- Share a view by link, and export results (#92). **Copy link** in the header copies the city plus everything
  that differs from the defaults (the plan and settings, profile, transit generator, map colors, Today or
  Repaired, experience level and camera) as a short, versioned `#v1=...` hash; opening it restores that view
  and the same numbers. A link is applied in memory only: it never overwrites the visitor's stored level, view
  or units, it does not open the first-visit welcome over the shared view, and unknown, corrupt or out-of-range
  values are ignored or clamped. A link to a city built in another browser names its OpenStreetMap place, and
  the app offers to build it. **Export JSON** (city, settings, today versus plan metrics, each transit
  network's summary) and **Export CSV** (the metrics table) download in SI units with the unit in every header.
- The growth plan averages several random seeds (#108). **Runs to average** (1 to 8, default 4) runs the model
  that many times: the new map color *Growth footprint (share of runs)* shows the chance each cell is built, and
  the metrics are means with a range. The first run is shown at once and the rest refine it in the worker; one run
  is today's single run. The map and the transit network use the median run, the run closest to the consensus
  footprint. Single-seed growth is dominated by noise: averaged over 8 seeds, every growth setting is detectable.
- Zoomed in on a repaired city, the buildings a plan removes are flagged instead of vanishing. Existing
  buildings in a managed-retreat cell that loses 90% or more of its residents show as translucent striped
  red ghosts at their old height, partly vacated ones turn light red, and new massings turn green, in the same
  red and green as the change map. The flags fade in as the camera closes from about 1.9 to 1 mile, and are off
  at city scale and on Today. The legend lists them, and the cell inspector counts the buildings removed (#109).
- `analysis/sensitivity/`: a headless sensitivity analysis of every user-facing setting (inventory,
  one-at-a-time sweeps, Morris screening, Sobol indices, two-way grids, growth seed noise, transit sweeps)
  on Boulder, Tempe and Madison, with a ranked report and recommendations for the staged interface and
  the settings reference (#82). A test keeps its inventory in step with `controls.ts`.
- Documentation, phase 2 (#80): step-by-step tutorials for Beginner, Intermediate, Advanced and other cities, with
  screenshots and the exact settings; how-to guides (share a view, units, touch gestures, levels and tours, export
  and compare); an FAQ; a data and credits page; and a settings reference generated from the control definitions
  (`npm run docs:settings`), which a test keeps in step with the code. The growth and transit concept pages now
  describe the three growth models and the city-only transit networks. The README is now an overview that links
  into the docs, and it states the correct figure: five of the twelve cities, not seven, are within 10% of their
  Census count.
- A **Docs** link in the app header, next to Take the tour and Welcome.
- Experience levels: a welcome on the first visit and a header switch for Beginner (sprawl repair only,
  three scenario cards, one slider, plain-language results), Intermediate (all ten profiles and the main
  settings) and Advanced (everything), kept in `citymorph.level`. Switching never changes the plan, and
  a note says when it uses settings the level hides. Each level has a guided tour that spotlights key
  elements, with interactive steps and Next, Back, Skip and Esc, run once per level and again from "Take
  the tour". A returning visitor starts at Advanced (#78).
- A vehicle road layer for transit routing: `roadgraph.bin` carries today's arterials, collectors and
  motorways from the drive graph (one connected network in every city) as a network of its own, with the
  walk-graph node each road node meets; the manifest gains `formatVersion: 2` and `roadGraph`. A repaired
  city's transit lines route on it, where the walk graph's roads (it drops motorways, trunks and `foot=no`
  ways) were in pieces and #75 fell back to straight segments across blocks. Stops sit only where the layer
  meets the walk graph, so motorways carry lines but get no stops except at interchanges. Pedestrian metrics
  keep the walk graph. Live builds derive the same layer, and bundles without it behave as before (#85).
- Multitouch on the 3D map: pinch zooms toward the midpoint of the fingers, a two-finger twist turns the
  heading around that point, and a two-finger vertical drag tilts. Each gesture locks once it starts (a
  vertical drag never zooms or turns), one finger still pans, a one-finger tap shows the inspector, the browser's
  own page pinch-zoom is off over the map only, and the compass and tilt readouts follow (#74).
- Documentation site (Sphinx, MyST and Furo) in `docs/`, built with warnings as errors in CI and published at
  `/CityMorph/docs/` with the app: getting started, architecture, concepts and modeling, reference (CLI, cities,
  manifest fields, glossary, the validation note, moved to `docs/reference/validation.md`) and contributing pages;
  `.readthedocs.yaml`; and `npm run docs:shots`, a Playwright script that regenerates the screenshots. Tutorials,
  how-to guides and the generated settings reference follow the UI changes in #75, #77 and #78 (#80).
- Live city builds compute the terrain flood estimate (`flood_est`, `hand`, `fema_cov`)
  where FEMA is unmapped, with the pipeline's method and thresholds: the FEMA fetch reads
  the non-hazard polygons as the coverage mask (Zone D counts as unmapped), and height above
  the nearest OSM stream comes from the build's DEM (#68).
- Optional `--fill-buildings overture` pipeline step (a per-preset setting) that adds Overture Maps
  footprints only where OSM has no building, and a `calibrateByDefault` manifest flag set when the
  building estimate falls more than 30% short of the 2020 Census; the app then opens with Census
  calibration on and says so. Baton Rouge goes from 51,896 to 238,154 residents (Census 227,470);
  New Haven, short for lack of building heights rather than footprints, opens calibrated (#69).
- Live city builds fall back to the separate per-layer Overpass queries when a mirror
  returns a complete merged answer in the wrong format, instead of spending the retry
  budget; truncated answers are still retried (#66).
- Live city builds: dead Overpass mirrors dropped, the last good mirror tried first,
  per-mirror backoff honoring Retry-After, one merged query per tile, and the mirror and
  retry count shown in the progress message (#63).
- Flood mitigation follow-ups: land displaced by fill shown and counted, a choice of which
  land to raise, a retreat-versus-mitigation comparison, stream restoration as a fifth
  measure, and a "new homes on mitigated land" metric (#57).
- Load any US city up to about 20 km across live in the browser: OpenStreetMap, terrain
  tiles and FEMA flood zones are processed in a Web Worker and cached in IndexedDB (#7).
- Terrain-following and superblock street patterns, a block-size setting, blocks clipped
  at the built edge, and street measures taken on each city's own grid (#49).
- New Haven, CT and Baton Rouge, LA presets (twelve prebuilt cities), the first with
  seaports in their extents, so port retreat can be exercised (#19).
- A terrain-derived flood estimate (height above the nearest OSM stream, from the DEM) where
  FEMA has not mapped: stored as `flood_est`, counted as 100-year land in the model, and
  labeled as an estimate in the inspector, the hazards legend and the flood layer (#11).
- A `roadNames` layer: merged named arterial and collector polylines with their OSM route
  numbers; street labels read it and show "Name (REF)", with the old derivation as a
  fallback for older bundles (#55).
- Regional gateways in the manifest (nearby places, airports, universities, rail stations
  and park-and-rides within 40 km, projected to the extent edge and gravity weighted), used
  as hubs by all three transit generators, in "time to the region", and drawn on the map
  with their distance (#40).
- `docs/validation.md`: wildfire perimeters, FEMA coverage, the terrain flood estimate,
  aviation noise and seaports checked against outside sources (#19, #54).
- Sprawl-repair transit lines follow today's arterials and collectors; the walk graph
  carries street classes (#51).
- Hospitals, fire and police stations as quasi-nuisances: a weight-only penalty nearby,
  and the facilities themselves are kept (#36).
- School grounds and existing parks are off-limits to development in sprawl repair; the
  clean slate and growth plans keep school grounds and facility sites as civic space (#37).
- Sliders step in round feet, miles and acres when Imperial units are on (#56).
- More flood mitigation measures: detention basins and fill, a levee-failure toggle, an
  indicative cost index and a residual-risk penalty (#44).
- Street patterns for the clean slate and growth plans: square, rotated, hexagonal,
  triangular and organic (Voronoi) grids, with street-network measures (#49).
- A growth-mode switch: build to a target, or build out the zoning (#4).
- Versioned releases: this changelog, `scripts/bump-version.py`, a workflow that publishes a
  GitHub Release when a `v*` tag is pushed, a packer for data releases, and
  `npm run fetch-data` to download a pinned data release (#21).
- Retreat shown on the map: a diverging change key (red for residents lost, green for floor
  area added), lowered prisms with a ghost of today's height, faded or cleared buildings,
  and per-cell losses in the inspector (#48).
- A Metric/Imperial units switch (#46).
- Street names along major thoroughfares (#34).
- Flood mitigation in Step 6 as an alternative to retreat: channel improvements or levees
  shrink the mapped floodplains, with residual risk shown and counted (#44).
- Neighborhood bus routes in the clean slate (#6).

### Changed
- Cities built in the browser now fetch and count the six everyday amenity kinds (`am_*`) too (#146), so their
  15-minute city overlay reads real grocery stores, pharmacies, clinics, libraries, food and culture instead of the
  proxies. The merged tile query gains an amenities section with the pipeline's kinds, and the derive step counts them
  per cell by the pipeline's rule. A test checks the tag lists against `amenities.py`. Golden, CO: 19.7 s to build,
  all-six coverage today 0 to 0.25.
- The live Overpass mirror list now includes `overpass.openstreetmap.fr`, first in the cold-start order (#143). It
  answered every query while the layers for #135 were built, when the other mirrors failed or timed out. A test
  checks that the browser and pipeline lists name the same hosts.
- One color rule on every map and card (#133): green is new development and additions, red is removal and loss, and
  nothing else is red. The transect zones, the sector map, the center markers and the walk sheds had drawn
  intensity in red and maroon, so new construction around centers read as "removed". Intensity is now a ramp that is
  neither green nor red (olive and gray-blue open land, then yellow, amber, violet and indigo), checked against the
  dataviz color-vision thresholds (adjacent classes: dE at least 13 under protan and deutan, 15 for full color
  vision); the G-5 repair sector is a teal-blue and special districts a light gray. Commercial and parking land on the
  repair-domain map is amber, the development-penalty ramp is amber to brown, the wildfire ramp is purple, and the
  growth-footprint ramp is green. Scenario cards draw new blocks in green and homes leaving a floodplain as red dashed
  ghosts. The interface accent (buttons, sliders, focus, the brand mark) is indigo instead of maroon. Beginner
  now opens on the *Where growth goes* map, which shows new floor area in green and retreat in red; Intermediate and
  Advanced still open on the zones. Share links now carry the zones layer, and a link without a layer still opens on
  zones, as before. A test fails on any red-family hue in these palettes. New page: *Color rules*.
- The provocation sliders no longer show a "Provocation: the opposite direction, not a recommendation" note under
  each track (#132). The amber track below 0, the "Provocation: …" value and the help text still mark the negative side.
- The settings panel is simpler, from the sensitivity analysis (#82). Controls follow what each plan does (#101):
  growth shows the wildfire, nuisance and flood-mitigation settings that steer it and hides transit emphasis and the
  retreat switches and shares it never reads; a clean slate shows the retreat switches (a switch only decides whether
  that hazard's land stays unbuilt) and no share. The wildfire and nuisance weights, which only scenarios could set,
  are now sliders, "Avoid wildfire land" and "Avoid nuisance land" (#102). The three center-count sliders are one
  **Number of centers**, capped at the centers the city has, with an Advanced tier mix (#103). The six nuisance
  buffers are one **Nuisance buffer** with a picker for the kind (#104). Height limit runs 2 to 10 stories, intensity
  0.3 to 1.3, the fire buffer 0 to 1,500 m, and aviation noise is a choice of the 45, 50, 55, 60, 70 and 80 dB
  contours; older values are clamped on load and in links, and the Compact and low-carbon scenario now sets
  intensity 1.3 (#105). View parks, levee fails, fill order, the hilltop weight, local stop spacing and slime-mold
  neighbors joined no longer have controls; their settings keep their defaults and each scenario's values (#106).
  Settings that act together sit side by side, intensity sits under the target, and the mitigation measure dims
  until a reduction is on (#107). Experience levels follow the report: hazard extents, buffers, terrain sensitivity,
  Census calibration and mitigation move to Intermediate; centers, the creek, lake and slope settings and street
  conversion move to Advanced.

- The growth plan offers three models instead of seven: directed aggregation (diffusion-limited
  aggregation, dielectric breakdown and ballistic aggregation folded into one, with a directedness
  and a sticking setting), simulated annealing, and a new gravity attraction with spring repulsion
  model. Correlated percolation, cluster condensation and reaction-diffusion are removed, and saved
  settings naming a removed model grow by directed aggregation (#77).
- Transit serves the city again, without the regional reach of #45 and the gateways of #70, which drew
  lines out toward neighboring towns and the map edge and left the city's centers unconnected. Trips,
  attractors, origins and destinations are the city's alone in every generator and plan; the routing
  grid keeps the city plus a 1 km band, so a line may cross the limits where that is the better path
  but no node lies beyond it. The "Regional reach" slider, the regional metrics (region near a stop,
  stops outside the city, time to the region) and the gateway markers are gone; a saved `regional`
  setting is ignored, and the manifest keeps `gateways`, unused by transit. Lines laid onto the
  thoroughfares that find no street route now stay joined to their neighbors, and the slime mold
  links attractors the streets do not join with a straight segment (#75).
- Renamed from CivicMorph to City Morph in the app, docs and code (#47): the Python package is
  `citymorph_pipeline` (`citymorph-build`, `citymorph-release`), the npm package `city-morph`,
  settings keys `citymorph.*` (old ones are moved on first load), and the debug handle
  `window.citymorph`. `civicmorph-build`, `civicmorph-release`, `window.civicmorph` and
  `CIVICMORPH_REPO` still work for one release. The repository is now `brianckeegan/CityMorph`
  and the site is at `www.brianckeegan.com/CityMorph/`; the README, docs and `npm run fetch-data`
  point there.

### Fixed
- Growth with almost no room (#100). Boulder with wildfire exposure set to "exposed" collapsed to about 100
  developed cells and reported a negative number of residents placed (-102,579) and a shortfall larger than the
  growth target. Residents placed are now at least 0, the shortfall is at most the target, and a warning says how
  many of today's residents fit. Per-resident and per-home ratios read 0 below 25 residents instead of blowing up.
  The green setting's "wrong way" steps in growth are the measure, not a bug: more lot green spreads the same
  residents over more built cells, which use up unbuilt land that counts in full as green.
- Growth-plan transit networks serve the grown city, not just its seeds. The slime mold and optimal
  transport networks connected only the 3 seeds of the aggregation and gravity models (4.8 km and 9
  stops in Boulder, whatever the network settings); the seeds now share the network with hubs at the
  densest spots of the grown area (up to one per 10,000 residents), so every generator responds to its
  settings and covers a fair share of the new residents (#93).
- The four-step line budget is now the routed length. In the repair plan the budget was spent on the
  grid's straight links and the lines then followed real roads, so Boulder's 55 km budget gave a 74 km
  network (0.86 to 1.34 times the budget across the 12 cities, now 0.98 to 1.03). The selection is
  repeated with the measured detour until the routed length is within about 3% of the slider (#94).
- Beginner and polish fixes (#88, #95). Phones, which hide the toolbar, get a Today / Repaired switch at
  the top of Plan & settings. Picking a Beginner scenario card returns to the sprawl repair plan when a
  clean slate or growth plan from Advanced was running, and the level note says so. The access and
  green-space tooltips, and the population, homes, jobs and green-space ones, have plainer Beginner
  wording. The sticky Plan & settings header is opaque, so scrolled text no longer shows beside its title.
  Calibrate to the Census says how much it scaled today's population. The Beginner comments now say two
  access meters, matching the app. Each tutorial notes that its screenshots use Metric and how to switch
  units.
- Transit lines no longer fall back to straight segments in the repair plan's four-step and optimal
  transport networks (up to 41 of 197 segments in Baton Rouge, now none at default settings in all 12
  cities). A grid node with no thoroughfare within 400 m snaps to the nearest road within 1 km instead of
  being drawn through open land, a segment that must go a long way round a river or motorway takes the
  detour, and a snap prefers the main road network to a cut-off stub (#90).
- The FEMA fetch kept only part of the shaded Zone X: levee-reduced risk and shallow 1%
  flooding are now included, polygons repeated across tiles are de-duplicated, and the
  minimal-hazard zones are read to know where FEMA has mapped at all (#54).
- Choosing a profile no longer cuts the transit and Step 2 penalty controls off from the
  model (#50).

## [0.2.0] - 2026-12-19

The first version with the interactive simulator. It has not been tagged; this entry
summarizes the work so far from the commit history.

### Added
- Map view controls, seeds shown on the map, regional transit, a wildfire buffer, center
  names, and Chapel Hill in place of Durham (#45).
- Massing setbacks, Census calibration, clean-slate hazards, goal profiles, a retreat
  interface and transit topology (#42).
- More growth models: ballistic aggregation, cluster condensation, reaction-diffusion and
  annealing (#41).
- Dielectric breakdown and correlated percolation growth models (#26), and a growth plan
  mode based on diffusion-limited aggregation (#25).
- A transit network layer with three generators (#24).
- Wildfire, aviation noise and nuisance layers in the city bundles, and managed retreat
  from flood, fire and nuisances as Step 6 of the plan.
- A growth target that scales from 20% to 200% of today's size, collapsible panels and
  plain-language help (#27, #28).
- GitHub Actions: CI checks (types, tests, build, `ruff`, `pytest`) and a GitHub Pages
  deploy.
- Prebuilt data for ten cities, a city picker, and city presets.
- A clean-slate plan alongside sprawl repair, and terrain-based center siting with
  in-browser walk routing.

### Changed
- Explanations now appear in a tinted box instead of a side bar.
- Floodways and prominences are zoned as natural (T1) by default.
- The pipeline is sturdier when building many cities.

### Fixed
- The clean-slate shortfall: routing holes, infill and intensity fallbacks.

## Earlier - 2026-02-23

The original Python framework, later replaced by the web app.

### Added
- The CivicMorph framework, a Mesa agent-based model, additional user guides and
  revised tutorials.
