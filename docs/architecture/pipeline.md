# The data pipeline

`pipeline/citymorph_pipeline/` turns a place name into a data bundle. The entry point is
`citymorph-build` (`python -m citymorph_pipeline`); the options are in the [CLI reference](../reference/cli.md).

## Stages

| Module | What it does |
|---|---|
| `fetch.py` | Downloads and caches the raw data in `.cache/<slug>/`: the study area, the DEM, FEMA flood zones (in tiles, with retries), OSM layers (moving to the next Overpass mirror when one is busy), the wildfire rasters, aviation noise tiles, gateway sources |
| `raster.py` | A 10 m fine grid aggregated to the model's 100 m cells (mean, min, max or percentile), plus slope, topographic position and distance transforms |
| `hydro.py` | The terrain flood estimate (height above the nearest drainage) where FEMA is unmapped |
| `network.py` | Street layers and names, intersection density and dead ends, candidate activity centers, the walk graph and the vehicle layer (arterials, collectors and motorways from the drive graph, joined to the walk graph) in CSR form, and walking costs from every center to every cell and from every cell to the nearest bus stop (city2graph) |
| `amenities.py` | Everyday amenities by function (`am_grocery`, `am_pharmacy`, `am_clinic`, `am_library`, `am_food`, `am_culture`) for the 15-minute city overlay. `python -m citymorph_pipeline.amenities --all` adds them to existing bundles without a rebuild |
| `census.py` | Today's residents from 2020 Census blocks: replaces `pop0` with block counts, placed within each block by residential floor area (then other floor area, streets, land), and updates the manifest. Preset builds run it. Also `python -m citymorph_pipeline.census --all` |
| `acs.py` | American Community Survey block-group demographics (`acs_owner`, `acs_renter`, `acs_burden`, `acs_detached`, `acs_income`) from the keyless Census summary files and TIGER/Line boundaries, spread to cells by residential floor area, for the Who retreats table. `python -m citymorph_pipeline.acs --all` adds them to existing bundles without a rebuild |
| `civic.py` | Civic and institutional land (schools, universities, hospitals, civic and municipal sites, military): the `civic` share and `civic_kind` fields. `python -m citymorph_pipeline.civic --all` adds them to existing bundles without a rebuild |
| `transit.py` | Today's frequent transit from agency GTFS feeds (OpenStreetMap as a fallback): `frequent.json`, `d_freq` and `freq_stops`. A separate step: `python -m citymorph_pipeline.transit --all` |
| `nuisance.py`, `schools.py` | Nuisance land uses (industry, airports, ports, landfills, wastewater, power), quasi-nuisances (hospitals, fire and police stations, helipads) and school grounds, as distance fields or cell shares |
| `views.py` | Backdrop targets, per-cell view quality, designated viewpoints in public parks and the sightline height caps (view corridors) |
| `gateways.py` | Nearby places, airports, universities and stations, projected to the extent edge and weighted by gravity |
| `overture.py` | Optional fill of building footprints from Overture Maps where OSM has none |
| `build.py` | Fetches, rasterizes and writes the bundle, with residents and jobs estimated from buildings |
| `cli.py` | The presets (twelve cities), argument parsing and the city index |
| `release.py` | Packs bundles for a data release |

## Sources

| Data | Source |
|---|---|
| Boundary, buildings, land use, water, shops and offices, bus stops, streets | OpenStreetMap contributors (ODbL), via OSMnx |
| Terrain | USGS 3D Elevation Program, 10 m DEM, giving slope, topographic position (prominence), hillshade and the view sightlines |
| Flood | FEMA National Flood Hazard Layer: floodway, 100-year and 500-year zones, and the share of each cell FEMA has mapped at all (`fema_cov`) |
| Flood estimate | Height above the nearest OSM river or stream from the 10 m DEM (`hand`), and the share of the cell within 2.5 m and 300 m of it (`flood_est`), kept apart from the FEMA fields |
| Wildfire | USFS Wildfire Risk to Communities: burn probability, risk to potential structures, and direct-exposure and wildfire-transmission zones (30 m) |
| Aviation noise | U.S. DOT National Transportation Noise Map, 2020 aviation layer, decoded from its rendered tiles into 45 to 90 dB bands |
| Frequent transit | Each agency's published GTFS schedule; OpenStreetMap route relations where there is no usable feed |
| Residents (presets) | U.S. Census Bureau 2020 redistricting file (P.L. 94-171) and TIGER/Line 2020 blocks, both public domain and keyless |
| Demographics | American Community Survey 5-year summary files and TIGER/Line block groups |
| Walking costs | city2graph `network_cost_matrix` |
| Blocks | momepy street-enclosed blocks, for block-scale massing |
| Optional building fill | Overture Maps (Esri Community Maps and Microsoft ML Buildings) |

## What each cell gets

Every 100 m cell gets the fields listed in [Manifest and bundle fields](../reference/manifest.md): terrain,
hydrology and hazards, land use, buildings and population, the street network, and views. Distances to
nuisances and water are stored as a minimum and a maximum per cell (`d_<kind>_min`, `d_<kind>_max`), so any
buffer can be applied later in the browser as the share of the cell within it.

## Build a city

```bash
pip install -e pipeline
citymorph-build --city pasadena                         # rebuild a preset
citymorph-build --place "Ithaca, New York, USA" --slug ithaca --view W
```

The order is `build`, then `census`, then `acs` (which spreads its figures using the residential floor area and records
the resident total). A preset build (`--city` or `--all`) runs `census` itself; run `acs` afterward. A `--place` build
does not run `census`, so its residents stay an estimate from buildings.

The census step downloads two files and caches them under `<cache>/census`: the state's redistricting file
(`<st>2020.pl.zip`, the block counts) and one block file per county (`tl_2020_<county>_tabblock20.zip`, the shapes).

Each build also rewrites `web/public/data/cities.json`, the city picker's index. Open the app with
`?city=ithaca` to see it. If an Overpass server is busy or resets the connection, the pipeline moves to the
next mirror. A mirror whose database is down can still answer "200 OK" with an error page, which the pipeline
treats as no data; it probes each mirror with a real query before using it, and refuses to cache an empty civic
layer. See [adding a city](../contributing.md#adding-a-city) for the preset checklist.

### Adding the civic layer to bundles you already have

The civic and institutional layer (`civic`, `civic_kind`; see [Sectors](../concepts/seven-steps.md#civic-and-institutional-land-ci))
is part of every full build. To add it to existing bundles without rebuilding terrain, hazards and networks:

```bash
python -m citymorph_pipeline.civic --all                # all twelve presets
python -m citymorph_pipeline.civic --city boulder       # one
```

It fetches only the civic features over each bundle's own extent, rasterizes them onto the bundle's grid, and
appends the two fields to `cells.bin` and to `manifest.json` (running it again replaces them). The civic share is
never below the older `campus`, `school` and `facility` fields, so it holds everything those protected.

## Tests

From the repository root: `PYTHONPATH=pipeline pytest pipeline`, and `ruff check pipeline`.
