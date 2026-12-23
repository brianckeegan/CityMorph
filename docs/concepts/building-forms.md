# Building forms and land use

When you zoom in on a repaired city, the new buildings are illustrative massings. The model puts a floor
area on each 100 m cell; the zoomed-in view draws that floor area as buildings. This page explains which
form each building takes and how the *Gather new buildings on fewer blocks (drawing)* setting moves it from scattered to
concentrated. (That slider only changes how a floor area is drawn. For where the model puts new floor area, see
[Clustering](clustering.md).) All of it is drawing. Homes, jobs, floor area and every other result are the same at every
value of the setting and for every form (`web/tests/buildingForms.test.ts` checks it).

**The exact rules** are in the model specification: [Building use and form](../reference/model/rules.md#building-use-and-form), [Choose blocks to draw](../reference/model/rules.md#choose-blocks-to-draw), [Place and replace buildings](../reference/model/rules.md#place-and-replace-buildings). Decision trees: [Which form does a new building take?](../reference/model/decisions.md#which-form-does-a-new-building-take), [Is an existing building replaced by a new one?](../reference/model/decisions.md#is-an-existing-building-replaced-by-a-new-one). Fixed values: [Numbers](../reference/model/numbers.md#sceneplacementts). This page explains the
reasons behind them.

The rules live in `web/src/scene/landUse.ts` (use and form), `web/src/scene/redevelop.ts` (which blocks, and
how much floor each holds) and `web/src/scene/placement.ts` (the geometry).

## Use

Each new building takes its use from the homes and workplaces the plan puts on its block, in every plan:

| Use | Workplaces in the block's new floor area |
| --- | --- |
| Residential | Under a fifth |
| Mixed use | A fifth to a half |
| Commercial or office | Half or more |
| Industrial | Half or more, on industrial land or in a special district (a nuisance buffer: jobs but no homes) |

What stands on the land today does not decide the use. The plan puts mostly homes on a commercial strip, so homes are what is
drawn there. In sprawl repair no zone is half workplaces, so new buildings are residential or mixed use. A clean slate and a grown
city have more workplaces in their centers, and there you see commercial buildings too.

## Form

| Use | Form |
| --- | --- |
| Residential | Courtyard-compatible liners along the block edges or, where new building is gathered, one large mid-rise block |
| Mixed use | The same liners with a taller ground floor, plus a slender tower on large urban-core blocks (T6), or a podium block |
| Commercial or office | One large building, or a few in a row, two to four stories, covering at most about a third of the block, with parking set behind |
| Industrial | Low, wide sheds one or two tall stories high, covering up to half the block, with yard space |

In sprawl repair, homes and mixed use on strips, malls, office parks and industrial land take the large form too, because the lots
there are deep. Urban centers and cores (T5, T6) are the exception: they keep the liners. Where it holds less than the plan asks, liners along the street make up the rest.

The stories of a block building follow the floor area its block should hold, within the use's range. Where
the floor area asks for more than the range allows, the drawing stops at the range: it is illustrative, and
the model's number stands.

Each use is a shade of the new-building green: mixed use lighter, commercial and office darker, industrial
darkest. The shades differ in lightness, not hue, so they stay apart for every kind of color vision. The legend
names the uses on screen, and the inspector names the use and forms drawn in a cell.

## Replacing existing buildings

In sprawl repair, a new building goes where its form and setback call for it. The existing buildings in its way are
replaced: those it lands on, and those closer than 2 m to it. They turn into red ghosts, as retreat's removals do.
Everything else on the block stays ([#183](https://github.com/brianckeegan/CityMorph/issues/183)).

```{image} ../_static/shots/building-replacement.jpg
:alt: Blocks near Pearl Street in Boulder, with green new buildings along the streets, red ghosts of the houses they replace, and gray existing buildings that stay
```

- **Only as many as needed.** A block gets new buildings until they add the floor area the plan puts there, over and above
  the floor area they replace. Clear ground, parking and low buildings go first, and buildings next to each other on a
  street are preferred to scattered ones.
- **Houses included.** Existing housing is replaced like any other building when new ones need its site.
- **Only where it is worth it.** New buildings replace at most three quarters of their own floor area. A large low
  building, such as a strip mall, counts against all the new buildings its site makes room for. A tall or dense block
  therefore keeps what it has.
- **Never on civic land or water corridors.** Every building stays where at least half the cell is civic or institutional
  land, or where it lies on a [water-led](water-led.md) corridor. Where 5% to half of the cell is civic, buildings with a
  footprint of 400 m² or more stay, since one may be the school or clinic. New buildings leave that ground alone.

An existing building's floor area is its footprint times its height, at 3.3 m a story. The model's homes, jobs and floor
area do not read any of this, so they are the same as before.

```{admonition} What replacing homes leaves out
:class: warning

The people who live in the replaced homes are not counted as moved or displaced. The new buildings hold at least as much
floor area as they replace, but the model says nothing about rents, tenure or where people live during construction. Nor
does it know about historic districts, so the drawing can replace buildings that local rules protect. Read the red ghosts
as "the plan's density would need sites like these", not as a list of buildings to demolish.
```

## Fitting the plan's floor area

The drawing adds at least 80% of the floor area the plan calls for, over and above what it replaces, in every prebuilt city, in all
three plans, with other settings at their defaults and new building gathered or not
([#189](https://github.com/brianckeegan/CityMorph/issues/189); `web/tests/drawnPlans.ts` checks it). In sprawl repair, with
new building not gathered:

| City | Before [#189](https://github.com/brianckeegan/CityMorph/issues/189) | Now | Buildings replaced | In mostly residential cells |
| --- | --- | --- | --- | --- |
| Boulder | 25% | 95% | 660 | 420 |
| Madison | 16% | 88% | 1,212 | 884 |
| Tempe | 5% | 102% | 341 | 70 |

Ann Arbor is the lowest in sprawl repair, at 83%: its downtown is already dense. The lowest of all is a grown Cambridge, at 82%, where the most floor area goes on the least
land. A figure can pass 100% because a building is never exactly the size asked. To get there:

1. A cell's floor area is shared among all the blocks it overlaps.
2. A block larger than 1.6 ha is cut as if new local streets ran through it. The streets themselves are not drawn. Where no
   block is mapped, which includes blocks over 40 ha, the cell itself is the block.
3. Behind the street fronts, a second row of buildings stands around a courtyard at least 10 m deep.
4. What a block cannot hold goes to other blocks in its drawing neighborhood (three by three cells), then into more stories, up to
   what the zone, the scenario and the view corridors allow, then to the neighborhoods next to it.
5. Large buildings that fall short are lined with smaller ones along the street.

A clean slate and a grown city follow the same rules on their own blocks, with nothing to replace.

No new building stands on a street, dead ends included. None is taller than the height limit, towers included, or stands higher
in a view corridor than the plan allows there, measured in meters. (With view protection below its full strength, the plan itself
allows some stories above a corridor's height.)

## Concentrating new building

*Gather new buildings on fewer blocks (drawing)*, called *Concentrate new building* before [#163](https://github.com/brianckeegan/CityMorph/issues/163)
(Step 5, from Intermediate; its share-link key is still `concentration`), runs from 0 to 1.

- **0** draws new building on every block that gains floor area, each in its use's own form. This is
  the default.
- **Higher values** put the same floor area on fewer blocks. The blocks are grouped into the same drawing neighborhoods of three by three cells, and the setting moves floor area only inside one. Blocks are ranked as sites for
  redevelopment from what stands on them: surface parking, a thin building footprint, low buildings, and commercial or industrial land rank high; a well-built block ranks low. The lowest-ranked blocks
  go without new building first.
- **1** keeps the fewest blocks that can hold the neighborhood's floor area at the block forms' lower
  floor-area ratio. Other blocks are built on only where those fall short, for example because of buildings that stay.

The setting moves floor area and does not change how much is drawn.

The best-ranked of the kept blocks, in proportion to the setting, are redeveloped with one large building, or a few in a
row. It takes the place on the block that replaces the least, by the rules above. Liner blocks that keep their liners take extra stories for the floor area they inherit, up
to 1.6 times their own.

## Where this is limited

- Because floor area moves between neighboring blocks, a new building can stand up to a few hundred meters from the cell the
  plan put it in. The map colors show where the plan puts it.
- Buildings are replaced only in sprawl repair. A clean slate and a grown city have none, except on civic land.
- The sector map and the settings do not change: the setting is a link and sensitivity-inventory parameter
  (`concentration`) with no effect on any metric.
