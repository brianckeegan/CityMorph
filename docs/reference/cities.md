# The twelve prebuilt cities

Boulder is the default. Eleven peers come from the similar-to-Boulder cohort in
[charting-boulder](https://github.com/brianckeegan/charting-boulder/blob/main/2025-06%20Population/similar-boulder.json),
chosen to vary in landform and sprawl pattern. Pick one from the header, or open `?city=<slug>`. The presets
are defined in `pipeline/citymorph_pipeline/cli.py` (`PRESETS`).

| City | Slug | Landform | Protected backdrop (view from) | Estimate | 2020 Census | Jobs (est.) | Bundle |
|---|---|---|---|---|---|---|---|
| Boulder, CO | `boulder` | Mountain front, creeks, Blue Line | Flatirons (W) | 92,818 | 108,250 | 124,382 | 20 MB |
| Ann Arbor, MI | `ann-arbor` | Huron River valley | none | 115,482 | 123,851 | 96,464 | 17 MB |
| Cambridge, MA | `cambridge` | Charles River, dense and small | none | 116,559 | 118,403 | 145,754 | 16 MB |
| Berkeley, CA | `berkeley` | Bay shore to hills | Berkeley Hills (E) | 88,405 | 124,321 | 72,138 | 19 MB |
| Madison, WI | `madison` | Isthmus between lakes | none | 253,592 | 269,840 | 222,617 | 49 MB |
| Chapel Hill, NC | `chapel-hill` | Piedmont creeks, college town | none | 63,523 | 61,960 | 41,122 | 12 MB |
| Pasadena, CA | `pasadena` | Foothills and Arroyo Seco | San Gabriel Mountains (N) | 137,569 | 138,699 | 94,439 | 34 MB |
| Fort Collins, CO | `fort-collins` | Foothills, Poudre floodplain | Horsetooth foothills (W) | 158,531 | 169,810 | 91,673 | 32 MB |
| Tempe, AZ | `tempe` | Desert flats, Salt River | none | 199,255 | 180,587 | 199,595 | 25 MB |
| Eugene, OR | `eugene` | Willamette valley, buttes | Spencer Butte & South Hills (S) | 182,573 | 176,654 | 119,805 | 30 MB |
| New Haven, CT | `new-haven` | Harbor on Long Island Sound, port | none | 52,950 | 134,023 | 79,372 | 20 MB |
| Baton Rouge, LA | `baton-rouge` | Mississippi River, industrial port, flat | none | 233,676 | 227,470 | 230,513 | 57 MB |

*Estimate* is the OSM-based baseline population; *Census* is the 2020 count for the place, for reference. Bundle size is
the folder on disk (about a third of that gzipped). Figures are read from `web/public/data/cities.json`, and change
when the data is rebuilt.

## How far the estimates are from the Census

The model's baseline is the OSM estimate, which uses Boulder-calibrated floor area per resident. Nine cities fall
within 10% of the Census count (Ann Arbor, Cambridge, Madison, Chapel Hill, Pasadena, Fort Collins, Eugene, Baton Rouge
and Tempe at the edge, 10% high). Boulder is 14% low, Berkeley is 29% low and New Haven is 60% low (see below). Building
levels are tagged on only 1% to 7% of residential buildings in most of these cities, so the estimate follows default
levels by building type (a house 1.3, apartments 2, other untyped homes 1.5), and no single default fits every city.
The default growth target is about a quarter of each city's estimated population. The **Calibrate to Census** switch scales the estimate to the Census count (see
[Population, jobs and Census calibration](../concepts/population.md)).

## Port cities and Overture fill

New Haven and Baton Rouge are the two port cities (seaports appear in their extents, so port retreat can be
exercised). OSM maps only about 20,000 buildings in Baton Rouge, so both presets are built with
`--fill-buildings overture`. That brings Baton Rouge from 77% below the Census count to 5% above, but adds almost
nothing in New Haven: OSM already maps 78,000 buildings there, and the shortfall comes from untagged building
heights. Any city whose estimate is more than 20% above or below the Census count carries `calibrateByDefault` in its
manifest, and the app opens it with calibration on: Berkeley and New Haven today.

## Other cities

Any other US city up to about 20 km across can be built [live in the browser](../architecture/live-builds.md), or with
`citymorph-build --place` ([CLI](cli.md)). To make one a preset, see [Adding a city](../contributing.md#adding-a-city).
