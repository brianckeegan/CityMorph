# Growth models

```{admonition} This page is about to change
:class: warning

The app currently offers seven growth models. Issue
[#77](https://github.com/brianckeegan/CityMorph/issues/77) reduces them to three at most. This page
describes the code as it is today and will be rewritten when that lands. Code: `web/src/sim/growth.ts`.
```

*Growth* is the counterpoint to the two designed plans: what the same people on the same land look like
when no one lays the city out. Like the [clean slate](clean-slate.md), it keeps only the landform, its
hazards and the Step 2 settings, and it houses today's residents, today's jobs and the growth target. Every run
is repeatable: the same settings and random seed always grow the same city. **Grow again** picks a new seed.

## Shared mechanics

Seeded models start from a **core** on the best central ground (as the clean slate places it) and town
seeds on the next-best flat, clear ground at least 2.4 km apart (1 to 8 seeds). Seeds can also be placed by
hand. Each built cell is then zoned by its distance from its seed: T6 within 400 m of the core, T5 within 1 km,
T4 within 2.4 km (1.6 km of a town seed) and T3 beyond. It is built mixed use at the clean slate's planned
intensity, in the order the city grew. Remaining jobs go into offices at centers and along corridors. If the
land runs out first, intensity rises in steps, as on the clean slate. Water, the floodway, prominences and land
more than 60% penalized take no growth. The metrics panel reports the city's box-counting fractal dimension,
the number of separate pieces, the largest one's share, and how much grew as infill.

## The seven models

| Model | Idea | Settings |
|---|---|---|
| **Diffusion-limited aggregation** (Witten and Sander 1981) | Newcomers random-walk on a 200 m lattice and settle next to the city with probability $\text{stick}\times(1-\text{penalty})$. Protected land inside the city limits can join, rarely, as an unbuilt crossing. When walkers stop getting through, newcomers start on remaining open land (infill). | Sticking probability, seeds |
| **Dielectric breakdown** (Niemeyer, Pietronero and Wiesmann 1984; Batty 1991) | Laplace's equation is solved around the city (0 on it, 1 at the region's edge). An edge site joins with probability proportional to $\varphi^\eta (1-\text{penalty})$. $\eta=0$ is Eden growth (a blob), $\eta=1$ is statistically DLA, higher gives straighter fingers. | Exponent $\eta$, seeds |
| **Correlated percolation** (Makse, Havlin and Stanley 1995) | A random field with power-law correlation lies over a density that falls off exponentially from the seeds; sites are occupied where the field beats the density, best first. Gives a dense core, satellite towns and a ragged edge. | Correlation $\alpha$, density gradient $\lambda$ (km), seeds |
| **Ballistic aggregation** (Vold 1963; Family and Vicsek 1985) | Newcomers fly in straight lines and settle on first contact. | Sticking probability, spread of approach (0 aims at a seed, 1 any inward heading) |
| **Cluster condensation** (Meakin 1983; Kolb, Botet and Jullien 1983) | No fixed seeds. Today's homes start as scattered particles that random-walk as rigid clusters and merge on contact until they have condensed into as many towns as asked. | Mobility exponent, merge probability, number of towns |
| **Reaction-diffusion** (Gray and Scott 1983) | No fixed seeds. Two chemicals react and spread over the land; the city starts on the pattern they settle into. | Pattern (spots, stripes, maze), spacing (km) |
| **Simulated annealing** of a lattice gas (Kirkpatrick, Gelatt and Vecchi 1983) | No fixed seeds. Sites are built or open; energy rewards built neighbors (coupling $J$) and charges each built site its penalty; Metropolis swaps run while the temperature cools to $T$. | Coupling $J$, final temperature $T$ |

The three seedless models find their own centers: the biggest pieces they form become the core and town
seeds (up to eight, at least 2.4 km apart).

A run takes about 0.1 to 0.7 s.

## Example

Chapel Hill at the defaults (+20,000 residents, 3 seeds), against 987 ha on the clean slate:

| Model | Developed land | Homes per acre | Fractal dimension | Pieces |
|---|---|---|---|---|
| Aggregation, sticking 0.35 | 979 ha | 18.5 | 1.43 | 1 |
| Dielectric breakdown, $\eta=1$ | 918 ha | 19.7 | 1.36 | 2 |
| Ballistic aggregation, spread 0.3 | 701 ha | 25.8 | 1.36 | 3 |
| Correlated percolation, $\alpha=0.6$, $\lambda=3$ km | 914 ha | 19.8 | 1.26 | 50 |
| Cluster condensation, mobility 0.5 | 716 ha | 25.3 | 1.17 | 8 |
| Reaction-diffusion, spots, 3 km | 771 ha | 23.5 | 1.45 | 1 |
| Simulated annealing, $J=1$, $T=0.3$ | 508 ha | 35.6 | 1.01 | 7 |

## Limits

- The transect rings and intensities are assumptions, not calibrated to real cities.
- The fractal dimension is measured on a 200 m lattice over boxes up to 3.2 km, so it reads lower than the 1.7
  of large, unbounded DLA clusters. City limits and protected land dominate the form in tightly bounded cities
  such as Boulder.

## References

Witten and Sander, *Phys. Rev. Lett.* 47:1400 (1981); Niemeyer, Pietronero and Wiesmann, *Phys. Rev. Lett.*
52:1033 (1984); Batty, *Environment and Planning A* 23:511 (1991); Makse, Havlin and Stanley, *Nature* 377:608
(1995); Vold, *J. Colloid Sci.* 18:684 (1963); Family and Vicsek, *J. Phys. A* 18:L75 (1985); Meakin, *Phys.
Rev. Lett.* 51:1119 (1983); Kolb, Botet and Jullien, *Phys. Rev. Lett.* 51:1123 (1983); Gray and Scott, *Chem.
Eng. Sci.* 38:29 (1983); Pearson, *Science* 261:189 (1993); Kirkpatrick, Gelatt and Vecchi, *Science* 220:671
(1983); Batty and Longley, *Fractal Cities* (Academic Press, 1994).
