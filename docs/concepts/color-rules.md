# Color rules

City Morph uses one color rule on every map, card and legend:

- **Green** means new development and additions: new floor area, new buildings, new homes.
- **Red** means removal or loss: removed or partly vacated buildings, residents who leave, land lost to retreat.
- **Nothing else is red.** Today's intensity, the zones, the sectors, the centers and the hazards use other hues.

Red is also used for an error message or a destructive button in the interface. That is a warning about the
program, not something on the map.

## What each color family means

| Family | Where | Meaning |
|---|---|---|
| Green (blue-green, `#2a9670` and its ramp) | Change map, new buildings when zoomed in, scenario cards | New floor area, new buildings. Lighter, plain and darker shades give the use (mixed, residential, commercial; industrial is darkest). |
| Red (vermilion to deep red) | Change map, retreat stripes on other plan maps, removed and partly vacated building ghosts | Residents who leave, buildings removed or partly vacated. Removed buildings are also striped, so they read without color. |
| Olive (muted, dark yellow-green) | Zones T1, sector O-1, parks and preserved land | Natural and preserved land. It is a different hue from the new-development green (yellow-green against blue-green) and darker. The legends say which is which. |
| Gray-blue | Zone T2, sector O-2 | Reserved open land. |
| Yellow, amber, violet, indigo | Zones T3 to T6, sectors G-1 to G-4, center tiers | Rising intensity of today's rules or the plan's zones: sub-urban, general urban, urban center, urban core. Neighborhood, town and core centers use the same amber, violet and indigo as their zones. |
| Teal-blue | Sector G-5 | The sprawl-repair sector. |
| Teal | Change map, hazards map, street space and access maps | Parking lots recovered as green land; land taken out of the floodplain (striped); calm cells; homes with every function in reach. |
| Dark orange, striped | Hazards map | Land that fill pushes into the 100-year floodplain. |
| Dark reddish purple, orange, blue | Change map | Right-sizing tiers: transform, reinvent, stabilize. |
| Pale violet to deep violet | Center siting score | How good a site is for a center. |
| Dark brown; light gray | Sector map | Civic and institutional land (CI); special district (SD). |
| Blue | Hazards map, flood layers, water | Flood. |
| Purple ramp | Hazards map | Wildfire exposure. |
| Ochre | Hazards map | Nuisance buffers and aviation noise (striped). |
| Cream to amber to brown | Development penalty map | How strongly the plan avoids a place. |
| Pale to deep green | Repair suitability, growth footprint | Where building would fit, and where a growth plan builds in the most runs. |

## Why the zone ramp is not green or red

Zones and sectors describe intensity, not change. Drawn in red, a new urban center looked like a place being
cleared. Drawn in green, a zone map would be confused with the change map. So they use a ramp in yellow, amber,
violet and indigo that is neither. The classes are separated by lightness as well as hue, and each pair of
neighbors clears the thresholds for readers with a color-vision deficiency (the OKLab distance is at least 13
under protan and deutan simulation and at least 15 for full color vision). Every class is also named in the
legend and in the hover card, so color is never the only cue.

## Which map opens first

Beginner opens on **Where growth goes** (the change map), because it is the one map that shows what a plan
adds and what it takes away in the colors above. Intermediate and Advanced open on the transect zones. Choose
another map at any time with **Map colors**. A shared link carries the map that was showing; an older link, which
left the zones out because they were the default, still opens on the zones.

The rule is enforced by a unit test (`web/tests/palette.test.ts`), which fails on any red-family hue in the zone,
sector, domain, center, new-building, hazard and card-art colors.

The source of every palette is `web/src/scene/palette.ts`.
