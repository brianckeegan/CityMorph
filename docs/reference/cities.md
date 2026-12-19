# The twelve prebuilt cities

Boulder is the default. Eleven peers come from the similar-to-Boulder cohort in
[charting-boulder](https://github.com/brianckeegan/charting-boulder/blob/main/2025-06%20Population/similar-boulder.json),
chosen to vary in landform and sprawl pattern. Pick one from the header, or open `?city=<slug>`. The presets
are defined in `pipeline/citymorph_pipeline/cli.py` (`PRESETS`).

| City | Slug | Landform | Protected backdrop (view from) | Estimate | 2020 Census | Jobs (est.) | Bundle |
|---|---|---|---|---|---|---|---|
| Boulder, CO | `boulder` | Mountain front, creeks, Blue Line | Flatirons (W) | 113,684 | 108,250 | 124,382 | 20 MB |
| Ann Arbor, MI | `ann-arbor` | Huron River valley | none | 132,479 | 123,851 | 96,464 | 17 MB |
| Cambridge, MA | `cambridge` | Charles River, dense and small | none | 123,160 | 118,403 | 145,754 | 16 MB |
| Berkeley, CA | `berkeley` | Bay shore to hills | Berkeley Hills (E) | 93,587 | 124,321 | 72,138 | 19 MB |
| Madison, WI | `madison` | Isthmus between lakes | none | 298,115 | 269,840 | 222,617 | 49 MB |
| Chapel Hill, NC | `chapel-hill` | Piedmont creeks, college town | none | 73,878 | 61,960 | 41,122 | 12 MB |
| Pasadena, CA | `pasadena` | Foothills and Arroyo Seco | San Gabriel Mountains (N) | 187,669 | 138,699 | 94,439 | 34 MB |
| Fort Collins, CO | `fort-collins` | Foothills, Poudre floodplain | Horsetooth foothills (W) | 169,695 | 169,810 | 91,673 | 32 MB |
| Tempe, AZ | `tempe` | Desert flats, Salt River | none | 218,547 | 180,587 | 199,595 | 25 MB |
| Eugene, OR | `eugene` | Willamette valley, buttes | Spencer Butte & South Hills (S) | 226,888 | 176,654 | 119,805 | 30 MB |
| New Haven, CT | `new-haven` | Harbor on Long Island Sound, port | none | 56,172 | 134,023 | 79,372 | 20 MB |
| Baton Rouge, LA | `baton-rouge` | Mississippi River, industrial port, flat | none | 238,154 | 227,470 | 230,513 | 57 MB |

*Estimate* is the OSM-based baseline population; *Census* is the 2020 count for the place, for reference. Bundle size is
the folder on disk (about a third of that gzipped). Figures are read from `web/public/data/cities.json`, and change
when the data is rebuilt.

## How far the estimates are from the Census

The model's baseline is the OSM estimate, which uses Boulder-calibrated floor area per resident. Five cities fall
within 10% of the Census count (Boulder, Ann Arbor, Cambridge, Fort Collins and Baton Rouge). Madison and Chapel Hill
are 10% and 19% high, Pasadena, Eugene and Tempe are 21% to 35% high (homes are larger per resident than in
Boulder), Berkeley is 25% low and New Haven is 58% low (see below). The default growth target is about a quarter of each city's estimated
population. The **Calibrate to Census** switch scales the estimate to the Census count (see
[Population, jobs and Census calibration](../concepts/population.md)).

## Port cities and Overture fill

New Haven and Baton Rouge are the two port cities (seaports appear in their extents, so port retreat can be
exercised). OSM maps only about 20,000 buildings in Baton Rouge, so both presets are built with
`--fill-buildings overture`. That brings Baton Rouge from 77% below the Census count to 5% above, but adds almost
nothing in New Haven: OSM already maps 78,000 buildings there, and the shortfall comes from untagged building
heights. Any city whose estimate falls more than 30% short of the Census count carries `calibrateByDefault` in its
manifest, and the app opens it with calibration on: New Haven today.

## Other cities

Any other US city up to about 20 km across can be built [live in the browser](../architecture/live-builds.md), or with
`citymorph-build --place` ([CLI](cli.md)). To make one a preset, see [Adding a city](../contributing.md#adding-a-city).
