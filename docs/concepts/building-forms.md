# Building forms and land use

When you zoom in on a repaired city, the new buildings are illustrative massings. The model puts a floor
area on each 100 m cell; the zoomed-in view draws that floor area as buildings. This page explains which
form each building takes and how the *Gather new buildings on fewer blocks (drawing)* setting moves it from scattered to
concentrated. (That slider only changes how a floor area is drawn. For where the model puts new floor area, see
[Clustering](clustering.md).) All of it is drawing. Homes, jobs, floor area and every other result are the same at every
value of the setting and for every form (`web/tests/buildingForms.test.ts` checks it).

The rules live in `web/src/scene/landUse.ts` (use and form), `web/src/scene/redevelop.ts` (which blocks, and
how much floor each holds) and `web/src/scene/placement.ts` (the geometry).

## Use

Each new building takes the use of its cell, from today's repair domain, the sector and the zone's
residential share (`ZONE_STANDARDS[zone].resShare`):

| Use | Where |
| --- | --- |
| Industrial | Industrial land, and special-district land (a nuisance buffer: jobs but no homes) |
| Commercial or office | Commercial strips, malls, office parks and parking in the sub-urban and general urban zones (T3, T4); campuses; any zone where half or more of the floor is non-residential |
| Mixed use | Commercial land in urban centers and cores (T5, T6); any zone where a fifth or more of the floor is non-residential |
| Residential | Everything else |

In a clean slate or a grown city there is no domain, so the zone and sector decide.

## Form

| Use | Form |
| --- | --- |
| Residential | Courtyard-compatible liners along the block edges, a slender tower at urban-core blocks, or, where new building is concentrated, one large mid-rise block |
| Mixed use | The same liners with a taller ground floor, or a podium block |
| Commercial or office | One large building, or a few in a row, two to four stories, covering at most about a third of the block, with parking set behind |
| Industrial | Low, wide sheds one or two tall stories high, covering up to half the block, with yard space |

The storeys of a block building follow the floor area its block should hold, within the use's range. Where
the floor area asks for more than the range allows, the drawing stops at the range: it is illustrative, and
the model's number stands.

Each use is a shade of the new-building green: mixed use lighter, commercial and office darker, industrial
darkest. The shades differ in lightness, not hue, so they stay apart for every kind of color vision. The legend
names the uses on screen, and the inspector names the use and forms drawn in a cell.

## Concentrating new building

*Gather new buildings on fewer blocks (drawing)*, called *Concentrate new building* before [#163](https://github.com/brianckeegan/CityMorph/issues/163)
(Step 5, from Intermediate; its share-link key is still `concentration`), runs from 0 to 1.

- **0** draws new building on every block that gains floor area, each in its use's own form, as before. Nothing
  existing is replaced. This is the default.
- **Higher values** put the same floor area on fewer blocks. The blocks are grouped into neighborhoods of three
  by three cells, and floor area moves only inside a neighborhood. Blocks are ranked as sites for
  redevelopment from what stands on them: surface parking, a thin building footprint, single-story or dated
  buildings, and commercial or industrial land rank high; a well-built block ranks low. The lowest-ranked blocks
  go without new building first.
- **1** keeps the fewest blocks that can hold the neighborhood's floor area at the block forms' lower
  floor-area ratio.

The best-ranked of the kept blocks, in proportion to the setting, are redeveloped: one large building
replaces the existing buildings on the block, which turn into red ghosts, as retreat's removals do. The new
building is green. Liner blocks that keep their liners take extra storeys for the floor area they inherit, up
to 1.6 times their own.

## Where this is limited

- A cell's floor area is drawn only where a block is centered in the cell, as before. Cells with no block
  show nothing at block scale.
- Redevelopment replaces buildings only in sprawl repair. A clean slate and a grown city have none.
- The sector map and the settings do not change: the setting is a link and sensitivity-inventory parameter
  (`concentration`) with no effect on any metric.
