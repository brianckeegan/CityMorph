# The 15-minute city overlay

The 15-minute city (Carlos Moreno and colleagues, 2021) asks that everyone reach six everyday functions within a
short walk or ride of home: **living, working, commerce, health care, education, and entertainment and
recreation**. City Morph measures that for every city, always, and offers it as an *overlay*: a switch under
**Overlays** in the settings panel that stacks on the seven steps rather than replacing them. This page describes the
code as it is (`web/src/sim/overlays/access.ts`; the research behind the choice is in the
[alternative frameworks](alternatives.md) report, section 2.5).

**The exact rules** are in the model specification: [Everyday access](../reference/model/rules.md#everyday-access), [Access hubs](../reference/model/rules.md#access-hubs). Decision trees: [Which cells count as having access to an everyday need](../reference/model/decisions.md#which-cells-count-as-having-access-to-an-everyday-need), [Where access hubs go](../reference/model/decisions.md#where-access-hubs-go). Fixed values: [Numbers](../reference/model/numbers.md#simoverlaysaccessts). This page explains the
reasons behind them.

## The measure (always on)

For each function, the cells that supply it are the *sources*. A multi-source Dijkstra on the walk graph
(`walkgraph.bin`, the same street network the centers' walk sheds use) gives every cell its network distance to the
nearest source. The mode sets the speed, so a time limit becomes a distance:

| Mode | Speed | 15 minutes reaches |
|---|---|---|
| Walk | 80 m per minute (about 5 km/h) | 1,200 m |
| Bicycle | 240 m per minute (three times walking) | 3,600 m |

The threshold runs from 10 to 20 minutes. The bicycle uses the same streets, so it is a speed factor, not a bike
network. A city without a walk graph falls back to straight-line distance on the grid times 1.3.

The figures reported, for today's city and for the plan:

- the share of residents who reach **every chosen function** within the threshold (the headline meter);
- the share of residents who reach each function;
- the hectares of homes' land that lack each function, "the missing categories by area";
- per cell, how many functions are within reach, which the **Access gaps** map layer shows (homes only; pale where
  few are within reach, deep teal where all are).

Residents are today's residents (`pop0`) for today, and the plan's residents for the proposed city. These figures show
with the overlay **off**, and computing them changes none of the numbers the seven steps produce (a test compares
Boulder, Tempe and Madison, and the clean slate and growth plans, against runs recorded before the overlay existed).
Today's distances are cached per city, mode and threshold, so the measure costs a plan run a few tens of
milliseconds.

## Where each function comes from

Every city bundle has the data for a first version, so the overlay works in all twelve cities. Each function is a
*proxy* from fields the bundles already carry, or, with the OpenStreetMap amenity counts, from real amenities. Both count
civic cells (at least half civic land, see [Sectors](seven-steps.md#civic-and-institutional-land-ci)) of schools and
universities as education, and of hospitals and clinics as health care:

| Function | Proxy (every bundle) | With OpenStreetMap amenity counts (`am_*` fields) |
|---|---|---|
| Living | Cells with homes: a house's worth of residential floor area, or two residents | Same |
| Working | Cells with at least 10 jobs (`jobs0`, estimated from building floor area and type) | Same |
| Commerce | Cells at least a quarter commercial land use (`lu_com`), or with two or more mapped shops, offices and services (`poi`) | Cells with a supermarket, convenience store, greengrocer, bakery or marketplace (`am_grocery`) |
| Health care | Hospital grounds (`d_hospital_min`, inside the cell), and civic cells of hospitals and clinics. The bundles hold no clinics, so this is the thinnest proxy: few residents live within 15 minutes of a hospital | Cells with a pharmacy (`am_pharmacy`) or a clinic, doctor or dentist (`am_clinic`), hospital grounds, and civic cells of hospitals and clinics |
| Education | School grounds (`school`), and civic cells of schools and universities (`civic`, `civic_kind`) | School grounds, civic cells of schools and universities, and cells with a library (`am_library`) |
| Recreation | Parks (a quarter of the cell) and open space that is not farmland (half of the cell) | Same, and cells with a cafe, restaurant, bar, pub (`am_food`), cinema, theater, arts or community center (`am_culture`) |

The pipeline module `pipeline/citymorph_pipeline/amenities.py` writes the six `am_*` count fields from a targeted
OpenStreetMap query (shops, pharmacies, clinics and doctors, libraries, food and drink, culture), and `poi`, the activity
centers and every other field are unchanged. The app uses them whenever a bundle has them and falls back to the proxies
when it does not. All twelve shipped bundles carry them, and so does a city built in the browser
(see [live city builds](../architecture/live-builds.md)), which counts the same kinds by the same cell rule; to add them to bundles you already have, without a rebuild, run
`python -m citymorph_pipeline.amenities --all` (see the [command-line reference](../reference/cli.md)).

**Living is always met.** A cell with two residents supplies homes to itself, so every resident has the function at distance 0, today
and in every plan. It stays in the list because Moreno's six include it, but the headline figure in practice asks for the other five.
The model does not test whether there is a choice of homes nearby, or whether they are affordable.

Each function is one yes or no per cell, so a cell that several sources describe (a school with a library, a hospital
with a pharmacy) is still one destination. A bundle without the civic layer or the `am_*` fields behaves as before.

## What a plan's centers supply

A plan's centers bring functions to their surroundings, so the *proposed* distances combine today's sources with the chosen
centers (a center's distance row is the walking network distance the model already computes):

- with the overlay **off**, every chosen center supplies **commerce and work**: its ground-floor retail and offices;
- with the overlay **on**, each center supplies its tier's full mix of uses. A neighborhood center adds living,
  education and recreation; a town or regional center supplies all six, health care included.

### Clean slate and growth plans

These plans erase today's shops, offices, clinics and libraries, so today's sources do not count. The sources are what the
plan itself lays out, inside the city limits:

| Function | What counts |
|---|---|
| Living | Cells where the plan houses at least two residents |
| Working | Every center, and civic land the plan keeps with at least 10 of today's jobs |
| Commerce | Every center |
| Health care | Town centers and civic cores, and the hospitals and clinics on land the plan keeps |
| Education | Every center, and the schools and universities the plan keeps |
| Recreation | Every center, view parks, and dry land the plan leaves unbuilt that is not farmland |

Every center supplies its tier's full mix, whether the overlay is on or off, because a new city's centers are planned with
those uses. So the switch changes nothing in these plans, and there are no hubs. **This is an assumption, not a result:** it
says how far people would be from a school or clinic if each center got one. In sprawl repair with the overlay off, a center
counts for shops and jobs only, so the plans' figures are not a like-for-like comparison.

Distances cross the plan's own walkable ground, as its centers' distances do, not today's streets.

A function that nothing in the plan supplies reads **not modeled**, and so does *Reach all six*. No prebuilt city shows this at
the default settings.

At the defaults (+25,000 residents) in Boulder, 55% of residents reach all six on the clean slate and about 42% in the growth
plan (59% today). Health care is the function that holds both back, with commerce in the growth plan, which has few centers.

## Access hubs (overlay on, sprawl repair)

With the switch on, Step 3 adds small mixed-use *hubs* after it has chosen the centers, under a **land budget** in units: a
neighborhood hub costs 1 and a town hub, which also holds a clinic, costs 2 (default 6, up to 12; 0 only upgrades
the centers' mix). The choice is greedy and deterministic:

1. For each candidate cell on developed land, with a Step 2 penalty under 0.5, off hospital and station grounds, at
   least 500 m from every other center, and off the land [Right-sizing](right-sizing.md) empties, count the residents within reach (a box about two-thirds of the threshold wide each
   way) who lack each function the hub would supply. These are today's residents: Step 3 runs before new homes are placed, so a hub can miss
   the places where growth goes, while the figures score it on the plan's residents. A resident whose every missing function the hub supplies counts for
   two more, which favors completing a neighborhood.
2. Take the candidate and tier with the highest gain per unit of budget, if it clears a small minimum.
3. Update the distances exactly (one Dijkstra from the hub) and repeat until the budget is spent or nothing helps.

Each hub is added to the chosen centers (id `h<cell>`; it can be removed from the center list like any other, and restored from the Dropped group), so
the zoning, density, suitability and transit steps that follow treat it as a center. The access functions then
read the same plan: nothing in the overlay writes results directly.

**A hub is assumed to open.** It supplies its functions whether or not the plan adds floor area there: some hubs open in buildings that stand today. The
results say how many hubs get no new floor area in their cell or the eight around it. With no new residents, that is all of them.

## Stacking with other overlays

The overlay reads only what the earlier steps produce, so it combines with any of the others. The shared order is water (Step
2b), street space (before Step 3), **access (center siting, Step 3)**, right-sizing (Step 5b). Access runs after the water-led
and street-space overlays have shaped the land and the streets. Right-sizing ranks the land before hubs are placed, so no hub goes where it empties. The
metric uses whatever walk graph and residents the plan has by then.

## Settings

| Setting | Share key | Range |
|---|---|---|
| 15-minute city | `access.on` | Off (default) or on |
| Minutes to reach everything | `access.minutes` | 10 to 20, default 15 |
| Travel by | `access.mode` | Walk (default) or bicycle |
| Access hubs | `access.hubs` | 0 to 12 land units, default 6 (sprawl repair only) |
| Functions that count | `access.categories.<function>` | Six switches, all on; at least one stays on |

The full table is in [Settings reference](../reference/settings.md).

## Not built yet

- Consolidation (#116) does not yet prefer cells with full access.
- The centers' mix of uses is not tied to the building forms of #120 (a hub's use mix could drive a use per cell).
- The bicycle travels the walk graph. A network with protected bike lanes would change who can ride.
- Travel by transit is not measured.
