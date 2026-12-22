# Other cities

Boulder is the default, but City Morph ships twelve prebuilt cities, builds any US city live in your browser, and has
a pipeline to build one for good.

## Switch to a prebuilt city

The city name in the header is a menu. Pick one of the [twelve cities](../reference/cities.md) (Ann Arbor,
Cambridge, Berkeley, Madison, Chapel Hill, Pasadena, Fort Collins, Tempe, Eugene, New Haven, Baton Rouge), or open a
link such as `?city=chapel-hill`. Each city keeps its own landform: a mountain backdrop to protect in Boulder,
Berkeley, Pasadena, Fort Collins and Eugene, a harbor and seaports in New Haven, an industrial port in Baton Rouge.
The growth target scales with the city: the slider runs up to 200% of its residents, and starts at about a quarter.

Today's population is an estimate from OpenStreetMap footprints, so it can differ from the Census; the header note
says by how much. Berkeley and New Haven open with **Calibrate to Census** on because their estimates are more than 20% from the Census count.

## Load any US city live

Choose **Load another US city...** at the bottom of the same menu. A dialog opens with a search box ("City and
state, e.g. Golden, Colorado").

```{image} ../_static/shots/other-live-dialog.jpg
:alt: The Load another US city dialog, with its explanation and a search box
:class: screenshot
```

1. Type a place and press **Search**. Pick the matching result (the city limits come from Nominatim).
2. The app builds the city in a background worker, with a progress bar and a **Cancel** button. It downloads
   buildings, streets, land use, water, shops, offices and bus stops from OpenStreetMap (through an Overpass mirror),
   terrain tiles from AWS and flood zones from FEMA. A build takes a few minutes and works for a city up to about
   20 km across (Boulder's size).
3. The city opens when it is ready, and is cached in your browser. Cached cities appear in the menu under
   *Built in this browser*, and the same dialog lists them with a **Remove** button. A cached city has its own link,
   `?city=live-r<OSM relation id>`.

A live city lacks some layers: wildfire risk and aviation noise, mountain view corridors and the Blue Line,
today’s frequent transit lines, the American Community Survey figures, and Census calibration. Where FEMA has not mapped, the build estimates the floodplain from the terrain, as the pipeline
does. The app says so in the footnote. Live builds depend on public servers that can be busy or slow, so a build can
fail or take longer than usual; it retries other mirrors by itself. See [Live city builds](../architecture/live-builds.md).

There is no screenshot of a live city in these docs: the result depends on live data that changes.

## Build a city with the pipeline

For a permanent city, or one with every layer, build it with the Python pipeline:

```bash
pip install -e pipeline
citymorph-build --place "Ithaca, New York, USA" --slug ithaca --view W
```

`--view` is the compass direction of a mountain backdrop whose views to protect, and is optional. The build writes
a bundle to `web/public/data/ithaca/` and refreshes the city picker's index; run `npm run dev` in `web/` and open
`?city=ithaca`. The pipeline downloads terrain, FEMA, wildfire and noise data and takes longer than a live build
(tens of minutes for a city Boulder's size) but produces every layer. For the options see the
[command line reference](../reference/cli.md), for what it makes see [The data pipeline](../architecture/pipeline.md),
and to make a city a preset see [Adding a city](../contributing.md#adding-a-city).
