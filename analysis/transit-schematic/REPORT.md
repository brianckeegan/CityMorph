# Schematic transit maps with transitive.js: prototype and recommendation

Issue [#158](https://github.com/brianckeegan/CityMorph/issues/158), steps 1 and 2. Nothing in `web/` or `docs/` changed.
Everything here is analysis code and output: `export.ts`, `convert.mjs`, `main.js`, `styles.js`, `index.html`,
`shots.cjs`, `out/raw` (exported networks, lon/lat), `out/data` (transitive.js input) and `shots/` (screenshots).

## What was done

1. **Export** (`export.ts`). For Boulder, Cambridge and Tempe it runs the model at defaults (sprawl repair, the Courtyard
   city profile, default network settings) and builds all three generators' networks with `planNetwork`. It writes line
   segments with each segment's load (share of the busiest) and crosstown flag, the stops, the core, the plan's centers
   and the generator inputs. Local meters become lon/lat by adding the manifest extent's south-west corner (`extent[0]`,
   `extent[1]`) to get UTM and inverting the UTM zone from `crs` with `fromUtm` in `web/src/live/geo.ts`. The shared
   loader (`analysis/sensitivity/lib/load.ts`) does not read `roadgraph.bin`, so the script parses it with the app's
   `parseRoad`; without it a repaired city would route on the walk graph and the networks would differ from the app's.
   Run time: about 3 s for all nine.
2. **Convert** (`convert.mjs`). See "Decomposition" below.
3. **Render** (`index.html` + `main.js` + `styles.js`, bundled by esbuild into `dist/bundle.js`, which is git-ignored;
   `npm install && npm run build`, then serve the folder statically and open `index.html?city=boulder&gen=ot`).
4. **Compare** (`shots.cjs`). For each city and generator: the app's overlay (plan view, panels hidden, Advanced level)
   and the transitive.js render. Screenshots are in `shots/<city>-<generator>-app.jpg` and
   `shots/<city>-<generator>-schematic.jpg` (18 JPEGs, all under 300 KB, the largest 161 KB).

## Decomposition: links to routes

The networks are bags of 200 to 800 short segments, with no notion of a route.

1. Weld segment ends within 1 m into nodes; keep one edge per node pair (the busiest load).
2. Cut the graph into **chains**: maximal paths whose interior nodes all have degree 2. Their ends are terminals
   (degree 1) or junctions (degree 3 or more). Each chain gets the length-weighted mean load of its edges.
3. At every junction, pair up the incident chains into **through-routes**. A pair costs its turn angle (0 for straight
   on) plus 0.6 per load class of difference plus 0.8 when one is crosstown and the other is not. Pairs are taken
   greedily, cheapest first, and never across a turn sharper than about 110 degrees from straight. A trunk therefore
   runs through a junction and the lighter branches end at it.
4. Short stubs (under 700 m) fold into the route they leave, as a second pattern of that route.
5. A route's load class is its length-weighted load, binned like the app (`floor(load * 5)`). A route is crosstown when
   most of its length is.
6. **Stops.** Every terminal and junction is a stop (so a pattern never skips a transfer). The model's own stops snap
   to the nearest node within 60 m, unless a junction or terminal stop is within 150 m. Stops within 100 m of each
   other merge. A stop within 350 m of a plan center takes the center's name; the others are unlabeled. Degree-2 nodes
   without a stop are dropped: transitive.js draws straight between stops, and its schematic layout takes over from there.

transitive.js data: `route_id`/`route_short_name` `R<n>` ordered by load times length, `route_type` 3, a palette color
(12 colors, repeating after that), one pattern per chain sequence, `render: true` (otherwise patterns draw only when a
journey uses them). The extra fields `load_class` and `crosstown` ride along on the route object and drive the styles.

| | km | routes | patterns | stops | routes by load class 0/1/2/3/4 | crosstown routes |
|---|---|---|---|---|---|---|
| Boulder four-step | 54.1 | 20 | 26 | 79 | 17/1/2/0/0 | 1 |
| Boulder slime mold | 31.5 | 6 | 9 | 43 | 2/4/0/0/0 | 1 |
| Boulder optimal transport | 37.5 | 10 | 14 | 54 | 3/3/3/1/0 | 1 |
| Cambridge four-step | 58.6 | 36 | 61 | 112 | 31/3/1/1/0 | 13 |
| Cambridge slime mold | 16.5 | 4 | 4 | 29 | 1/1/2/0/0 | 1 |
| Cambridge optimal transport | 17.1 | 7 | 13 | 31 | 0/6/0/0/1 | 0 |
| Tempe four-step | 110.5 | 37 | 46 | 158 | 32/3/1/1/0 | 11 |
| Tempe slime mold | 35.4 | 10 | 13 | 50 | 8/1/1/0/0 | 3 |
| Tempe optimal transport | 30.3 | 6 | 16 | 51 | 1/3/0/2/0 | 1 |

Two things in this table matter for the design.

- **Four-step networks fragment into many routes** on gridded cities (36 in Cambridge, 37 in Tempe). The generator builds
  its lines out of a budget of independent corridor links, so there is no trunk to follow through junctions; the pairing
  finds short straight runs instead. Slime mold and optimal transport give 4 to 16.
- **The app's five load classes are linear in load / max load**, which puts nearly every four-step route in class 0 (the
  busiest link dominates, and loads fall off fast). Class widths read well only after a different binning: by quantile
  of length-weighted load, or by log load. This holds in the app today too, where most four-step lines draw at the
  minimum width.

## Does it work: what installed, what failed

transitive.js installs and runs, with four snags, in the order they surface.

1. **The npm name is `transitive-js`, not `transitive.js`.** `npm view transitive.js` is a 404. `transitive-js@0.14.1`
   (published 2022-06-27) is current; the package `transitive` is an unrelated 2013 stub. 
2. **The ES module build does not bundle.** `dist/transitive-js.esm.js` imports `lodash-es`, which is not a dependency.
   esbuild: `Could not resolve "lodash-es"`.
3. **The CommonJS build also needs an undeclared package**: `require("lodash")`. `npm install --save-dev lodash` fixes
   it (the page uses the CommonJS build, `--main-fields=browser,main`).
4. **`debug@2` resolves to its Node build** under esbuild's default `main` field order and pulls in `fs` and `net`. The
   `browser` main field fixes it. Also, with `"type": "module"` in `package.json`, esbuild's Node interop makes the
   default import `{ default: Transitive }`, which failed at runtime as `Tg.default is not a constructor`; the
   prototype's `package.json` is not `type: module` for that reason.

No fallback to an older version was needed. With those four settings the library renders in current Chromium
(Playwright) in 25 to 146 ms per network (the largest, Cambridge four-step, at the top of that range).

Not tried: **a Leaflet basemap underneath**. That needs the separate `Leaflet.TransitiveLayer` plugin to track the map's
pan and zoom, and the screenshots would need tile or image-overlay data. More importantly it
would not answer the question, because the library re-lays the network out on a grid and the straight roads moved:
a basemap would show the schematic line sitting hundreds of meters from the street it stands for.

## Readability

Screenshots: `shots/<city>-<generator>-schematic.jpg` against `-app.jpg`.

- **Lines and transfers are distinguishable.** Each route gets its own color, routes that share a corridor are bundled
  and offset into parallel strips (Boulder four-step R1 and R6 run side by side down the main corridor), and every
  junction or terminal is a ringed white disc. In the app a transfer is not drawn at all: two lines that cross look like
  one network, and the only symbol is a ring on every stop.
- **Overlaps are resolved.** In the app, four-step on Cambridge draws the corridors that converge on the core as one heavy blue
  bundle that reads as a single line. The schematic fans them into labeled parallel lines.
- **Geography is not kept.** The renderer snaps to a grid (octilinear, with a few degrees of freedom) and spaces stops
  evenly, so distances shrink in the dense core and expand at the edges. Boulder's NE branch and the Tempe slime-mold
  grid read cleanly but they are not where they are on the map. A schematic is meant to work like that; it means this view
  stands apart from the 3D scene instead of sitting on top of it.
- **Generators read the same.** All nine look like transit maps made by one hand, and the method shows in the number
  of routes (few for optimal transport and slime mold, many for four-step) rather than in a style. That is the desired
  outcome, with the caveat that four-step on grid cities (Cambridge, Tempe) is a busy map of 36 to 37 routes whose
  12-color palette repeats, so two routes can share a color.
- **Weak spots.** Distinct stop ids 100 to 150 m apart are drawn as two adjacent discs where we would want one (we merge
  within 100 m only). Line labels (`R1` bubbles) repeat often along a route. Labels only appear for stops at named centers;
  there is no label collision handling beyond the library's own. The default widths in
  `styles.js` (4, 6, 8, 11, 14 px) were chosen by eye.

## Practicalities

| | transitive.js | Our renderer today |
|---|---|---|
| License | MIT | n/a |
| Bundle (as built here) | 394 KB minified, 128 KB gzip, with d3 v3 and lodash | app `index` chunk 943 KB, 266 KB gzip (so +48% gzip) |
| Install tree | 11 direct dependencies, 537 packages installed; `measure-text` pulls in `babel-cli@6`; `npm audit --omit=dev` reports 105 advisories (none in the bundled code; all in the build-time tree) | |
| Maintenance | last commit 2022-05-16; only dependabot branches since; undeclared dependencies (above) | |
| Dependencies' age | d3 v3.5 (2015), svg.js 2.x, component-* packages | three.js current |
| Frame | SVG in a Spherical Mercator lon/lat frame; its own d3 zoom and pan; no rotation or tilt | local meters, tilt, rotation, terrain draping |
| Output access | only the DOM/SVG; no API for the laid-out polylines | we own the geometry |

**SVG against our scene.** The library lays the network out in screen pixels (it re-lays out on every zoom) and does not
expose polylines. So path (c), an SVG texture on a ground plane, would have to rasterize the SVG at one zoom: it goes
blurry or needs a redraw on each camera change, and the schematic's displaced geometry would float off the streets of
the terrain it is draped on. Path (a) is the straight fit: a separate 2D element.

## Recommendation

**Path (b): port the techniques into our own renderer, not the library.** In the order of what they give us:

| Technique | Where it comes from | Cost |
|---|---|---|
| Decomposition of links into routes (above) | our code, from `convert.mjs` | small, and the one that matters most |
| Width in few classes, shared stop, terminal and transfer symbols | `styles.js` here | small |
| Parallel offset of routes that share a corridor | library's edge-bundling | medium |
| Octilinear grid snapping (optional, schematic mode only) | library's layout | large |

Why not (a) or (c).

- **(a)** works, and is the cheapest way to get the picture above in the app (about a week with a toggle and a panel),
  but it adds a 128 KB gzip dependency that is unmaintained and has the four install snags above, a second view that
  duplicates the transit layer, and no tie to the 3D camera, terrain or inspector. If we want a schematic panel anyway,
  we can add it after (b), fed by the same route decomposition.
- **(c)** gives the worst of both: blurry under tilt, geometry displaced from the ground it sits on, and no picking.

Why (b). Most of the readability gain comes from three things that do not need the library's layout: routes (so lines
have identities and transfers exist), parallel offset (so overlaps resolve), and a single legend (class widths and
symbols). All three work on the true geometry, so they drape on the terrain, follow tilt and rotation, and keep the
lines on their streets. What we give up is octilinear straightening; keep that as the optional step 4 and use the
library, in a throwaway 2D panel, as the reference for how it should look.

### Next steps and estimate

1. **Route decomposition in `web/src/sim/`** (`routes.ts`): the algorithm in `convert.mjs`, in TypeScript, as a pure
   function of `TransitNetwork` that returns routes (ordered polylines, load class, crosstown flag, stops, transfer
   and terminal nodes). Presentation only: it does not feed back into the network, metrics or comparisons, and a test
   pins that (the network's JSON before and after, byte for byte) and that every segment lands in exactly one route.
   Run it on the main thread or in the worker's `onNetwork`. **About 2 days**, with tests on the nine networks here as
   fixtures.
2. **Class binning.** Replace `floor(load * 5)` with quantile or log classes (a test per generator that all five classes
   are used on the three cities). **0.5 day.**
3. **Renderer** (`web/src/scene/transit.ts`): draw routes instead of segments, one color per route within a shared
   palette (more than 12 colors, or pairs of hue and darkness) with the method named in the legend; offset parallel
   routes by half a line width perpendicular to the shared corridor; stop, terminal and transfer sprites. **About 3 days.**
4. **Legend and docs** (`legend.ts`, `docs/concepts/transit.md`, and the transit tutorial's screenshots). **1 day.**
5. **Optional: schematic mode** by snapping route polylines to an octilinear grid in plan view only (the library's
   approach: snap vertices to a grid, route edges at 0, 45 and 90 degrees, resolve the crossings), or a 2D panel using
   transitive.js on the same routes. **3 to 5 days**, and only if the true-geometry version is not enough.

Total for the shippable core (steps 1 to 4): about **6.5 working days**. Done-when from the issue (all three generators
read as clean schematic networks on Boulder, Cambridge and Tempe, before and after screenshots) is met by steps 1 to 4
for Boulder and Tempe; Cambridge four-step needs a decision on route count (see the table), such as merging routes
under a length threshold or drawing only trunk routes above a load class in a dense city.

## Proposed legend: one visual language for all three generators

The method is named by the legend title (for example "Transit: optimal transport, 6 routes, 30 km") and not by color or
drawing style.

| Element | Symbol |
|---|---|
| **Route** | Its own color from a shared categorical palette, with a short label (`R1`) at a bubble every few kilometers. The color tells routes apart; it does not carry the method. |
| **Width class** | Five classes by load, binned by quantile within the network: 4, 6, 8, 11, 14 px (screen pixels, as now). The legend shows the five widths with the load ranges they stand for ("busiest fifth of the load", and so on). |
| **Crosstown link** | Dashed (14 px dash, 5 px gap) at the route's class width, replacing the lighter shade. Dashes survive a gray-scale printout where a lighter tint does not. |
| **Stop** | Small white disc with a dark ring (about 6 px), shown from the neighborhood zoom level in. |
| **Terminal** | A larger disc (about 10 px) with the same ring and a 2.5 px stroke. |
| **Transfer** | The terminal disc where two or more routes meet; the core's transfer point keeps its target symbol (the white disc with a colored center) so the through-core share has a mark. |
| **Parallel routes** | Offset side by side, with a 1 px white gap, in order of load from the inside. |
| **Labels** | Only for centers and transfers: the center's name from the plan; route labels in bubbles on the line. No stop ids. |
| **Inputs** (zones, attractors, origins) | Unchanged: squares sized by weight, drawn under the lines, faint when there are more than 200. |

## Reproduce

```
cd analysis/transit-schematic
npx --yes tsx@4 export.ts          # needs web/node_modules (npm ci in web/)
node convert.mjs
npm install && npm run build      # no lockfile is committed; transitive-js is pinned to 0.14.1
python3 -m http.server 5209 --bind 127.0.0.1 &          # then open http://127.0.0.1:5209/index.html?city=boulder&gen=ot
# app screenshots need the dev server: (cd ../../web && npx vite --port 5208 --strictPort)
NODE_PATH=$(npm root -g) node shots.cjs boulder cambridge tempe
```
