# Validation of the hazard and nuisance layers

This note checks the wildfire, flood and aviation-noise layers in the prebuilt city
bundles against independent data. It supports the managed-retreat option
([#14](https://github.com/brianckeegan/CivicMorph/issues/14),
[#19](https://github.com/brianckeegan/CivicMorph/issues/19)). It checks the data the
app uses. It does not test the retreat model.

The bundles were read as built on 2026-12-19, for the ten cities in
`web/public/data/cities.json`. The numbers come from the scripts in
`docs/validation/` and are saved next to them as JSON, so every table can be
regenerated. Raw downloads are not committed.

## Short version

- **Wildfire:** the Wildfire Risk to Communities (WRC) layer put the burned land in
  high-hazard classes only part of the time. For the 2025 Eaton Fire, burned land was
  over-represented in the two classes the app can retreat from (83% of burned land,
  against 60% of the extent). For the 2021 Marshall Fire, the burn
  probability index put every burned cell in the lowest 70% of the extent.
  Wind-driven grass fires are the layer's blind spot.
- **Flood:** FEMA has mapped at least 96% of nine of the ten extents. Pasadena is the
  exception: 55% of its extent, mostly the San Gabriel Mountains, is unmapped. The
  terrain-based estimate (#11) is not built, so there is no second source to compare.
- **Airports:** the bundles use the DOT aviation noise map directly (not a runway
  buffer), plus an OSM distance to the airport. Buffers match the noise bands poorly:
  a radius that catches 90% of the 60 dB land is 500 m to 2,000 m depending on the
  city, and then only 17% to 66% of the buffered land is that noisy. The DOT map itself omits several small airports.
  Seaports are not validated (no prebuilt city has one).

## Wildfire

### Method

1. Perimeters came from the NIFC WFIGS Interagency Fire Perimeters service (details
   under Sources). Marshall is the 2021-12-30 discovery, Boulder County, 6,080 acres.
   Eaton is the 2025-01-07 discovery, Los Angeles County, 14,021 acres.
2. Each perimeter was projected to the bundle's CRS and rasterized at 10 m, then
   averaged into the bundle's 100 m cells to get the burned fraction of each cell.
3. The bundle fields `fire_direct` (share of the cell in WRC "direct exposure") and
   `fire_wild` (share in the "wildfire transmission zone") give the hazard class by
   area. The rest of the cell is indirect, minimal or water.
4. As a check, the four-class WRC raster was read straight from the service at 30 m
   inside each perimeter, bypassing the 100 m bundle.
5. Burned structures are OSM footprints whose centroid is inside the perimeter. Each
   takes the class of its 100 m cell (the largest share among the three classes).

Only the part of each perimeter inside the bundle extent counts: 75% of Marshall and
92% of Eaton. Marshall's eastern part, toward Superior and Louisville, is cut off.

### Burned area by hazard class

Share of burned land (area-weighted) against share of the whole extent. The app's
retreat uses these two classes: "exposed" is direct plus transmission zone.

| Fire | Class | Burned land | Whole extent | Burned / extent |
|---|---|---|---|---|
| Marshall (Boulder) | Direct exposure | 43.0% | 42.3% | 1.0x |
| | Wildfire transmission zone | 47.1% | 38.4% | 1.2x |
| | Indirect, minimal, water | 9.9% | 19.3% | 0.5x |
| Eaton (Pasadena) | Direct exposure | 16.9% | 15.1% | 1.1x |
| | Wildfire transmission zone | 65.8% | 45.3% | 1.5x |
| | Indirect, minimal, water | 17.2% | 39.6% | 0.4x |

The 30 m check agrees with the bundle. Inside the perimeters it gives, for Marshall,
42.9% direct, 47.4% transmission, 9.4% indirect and 0.3% water. For Eaton it gives
16.9% direct, 65.9% transmission, 13.6% indirect, 1.8% minimal and 1.8% water.

### Burned area by burn probability

`fire_bp` and `fire_rps` are relative indices (the public image service rescales the
rasters), so classes here are percentiles of each city's own extent.

| Fire | Index | Lowest 70% of cells | Next 20% | Top 10% |
|---|---|---|---|---|
| Marshall | Burn probability | 100.0% | 0.0% | 0.0% |
| | Risk to potential structures | 100.0% | 0.0% | 0.0% |
| Eaton | Burn probability | 60.4% | 26.3% | 13.4% |
| | Risk to potential structures | 45.9% | 39.1% | 15.0% |

Shares of the whole extent are 70%, 20% and 10% by construction. Burned land in
Marshall had a mean burn probability index of 58, against 80 for the extent.

### Burned structures by hazard class

| Fire | Structures in perimeter | Direct exposure | Transmission zone | Other classes | All structures: direct |
|---|---|---|---|---|---|
| Marshall | 618 (471 residential) | 55.2% | 0.3% | 44.5% | 21.8% |
| Eaton | 4,317 (4,140 residential) | 20.5% | 0.1% | 79.4% | 6.3% |

Baseline residents (an OSM-based estimate) in burned cells: about 2,300 for Marshall
and 12,800 for Eaton.

### What this says

- **Eaton:** the layer did point at the burned land. Burned area was 1.5x as likely as
  the extent to be in the transmission zone, and burn probability and structure risk
  were over-represented in the top classes (about 1.3x and 1.5x in the top 10%). But
  79% of burned structures were in cells the WRC calls indirect or minimal. The likely
  reason is that this was a wind-driven fire that ran deep into neighborhoods; that
  cause was not tested here. A retreat set to "direct exposure" would have flagged only a fifth of
  the burned homes.
- **Marshall:** the layer did not single out the burned land. Burned land is grass and
  suburb on the plains, in the lowest 70% by burn probability. The bundle's own
  pattern (the foothills burn index about 4x the plains, per #14) is consistent with
  this. The plains grass fire that burned in Marshall scores low, so the layer misses
  this kind of event. For structures, 55% were in direct-exposure cells, 2.5x the citywide share.
- Neither result says retreat from "exposed" land is wrong. They say the WRC classes
  are one-sided: they find the foothill and wildland-edge risk, and miss the
  extreme-wind urban fire. The app should not present them as complete.

### Limits

- Two fires are two samples. This is a check, not a calibration.
- The vintage of the landscape inputs to WRC 2024 was not checked, so it is not
  known whether they predate each fire. The layer maps long-run hazard, not the
  weather on the day of either fire.
- Structures are today's OSM footprints. Destroyed buildings may have been removed or
  never mapped, so counts are not damage counts. The bundle's 100 m cells blur the
  class boundaries, and the 30 m check shows the blur did not change the area shares.
- The Marshall record in WFIGS is categorized "Wildfire Daily Fire Perimeter", not
  "Final". Its polygon area is 6,080 acres against a stated incident size of 6,026.
- Hazard classes were assigned to a structure's cell, not to the structure itself.

## Flood

#11 (a terrain-derived flood estimate) is not built, so there is nothing to
cross-check FEMA against. Instead this reports how much of each extent FEMA has
mapped. "Mapped" means the extent is covered by any polygon in the NFHL Flood Hazard
Zones layer, minimal-hazard Zone X included, other than "Area Not Included" (Zone D).

| City | Extent (km²) | Mapped | 100-yr or floodway | Any zone incl. 500-yr | Residents in unmapped cells | FIRM panel years |
|---|---|---|---|---|---|---|
| Boulder | 333 | 99.4% | 6.6% | 9.9% | 1.6% | 2004-2024 |
| Ann Arbor | 219 | 99.9% | 3.9% | 4.8% | 0.1% | 2012 |
| Cambridge | 98 | 99.3% | 12.2% | 18.3% | 0.6% | 2009-2025 |
| Berkeley | 182 | 99.6% | 10.4% | 12.4% | 0.1% | 2009-2021 |
| Madison | 731 | 99.6% | 17.4% | 19.2% | 0.1% | 2009-2025 |
| Chapel Hill | 166 | 99.6% | 11.7% | 12.1% | 0.2% | 2007-2018 |
| Pasadena | 348 | 45.2% | 0.0% | 0.2% | 2.0% | 2008 |
| Fort Collins | 464 | 99.7% | 7.1% | 8.6% | 0.1% | 2006-2026 |
| Tempe | 239 | 96.7% | 3.6% | 91.9% | 0.5% | 2013-2020 |
| Eugene | 411 | 99.7% | 14.3% | 16.7% | 0.2% | 1999-2010 |

"100-yr or floodway" and "Any zone" are shares of 100 m cells whose flood fields exceed
0.5 (a cell counts when most of it is in the zone).

Findings:

- **Gaps:** Pasadena is the only city with a large gap. Its Zone D ("area not
  included") covers 55% of the extent, mostly in the mountains: unmapped cells average
  1,040 m elevation against 265 m for mapped ones. Only 2.0% of baseline residents
  live in unmapped cells. Tempe has 3.3% unmapped
  (3.2% Zone D). Boulder's 0.6% and Cambridge's 0.7% are slivers at the edges.
- **Pasadena has almost no mapped flood hazard** (0.2% of cells, and no 100-yr zone).
  The cause was not investigated. A mapping result is not proof of no flooding, and
  this is where #11 would add the most.
- **Tempe:** 92% of cells are in the shaded 0.2%-annual-chance zone. A "500-yr"
  retreat extent would therefore cover nearly all of Tempe. The reason FEMA mapped it
  this way was not investigated.
- **Age:** the oldest panels in an extent are from 1999 (Eugene) and 2004 (Boulder).
  Panels mix studies from different years within one city.
- **What #11 would add:** a second estimate in places FEMA has not mapped (the Zone D
  land above), on small streams that FEMA's studies skip, and where maps predate
  development. It would also let this table compare FEMA's SFHA with terrain-derived
  inundation, the cross-check the issue asks for. Neither exists yet, so no
  agreement figure is reported.

### Limits

- Panel years come from layer 3 (FIRM Panels) of panels intersecting the extent. A
  panel's effective date is not the date of the underlying study.
- Polygons were requested with a 30 m simplification and rasterized to 100 m cells.
  The mapped shares are good to about a percent at the edges.
- Some cells flagged as hazard fall just outside a mapped polygon (10 to 168 cells per
  city). That is rasterization at polygon edges.

## Airports and aviation noise

### What the bundles hold

- `noise_av`: the median DOT aviation noise band in each cell, as the band's lower
  bound in dB. It is decoded from the rendered map tiles (the service serves images,
  not values). Legend bands are 45 to 49.9, 50 to 54.9, 55 to 59.9, 60 to 69.9,
  70 to 79.9, 80 to 89.9 and 90 or more. The measure is the 24-hour average level
  (LAeq) for 2020.
- `d_airport_min`: distance from the cell to the nearest OSM aerodrome that has a runway
  of at least 600 m, capped at 3,000 m. This is the "buffer" approximation. It measures
  distance to the airfield polygon, not to runway ends or flight paths.

So the app does not use the buffer alone. The default retreat uses noise at 60 dB or
more, and a buffer applies to airports with distance options (default 300 m).

### Share of each extent by noise band

| City | OSM airports | 45 dB or more | 55 dB or more | 60 dB or more | 70 dB or more |
|---|---|---|---|---|---|
| Boulder | 1 | 0.3% | 0.0% | 0.0% | 0.0% |
| Ann Arbor | 1 | 0.0% | 0.0% | 0.0% | 0.0% |
| Cambridge | 0 | 22.1% | 0.0% | 0.0% | 0.0% |
| Berkeley | 0 | 0.0% | 0.0% | 0.0% | 0.0% |
| Madison | 4 | 10.4% | 2.9% | 1.3% | 0.3% |
| Chapel Hill | 1 | 0.0% | 0.0% | 0.0% | 0.0% |
| Pasadena | 0 | 0.0% | 0.0% | 0.0% | 0.0% |
| Fort Collins | 2 | 5.6% | 0.7% | 0.3% | 0.1% |
| Tempe | 1 | 26.3% | 7.9% | 2.6% | 0.1% |
| Eugene | 1 | 13.4% | 5.9% | 3.3% | 0.9% |

### How well does a distance buffer match the 60 dB band?

Recall is the share of 60 dB cells inside the buffer. Precision is the share of buffer
cells at 60 dB or more. `0 m` means cells touching the airfield polygon. Only the four
cities with cells at 60 dB or more are shown; the other six have none.

| City | Buffer | Recall | Precision |
|---|---|---|---|
| Madison | 0 m | 65% | 54% |
| | 500 m | 82% | 27% |
| | 1,000 m | 93% | 17% |
| | 2,000 m | 100% | 9% |
| Fort Collins | 0 m | 41% | 41% |
| | 500 m | 93% | 20% |
| | 1,000 m | 100% | 10% |
| Tempe | 0 m | 20% | 98% |
| | 500 m | 50% | 85% |
| | 1,000 m | 71% | 66% |
| | 2,000 m | 93% | 39% |
| Eugene | 0 m | 45% | 100% |
| | 500 m | 86% | 87% |
| | 1,000 m | 98% | 66% |
| | 2,000 m | 100% | 44% |

No single radius works. The buffer that catches 90% of noisy land is about 500 m at
Fort Collins, 1,000 m at Madison and Eugene, and 2,000 m at Tempe, and the
buffer is then mostly quiet land. A 250 m buffer
catches 36% to 79% of the 60 dB land at the four airports shown (Tempe 36%,
Eugene 70%, Fort Collins 79%, Madison 75%). A circle around the airfield cannot follow
the runway axis, which is the likely cause of the poor fit.

### Gaps in the DOT map

- Boulder Municipal, Ann Arbor, Chapel Hill (Horace Williams) and the other small fields
  show no noise at 55 dB or more, and Boulder shows 0.3% at 45 dB or more. The map
  seems to omit small fields, so a buffer may be the only protection there. That is
  where a buffer matters.
- Cambridge has no airport in its extent, but 22% of it is at 45 dB or more, from
  Logan Airport across the harbor. A buffer on in-extent airports misses it. Noise
  from airports outside the extent is only picked up by the noise field.
- The contours cannot be checked against the 65 dB DNL contour that the FAA uses.
  The map has no 65 dB boundary: its bands start at 60 and 70 dB, and its measure is
  LAeq, which has no night penalty, so it reads lower than DNL for the same flights.
  Treat 60 dB LAeq as a rough stand-in for 65 dB DNL.

### Limits

- The bundles' noise values were decoded from rendered tiles at zoom 12 (about 30 m).
  The DOT ImageServer that holds the values needs a token and is not public. No raw
  download was found on the hosts tried (see below), so the decoding is checked
  against the legend colors only, not against the original raster.
- The comparison is between the two fields as stored in the bundles. It does not use
  runway orientation or flight tracks, which OSM does not give.

## Seaports

Not validated. No prebuilt city has a seaport in OSM, and the New Haven and Baton Rouge
presets from #19 are not built yet.

## Sources and dates

All retrieved on 2026-12-19 unless noted.

| Data | Source | Use |
|---|---|---|
| Fire perimeters | NIFC WFIGS Interagency Fire Perimeters, ArcGIS FeatureServer `services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters/FeatureServer/0`. Marshall (discovered 2021-12-30, Boulder County CO) and Eaton (discovered 2025-01-07, Los Angeles County CA; final perimeter as of the service on the retrieval date). | Perimeters |
| Wildfire hazard | USFS Wildfire Risk to Communities (2024) as already in the bundles; the 30 m check read `imagery.geoplatform.gov/iipp/rest/services/Fire_Aviation/USFS_EDW_RMRS_WRC_CommunityWildfireRiskReductionZones4/ImageServer` | Hazard classes |
| FEMA flood | FEMA NFHL MapServer `hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer`: layer 28 (Flood Hazard Zones) and layer 3 (FIRM Panels) | Flood coverage |
| Aviation noise | U.S. DOT/BTS National Transportation Noise Map, 2020 aviation, `geo.dot.gov/server/rest/services/Hosted/NTAD_Noise_2020_CONUS_Aviation/MapServer` (legend and tiles) | Bands in bundles |
| Airports | OpenStreetMap aerodromes with a runway of at least 600 m, as built into the bundles on 2026-12-19 | Distance field |

Hosts reached from this sandbox: `services3.arcgis.com`, `imagery.geoplatform.gov`,
`hazards.fema.gov`, `geo.dot.gov` (MapServer legend, tiles and layer metadata),
`data.bts.gov`, `geodata.bts.gov`, `www.arcgis.com` (item search). Hosts that failed:
`data.nifc.gov` (no response), `www.bts.gov` and `www.transportation.gov` (403 access
denied), `www.fema.gov` (403), and the `geo.dot.gov` ImageServer (token required). The
raw noise raster was therefore not available.

## Reproducing this

From the repository root, with the pipeline's Python dependencies (geopandas, rasterio):

```
cd docs/validation
PYTHONPATH=. python wildfire.py   # fire perimeters, hazard classes -> wildfire.json
PYTHONPATH=. python flood.py      # FEMA coverage per city -> flood.json (takes a few minutes)
PYTHONPATH=. python airport.py    # buffer vs noise bands -> airport.json
```

Raw downloads are cached under `$VALIDATION_RAW` (default: a scratch directory) and are
not committed. The numbers depend on the bundles in `web/public/data`; they will change
when the cities are rebuilt. Rerun the scripts after a rebuild.
