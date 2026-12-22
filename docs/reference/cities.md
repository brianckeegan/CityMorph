# The twelve prebuilt cities

Boulder is the default. Eleven peers come from the similar-to-Boulder cohort in
[charting-boulder](https://github.com/brianckeegan/charting-boulder/blob/main/2025-06%20Population/similar-boulder.json),
chosen to vary in landform and sprawl pattern. Pick one from the header, or open `?city=<slug>`. The presets
are defined in `pipeline/citymorph_pipeline/cli.py` (`PRESETS`).

| City | Slug | Landform | Protected backdrop (view from) | Residents | 2020 Census | Jobs (est.) | Bundle |
|---|---|---|---|---|---|---|---|
| Boulder, CO | `boulder` | Mountain front, creeks, Blue Line | Flatirons (W) | 108,142 | 108,250 | 124,382 | 23 MB |
| Ann Arbor, MI | `ann-arbor` | Huron River valley | none | 123,676 | 123,851 | 96,464 | 19 MB |
| Cambridge, MA | `cambridge` | Charles River, dense and small | none | 118,399 | 118,403 | 145,754 | 17 MB |
| Berkeley, CA | `berkeley` | Bay shore to hills | Berkeley Hills (E) | 124,349 | 124,321 | 72,138 | 21 MB |
| Madison, WI | `madison` | Isthmus between lakes | none | 274,351 | 269,840 | 222,617 | 56 MB |
| Chapel Hill, NC | `chapel-hill` | Piedmont creeks, college town | none | 62,071 | 61,960 | 41,122 | 14 MB |
| Pasadena, CA | `pasadena` | Foothills and Arroyo Seco | San Gabriel Mountains (N) | 139,064 | 138,699 | 94,439 | 38 MB |
| Fort Collins, CO | `fort-collins` | Foothills, Poudre floodplain | Horsetooth foothills (W) | 167,409 | 169,810 | 91,673 | 36 MB |
| Tempe, AZ | `tempe` | Desert flats, Salt River | none | 180,283 | 180,587 | 199,595 | 27 MB |
| Eugene, OR | `eugene` | Willamette valley, buttes | Spencer Butte & South Hills (S) | 175,781 | 176,654 | 119,805 | 34 MB |
| New Haven, CT | `new-haven` | Harbor on Long Island Sound, port | none | 133,744 | 134,023 | 79,372 | 22 MB |
| Baton Rouge, LA | `baton-rouge` | Mississippi River, industrial port, flat | none | 226,578 | 227,470 | 230,513 | 65 MB |

*Residents* is today's population in the model: 2020 Census block counts summed over the city's cells. *2020 Census* is
the count for the place. Bundle size is
the folder on disk (about a third of that gzipped). Figures are read from `web/public/data/cities.json`, and change
when the data is rebuilt.

## Residents and the Census count

Every city is within 2% of its Census count. Madison is 1.7% over because its outline now includes land annexed after
2020. The default growth target is about a quarter of each city's population. See
[Population and jobs](../concepts/population.md) for the method and its limits.

## Port cities and Overture fill

New Haven and Baton Rouge are the two port cities (seaports appear in their extents, so port retreat can be
exercised). OSM maps only about 20,000 buildings in Baton Rouge. Both presets are built with
`--fill-buildings overture`. Residents come from the Census, so the added footprints change where residents are placed
and how many jobs are estimated, not the number of residents.

## Other cities

Any other US city up to about 20 km across can be built [live in the browser](../architecture/live-builds.md), or with
`citymorph-build --place` ([CLI](cli.md)). To make one a preset, see [Adding a city](../contributing.md#adding-a-city).
