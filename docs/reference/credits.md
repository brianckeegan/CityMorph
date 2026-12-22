# Data and credits

## Data

OpenStreetMap contributors (ODbL), USGS 3D Elevation Program, FEMA National Flood Hazard Layer, USDA Forest Service
Wildfire Risk to Communities (Scott, Dillon, Jaffe et al.), U.S. DOT National Transportation Noise Map, the transit agencies' published GTFS schedules (each bundle's manifest
carries the attribution its license asks for) and the U.S. Census Bureau (the 2020 redistricting file and TIGER/Line 2020 blocks, public domain,
and the American Community Survey). Optional
building fill from Overture Maps (Esri Community Maps and Microsoft ML Buildings). See
[the data pipeline](../architecture/pipeline.md#sources). How the wildfire, flood and aviation-noise layers compare
with independent data is in [Validation](validation.md).

## Software

[OSMnx](https://osmnx.com), [city2graph](https://city2graph.net), [momepy](https://docs.momepy.org) and
[three.js](https://threejs.org).

## Method and models

- The regional sector-mapping method follows G. Tachieva, *Sprawl Repair Manual* (Island Press, 2010).
- Growth: T. A. Witten and L. M. Sander, "Diffusion-limited aggregation, a kinetic critical phenomenon," *Phys. Rev.
  Lett.* 47:1400 (1981); L. Niemeyer, L. Pietronero and H. J. Wiesmann, "Fractal dimension of dielectric breakdown,"
  *Phys. Rev. Lett.* 52:1033 (1984); M. Batty, "Generating urban forms from diffusive growth," *Environment and
  Planning A* 23:511 (1991); M. J. Vold, *J. Colloid Sci.* 18:684 (1963); F. Family and T. Vicsek, *J. Phys. A*
  18:L75 (1985); S. Kirkpatrick, C. D. Gelatt and M. P. Vecchi, "Optimization by simulated annealing," *Science*
  220:671 (1983); T. M. J. Fruchterman and E. M. Reingold, "Graph drawing by force-directed placement," *Software:
  Practice and Experience* 21:1129 (1991); A. G. Wilson, *Entropy in Urban and Regional Modelling* (Pion, 1970); and
  M. Batty and P. Longley, *Fractal Cities* (Academic Press, 1994).
- Transit networks: R. Kay, A. Mattacchione, C. Katrycz and B. D. Hatton, "Stepwise slime mould growth as a template
  for urban design," *Scientific Reports* 12:1322 (2022); D. Leite and C. De Bacco, "Similarity and economy of scale
  in urban transportation networks and optimal transport-based infrastructures," *Nature Communications* 15:7981
  (2024); and, for the multi-commodity dynamics, A. Lonardi, E. Facca, M. Putti and C. De Bacco, "Designing optimal
  networks for multicommodity transport problem," *Physical Review Research* 3:043010 (2021).
