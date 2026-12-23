# Growth models

*Growth* is the counterpoint to the two designed plans: what the same people on the same land look like
when no one lays the city out. Like the [clean slate](clean-slate.md), it keeps the landform, its hazards, the Step 2 settings and civic and institutional land with its residents and jobs.
Airports and seaports stay too, unless you relocate the airport. It houses the rest of today's residents and jobs, and the growth target. Every run
is repeatable: the same settings and random seed always grow the same city. **Grow again** picks a new seed.
By default the plan averages four runs, as [described below](#averaging-several-runs). Code:
`web/src/sim/growth.ts` (the models) and `web/src/sim/ensemble.ts` (the average).

**The exact rules** are in the model specification: [Choose seeds](../reference/model/rules.md#choose-seeds), [Grow the city](../reference/model/rules.md#grow-the-city), [House the grown city](../reference/model/rules.md#house-the-grown-city), [Average the growth runs](../reference/model/rules.md#average-the-growth-runs). Decision trees: [How each growth model adds land](../reference/model/decisions.md#how-each-growth-model-adds-land), [What happens when everyone does not fit in growth](../reference/model/decisions.md#what-happens-when-everyone-does-not-fit-in-growth). Fixed values: [Numbers](../reference/model/numbers.md#simgrowthts). This page explains the
reasons behind them.

There are three models, each with two settings. They are a deliberately small family of simple physical
rules, in the spirit of Batty and Longley's *Fractal Cities*, so that you can see how much of a city's form a
single rule explains.

| Model | Seeds | Settings (range, default) |
|---|---|---|
| **Directed aggregation** | Seeded | Directedness $0$ to $1$ (0.35); sticking probability $0$ to $1$ (0.80) |
| **Simulated annealing** | Seedless | Agglomeration $J$ 0 to 2 (1.0); temperature $T$ 0.05 to 1.5 (0.30) |
| **Gravity and springs** | Seeded | Gravity 0 to 1 (0.60); spring stiffness 0 to 1 (0.30) |

The number of seeds (1 to 8, default 3) applies to the seeded models. The random seed applies to all three. See the
[settings reference](../reference/settings.md) for every control.

## Shared mechanics

The city grows on a **200 m lattice** (2 by 2 model cells per site). A site takes growth with a *chance* of
$1-\text{penalty}$, using the Step 2 penalty averaged over its cells. Water, the regulatory floodway, prominences, land 60% penalized or more, land wholly exposed to wildfire or a nuisance, airports and seaports take none. The best viewpoints become
view parks first, as in the other plans. Protected land inside the city limits (a park, a creek setback, a
steep bank) can join, rarely (15% of the chance of open land), as an unbuilt crossing, so growth can reach the far
side of a greenway; water and land outside the limits are never crossed.

Seeded models start from a **core** on the best central ground (as the clean slate places it) and town seeds on
the next-best flat, clear ground at least 2.4 km apart. Seeds can also be [placed by hand](#placing-seeds).
Each built cell is then zoned by its distance from its seed: T6 within 400 m of the core, T5 within 1 km, T4
within 2.4 km (for a town seed: T5 within 600 m, T4 within 1.6 km) and T3 beyond. It is built mixed use at the
clean slate's planned intensity, in the order the city grew. Jobs fill the rest of each mixed-use cell as its homes are placed. The remaining jobs go into offices near the seeds (T4 to T6, the busiest
zones first), then into employment districts on the blocks left over. Offices fill each block only to its planned intensity, as on the clean slate. Growth stops as soon as residents and today's jobs both fit in the blocks it has reached. If the land runs out first, intensity rises
in steps, as on the clean slate.

The metrics panel reports the city's box-counting **fractal dimension** (measured on the lattice over boxes up to
3.2 km), the number of separate **pieces**, and the largest piece's share. The note gives the land built on, and apart from it the greenways and gaps the city spans. The form is measured on both:
the sites the city builds on, and the parks and creeks that link them to their seed. A park the city reached but built nothing beyond is left out.

## Directed aggregation

Newcomers settle on the city's edge. This one model folds three classic growth processes into one family:
diffusion-limited aggregation (Witten and Sander 1981; for cities, Batty and Longley 1994), dielectric breakdown
(Niemeyer, Pietronero and Wiesmann 1984; Batty 1991) and ballistic aggregation (Vold 1963; Family and Vicsek 1985).

Laplace's equation is solved around the city ($\varphi=0$ on it, $\varphi=1$ at the edge of the region), and each
site on the edge (touching the city) joins with probability proportional to its weight

$$
w \;=\; \text{chance}\times\Bigl[(1-s) + s\,\bigl(\varphi/\varphi_{\max}\bigr)^{\eta}\Bigr],\qquad \eta = 3\,d,
$$

where $s$ is the **sticking probability** and $d$ the **directedness**. Sites are drawn without replacement in
batches of about 2% of the city, and the potential is solved again after each batch (some 200 to 400 times).

- **Directedness** $d$ sets the exponent $\eta=3d$. At $d=0$ ($\eta=0$) every edge site is equally likely: Eden
  growth, a compact blob. At $d\approx\tfrac13$ ($\eta=1$, the default 0.35) growth is statistically
  diffusion-limited aggregation, with branching arms. Higher values race ahead at the tips and grow long straight
  fingers, the way ballistic newcomers follow their lines of approach.
- **Sticking** $s$ is the compact-to-branching control. At $s=0$ the potential does not matter and every edge
  site is equally likely whatever the directedness; at $s=1$ the potential rules. Low sticking lets newcomers slip
  into gaps between branches, so the city fills in.

A model name saved by an earlier version (diffusion-limited aggregation, dielectric breakdown, correlated
percolation, ballistic aggregation, cluster condensation or reaction-diffusion) opens as directed aggregation.

## Simulated annealing

A lattice gas, as in the Ising model (Kirkpatrick, Gelatt and Vecchi 1983). Each site is built or open. The energy
rewards built neighbors (coupling $J$, the agglomeration) and charges each built site its penalty:

$$
E \;=\; -J\sum_{\langle ij\rangle} s_i s_j \;+\; \sum_i s_i\,h_i,\qquad h_i = 2\,(1-\text{chance}_i).
$$

The city is laid out on as many sites as it needs. The first guess is enough for everyone and today's jobs at T4 intensity; if the city turns out
to need over 10% more or fewer, it is laid out again at the number it took, up to twice.
Built and open sites swap places by Metropolis moves in 300 sweeps while the temperature cools from $T+1.5J$ down
to the final **temperature** $T$. Cold: a few large, compact districts. Warm: a scattered mix of small pieces. High
$J$ lets built land clump even on poor ground; $J=0$ leaves only the penalties.

The model is **seedless**: its biggest pieces become the seeds (the largest is the core, up to eight). A large piece can get more seeds, at least 2.4 km
from the others. Seeds therefore cannot be placed by hand.

## Gravity and springs

A force-directed layout of development parcels (Fruchterman and Reingold 1991), with Newtonian gravity (the gravity
analogy in urban models is Wilson 1970). Development parcels are particles: at most 240, each a clump of the sites
the city needs (counted as for annealing).

- **Gravity** pulls each parcel toward the seeds and the other parcels in proportion to mass over distance
  squared, softened at the clump's own size. The seeds together weigh 30% of the parcels (the core counts double).
  The gravitational constant scales with the setting (0.005 at full strength, in units of $R_0^3/P$).
- **Springs** push apart parcels closer than the rest length, which is one parcel's side when soft and up to 3.5
  sides when stiff (rest length $=(1+2.5k)$ sides for stiffness $k$). A stiffer spring is also longer-reaching.
- The slope of the settling chance pushes parcels off poor ground.

The parcels relax in 160 damped steps from a seeded random start, then each snaps to the nearest free buildable
sites, weighted by penalty. Strong gravity gives a dense core with satellites; stiff springs give an even,
polycentric spread of towns.

## Averaging several runs

One run is a single draw of a random process, and chance dominates it: two seeds of the same model differ by 4 to 14%
of the cells in zone and 12 to 57% of the residents block by block. A change of setting that really moves the
city can hide inside that noise. Averaged over eight seeds, every growth setting is detectable in Boulder, Madison
and Tempe (the one exception is the green share in Boulder; see the
[sensitivity analysis](https://github.com/brianckeegan/CityMorph/blob/main/analysis/sensitivity/REPORT.md), section 6). Those runs predate the Census resident counts.

**Runs to average** (1 to 8, default 4) runs the plan that many times. Run $k$ uses random seed $s + 101k$, where $s$
is the plan's seed, so the same settings always give the same average, and **Grow again** moves to a new set. With
one run you get exactly the single run described above. With several:

- **Footprint.** Each cell gets the share of runs that built on it, from 0 to 1. The map color *Growth footprint
  (share of runs)* shows it: pale where one run in a few built there, deep where every run did. Cells built in at least
  half the runs are the consensus footprint.
- **Metrics.** Every figure in the metrics panel, and the area, pieces, fractal dimension and intensity in the note, is the mean over the runs; the
  street and clustering figures are the median run's. The population and each tile also show
  the least and most they took ("range"). The residents placed and the shortfall are means too.
- **The map and the transit network** show the **median run**: the run whose footprint differs from the consensus
  on the fewest cells. The median run is a real, coherent city, with its own centers, residents and streets, so the
  transit network connects real places. An averaged footprint is a blur with no single set of centers to connect, and
  a network drawn on it would serve places that no run built.
- **Speed.** The first run is on the map as soon as it is done, and the other runs follow in the background (the
  panel says how many are done). Changing a setting stops the runs in progress. On the 12 shipped cities a run takes
  about 0.1 to 0.7 s, so four runs take about 0.5 to 2.5 s and eight about 1 to 5 s (Boulder 0.2 s per aggregation
  run, Madison 0.6 s). Set **Runs to average** to 1 for the fastest feedback while exploring.

## Placing seeds

For the seeded models, **Edit centers on map** (in Step 3, the same switch the other plans use) lets you place the
seeds yourself: click open land to add one (a marker and a chooser appear: town or core, then **Add**), click a seed
for **Move**, **Make core** and **Remove...** (it asks first), drag it to move it, and Esc or **Done** to finish. A click
on a seed outside the mode only selects it. Each seed snaps to the nearest buildable ground within 200 m; one that
cannot be built on is refused. Every edit has an **Undo**. The seeds live in `growth.manual`, as before, so links made
earlier still open. **Reset to automatic seeds** returns to the automatic placement. See
[Editing centers](seven-steps.md#editing-centers).

## Example: Boulder

Boulder at the defaults (+25,000 residents, 3 seeds, mean of 4 runs), against the repaired city (sprawl repair) and the clean slate:

| Plan or model | Developed land | Homes per acre | Fractal dimension | Pieces |
|---|---|---|---|---|
| Sprawl repair (Courtyard city) | 4,247 ha | 5.6 | | |
| Clean slate | 2,697 ha | 9.4 | | |
| Directed aggregation (directedness 0.35, sticking 0.8) | 2,413 ha | 10.6 | 1.59 | 1 |
| Simulated annealing ($J=1$, $T=0.3$) | 2,545 ha | 10.3 | 1.47 | 12 |
| Gravity and springs (gravity 0.6, stiffness 0.3) | 2,808 ha | 9.1 | 1.51 | 12 |

What the settings do (Boulder, +25,000, 3 seeds, mean of 4 runs):

| Change | Developed land | Fractal dimension | Pieces |
|---|---|---|---|
| Aggregation, directedness 0 (a blob) | 2,239 ha | 1.63 | 1 |
| Aggregation, directedness 1, sticking 1 (growth at the tips) | 2,843 ha | 1.49 | 1 |
| Annealing, $T=0.05$ (cold) | 2,638 ha | 1.50 | 11 |
| Annealing, $T=1.5$ (hot) | 2,935 ha | 1.51 | 15 |
| Gravity 0.6, stiffness 1 (stiff springs) | 2,960 ha | 1.51 | 14 |
| Gravity 1.0, stiffness 0.3 (strong gravity) | 2,746 ha | 1.50 | 14 |

Developed land is the "Developed land" tile of the metrics panel. Growth houses everyone at general-urban and
higher intensity, so it uses far less land than today's city (4,259 ha); what changes between models is where it
goes. Boulder is a tight fit: aggregation, and annealing in some runs, use up the land and build the centers a little denser than planned. So the settings
of annealing and gravity move the shape less here than in a city with room, such as Fort Collins. Numbers shift when the data or the model is updated.

## Limits

- The transect rings and intensities are assumptions, not calibrated to real cities.
- The fractal dimension is measured on a 200 m lattice over boxes up to 3.2 km, so it reads lower than the 1.7
  of large, unbounded DLA clusters. City limits and protected land dominate the form in tightly bounded cities
  such as Boulder.
- A run takes about 0.1 to 0.7 s.
- When the exclusions leave almost no room (Boulder with wildfire exposure set to "exposed" closes nearly all the
  land), fewer residents fit than live in the city today. The plan reports no new residents placed (never a negative
  number), a shortfall of at most the growth target, and a warning with the number of today's residents who fit.
  Ratios per resident or per home, such as green per resident, read 0 below 25 residents (12 homes), where they are
  noise. With a few hundred residents they are still extreme, so read them with the warning in mind.
- Green per resident can fall as the green share rises. More green inside each lot leaves less floor per built cell,
  so the same residents spread over more cells, and each cell gives up unbuilt land, which counts in full as green
  space. The measure compares lot green with whole unbuilt cells; it is not a bug in the green setting.

## References

Witten and Sander, *Phys. Rev. Lett.* 47:1400 (1981); Niemeyer, Pietronero and Wiesmann, *Phys. Rev. Lett.*
52:1033 (1984); Batty, *Environment and Planning A* 23:511 (1991); Vold, *J. Colloid Sci.* 18:684 (1963); Family and
Vicsek, *J. Phys. A* 18:L75 (1985); Kirkpatrick, Gelatt and Vecchi, *Science* 220:671 (1983); Fruchterman and
Reingold, *Software: Practice and Experience* 21:1129 (1991); Wilson, *Entropy in Urban and Regional Modelling*
(Pion, 1970); Batty and Longley, *Fractal Cities* (Academic Press, 1994).
