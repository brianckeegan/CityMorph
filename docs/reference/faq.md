# Frequently asked questions

## What City Morph is

**Is it a forecast?**
No. It is a thinking tool. It shows where a chosen number of new residents could live under a stated set of
priorities, following the regional method of Tachieva's *Sprawl Repair Manual* (2010). It does not predict what a city
will do, and it does not model the market, prices, schedules or politics.

**Why Boulder?**
It is the default because the model was built and calibrated on it. Eleven peer cities were chosen from the
similar-to-Boulder cohort in charting-boulder to vary in landform and sprawl pattern; see [Cities](cities.md).

**Where does the plan's data come from?**
OpenStreetMap, USGS terrain, FEMA flood zones, wildfire risk, aviation noise and Census counts; see
[Data and credits](credits.md) and [the data pipeline](../architecture/pipeline.md).

## The numbers

**How good is today's population?**
It is *estimated* from OpenStreetMap building footprints and levels: 110 m2 per resident in detached homes, 48 m2 in
attached homes, 28 m2 in dorms, and job densities by building type. For Boulder that gives about 114,000 residents
against about 108,000 in the 2020 Census. Five of the twelve cities are within 10% of their Census count (Boulder,
Ann Arbor, Cambridge, Fort Collins and Baton Rouge). Berkeley is 25% low and New Haven 58% low, and Madison,
Chapel Hill, Pasadena, Tempe and Eugene are 10% to 35% high, where homes are larger per resident than in Boulder. See
[Cities](cities.md#how-far-the-estimates-are-from-the-census).

**Can I use the Census count instead?**
Yes: **Calibrate to Census** (Advanced) scales today's residents so the total matches. See the
[tutorial](../tutorials/advanced-plans.md#3-calibrate-to-the-census) and [Population](../concepts/population.md).
A city whose estimate is more than 20% above or below the Census count opens with calibration on.

**What size are new homes?**
85 m2 gross with 2.1 people per household (existing homes are counted at 2.3).

**Why do the Today and Repaired metrics barely differ for some scenarios?**
Boulder is tightly bounded by open space and already compact in places, and the growth target and the Step 2
protections decide most of the plan. Compare the scenarios in the [Intermediate tutorial](../tutorials/intermediate.md).

**Why are the 3D prisms so tall?**
Regional prisms are drawn 3 times taller than life so changes read from afar. Below about 4 km the view switches to
real building footprints and illustrative new buildings; those massings are illustrative too, and the metrics come
from the cell model, not from the boxes.

## Hazards

**How does it treat flood risk?**
FEMA flood mapping is used where it exists. Where FEMA has not mapped (Zone D or no coverage; Pasadena's foothills,
say), a terrain estimate takes over: land within 2.5 m of the nearest OSM river or stream by elevation, and within
300 m of it, counts as 100-year land and is labeled as an estimate. It is a screening aid, not a flood model: the
"nearest" stream is the nearest by distance, not along the flow path, and channels missing from OSM give no estimate.
See [Hazards](../concepts/hazards.md) and [Validation](validation.md).

**What does "exposed" mean?**
Exposure is a share of each 100 m cell, and homes are assumed spread evenly across it. A cell joins a retreat once
15% of it is exposed. A cell exposed to several hazards splits its retreat among them.

**Which wildfire layer?**
The default is the Wildfire Risk to Communities *transmission zone*: wildland vegetation that carries fire to homes.
*Plus directly exposed* also counts land directly exposed to it, which takes in Boulder's foothill neighborhoods. Its
values are relative indices, because the public image service rescales the published rasters for display.

**What are the default nuisance buffers?**
Airports, ports, wastewater and power plants 300 m; landfills 500 m; land at 60 dB or more of aviation noise.
Industrial land is not a nuisance by default, because retrofitting it is a core sprawl-repair move and OSM does not
tell light industry from heavy. Aviation noise is a 24-hour average (LAeq), not the day-night level (DNL) the FAA uses
for its 65 dB guideline.

There is one **Nuisance buffer** slider with a picker for the kind (industry, airport, port, landfill, wastewater plant, power
plant). Each kind keeps its own distance, so these defaults hold until you pick that kind and move the slider. Industry is
first in the picker, because it carries most of the effect of the six; its default stays off.

**What about hospitals and schools?**
Hospitals and emergency stations are quasi-nuisances: default buffers of 150 m (hospital; 300 m around a helipad),
100 m (fire station) and 75 m (police station), a Step 2 weight of 0.3, no retreat and no ban on homes. The facilities
stay: cells that are mostly a facility take no new floor. School grounds and, in sprawl repair, existing parks are
ineligible for development.

**Is flood mitigation an engineering design?**
No. It screens by distance to the creek, with no flood depth. Mitigated land stays a residual risk.

**Does retreat work on a clean slate?**
Not as a transfer, since a clean slate has nothing to move. A retreat slider above 0 keeps new homes off that
hazard's land
([#17](https://github.com/brianckeegan/CityMorph/issues/17) tracks the rest).

## Plans and models

**Are the growth models calibrated?**
No. The transect rings and intensities are assumptions, not calibrated to real cities. The fractal dimension is
measured on a 200 m lattice over boxes up to 3.2 km, so it reads lower than the 1.7 of large, unbounded DLA clusters.
City limits and protected land dominate the form in tightly bounded cities such as Boulder. See
[Growth models](../concepts/growth.md).

**What happened to the other growth models?**
There were seven. Three remain: directed aggregation (which folds diffusion-limited aggregation, dielectric breakdown
and ballistic aggregation into one family), simulated annealing, and gravity with springs. A saved setting that names a
removed model opens as directed aggregation.

**Are the transit networks service plans?**
No. They are sketches for comparing methods. Trips are estimated from where people live and work, not from survey data.
There are no frequencies, transfers or capacity limits. See [Transit networks](../concepts/transit.md).

**Why does the clean slate walk differently?**
Its walking distances follow its own idealized grid (straight-line distance plus a 15% detour, around water and steep
ground), not today's street network.

## Using the app

**Why can some sliders go "the other way"?**
At the Intermediate and Advanced levels, *New residents to welcome*, *Move outlying residents to centers* and *Move
people out of hazard zones* also run below *None*, in a different track color and with "Provocation" in the label.
They exist to show the cost of the opposite choices: a city that shrinks, residents who move out to the edge and
new homes built on flood, wildfire and nuisance land. The model keeps the population at today's plus the target,
and the metrics show the consequence (for example more developed land and paving, or more residents in the
floodplain). They are provocations, not recommendations: the *Sprawl Repair Manual* argues for the other direction.
Beginner hides them, and each slider keeps its default of "None".

**Why do I see so few controls?**
You are probably at the Beginner or Intermediate level. See [Switch level](../howto/levels-and-tours.md).

**Can I save or export my plan?**
Yes. **Copy link** in the header copies a link that restores the city, plan, settings and camera, and **Export JSON** and **Export CSV** download the results; see [Share a view](../howto/share-a-view.md) and [Export and compare results](../howto/export-and-compare.md).

**Can I load my own city?**
Yes, any US city up to about 20 km across: [Other cities](../tutorials/other-cities.md). A live build lacks wildfire,
aviation noise, view corridors and the Census calibration.

**Does it work on a phone?**
Yes: [Use touch gestures](../howto/touch.md).

**What was City Morph called before?**
CivicMorph, until December 2026 ([#47](https://github.com/brianckeegan/CityMorph/issues/47)). GitHub redirects the old
repository address; the old site address, `www.brianckeegan.com/CivicMorph/`, does not.
