/**
 * Every plain-language explanation in the app, in one place: what each setting does, what moving
 * it changes, and a source where one applies. Shown in info popovers, and inline when
 * "Explain everything" is on. Keep to everyday words and American English.
 */
import type { PlanMode } from '../types';
import { fmt } from './dom';

export interface Help {
  /** One sentence on what it is, one on what moving it changes. */
  text: string;
  /** The same thing in plainer words, for the Beginner level (no thresholds, units or jargon). */
  beginner?: string;
  source?: string;
}

const TACHIEVA = 'Tachieva, Sprawl Repair Manual (2010)';

export const HELP = {
  // ---- scenario ----------------------------------------------------------------------------
  plan: {
    text: 'Three ways to house the same people on the same land. Sprawl repair retrofits today\u2019s city, a clean slate lays out a new one by the manual\u2019s principles, and growth lets one grow with no plan at all, for comparison.',
    source: TACHIEVA,
  },
  growthMode: {
    text: 'How much the city grows. \u201cBuild to a target\u201d places the number of new residents you choose on the best land first. \u201cBuild out the zoning\u201d ignores any target and fills every site that has room, up to the height limit and the planned density of its zone, still keeping homes off hazard land, protected views and retreat areas. The population is then whatever that adds up to. The Growth plan always builds to a target.',
  },
  profile: {
    text: 'A starting mix of settings for one vision of the city. Picking one moves several sliders at once; you can still adjust each one afterward.',
  },
  scenarios: {
    text: 'Three ways to repair today\u2019s city, each with a different goal. Picking one sets all the details for you; the map and the numbers update at once.',
  },
  level: {
    text: 'How much of the app to show. Beginner has three scenarios, three sliders and the overlays\u2019 switches, Intermediate adds every scenario and the main settings, and Advanced shows everything. Switching never changes your plan.',
  },
  growthModel: {
    text: 'The rule the city grows by: three growth models, each with two settings: directed aggregation, simulated annealing, and gravity attraction with spring repulsion. Compare how compact or sprawling each city comes out, and how much land it takes.',
    source: 'Batty & Longley, Fractal Cities (1994)',
  },
  directedness: {
    text: 'How strongly growth follows the lines of approach. 0: every edge site is equally likely, and the city grows as a compact blob. About a third: branching, like diffusion-limited aggregation. 1: growth races ahead at the tips, in long straight fingers and corridors from the seeds.',
    source: 'Witten & Sander (1981); Niemeyer, Pietronero & Wiesmann (1984); Vold (1963)',
  },
  stick: {
    text: 'Compact to branching. Low: newcomers slip into the gaps between branches, and the city fills in whatever the directedness. High: they settle on first contact, and directedness shapes the fingers.',
    source: 'Witten & Sander (1981)',
  },
  gravity: {
    text: 'How strongly parcels pull toward the seeds and each other, in proportion to mass over distance squared. Strong: a dense core with satellites. Weak: a loose scatter around the seeds.',
    source: 'Wilson (1970)',
  },
  spring: {
    text: 'How stiff and far-reaching the springs are that push crowded parcels apart. Stiff: an even, polycentric spread of towns. Soft: parcels pack close around the seeds.',
    source: 'Fruchterman & Reingold (1991)',
  },
  seeds: {
    text: 'Places growth starts from: a core on the best central ground, then town seeds on flat, clear ground at least {dist:2.4} apart. More seeds give a city of several towns.',
  },
  editCenters: {
    text: 'Turn this on to change the centers on the map, in any plan. Click open land to add one (touch: press and hold): a marker and a small chooser appear where it will go, with Neighborhood, Town and Core and Add or Cancel. Click a center for Move, Change tier, Make core and Remove (it asks first, unless you placed the center). Drag a center to move it. Each place snaps to the nearest buildable ground within {len:200}; water, the floodway, hills and steep land are refused. Every edit has an Undo, and Ctrl or Cmd+Z undoes the last one. Esc or Done finishes. Centers you add come on top of the number of centers; one within the spacing of a computed center replaces it. In the growth plan the centers are the seeds (directed aggregation and gravity; annealing finds its own), and Reset returns to the automatic seeds. With this off, a click on a center only selects it: the map flies there and shows its name, tier and density.',
  },
  coupling: {
    text: 'How strongly built land attracts built land, against each site\u2019s penalty. Higher: built land clumps into districts even on worse ground. 0: only the penalties matter.',
  },
  temperature: {
    text: 'How much randomness is left as the system cools. Low: a few big, compact districts. High: a scattered mix of small pieces.',
    source: 'Ising model; Kirkpatrick, Gelatt & Vecchi (1983)',
  },
  runs: {
    text: 'How many random runs of the growth model to average. One run is a single draw, and chance can hide what a setting does. With several, the map shows the median run, \u201cGrowth footprint\u201d shows how often each cell was built, and the numbers are means with their range. The first run appears at once; the rest follow.',
  },
  growAgain: {
    text: 'A different random run (or set of runs, when averaging) with the same settings. Each is repeatable: the same run number always grows the same city.',
  },

  // ---- step 2: preservation ----------------------------------------------------------------
  weight: {
    text: 'How strongly this feature repels development. At 0 it is ignored; higher values cut how much can be built on and near it, and \u201cprohibit\u201d bars building outright.',
  },
  flood: {
    text: 'How far beyond the mapped 100-year floodplain the penalty reaches. Floodway and 100-year zones count fully; 500-year zones count about half, and do not lower a center\u2019s zone.',
    source: 'FEMA National Flood Hazard Layer',
  },
  stream: {
    text: 'Width of the protected strip along mapped rivers, streams and their tributaries. Wider setbacks protect more creek corridor and leave less land to build.',
  },
  lake: {
    text: 'Width of the protected strip along lakes, reservoirs and wetlands. Wider setbacks protect more shoreline and leave less land to build.',
  },
  slope: {
    text: 'Land steeper than this is protected. A lower threshold protects more hillside.',
  },
  hilltop: {
    text: 'A hilltop counts as a prominence when it stands this far above the surrounding {len:800}. Lower values protect more knolls and bluffs.',
  },
  views: {
    text: 'Caps building height under sightlines from public parks to the mountain backdrop. A higher weight holds more buildings below the sightlines.',
  },
  quasi: {
    text: 'Hospitals, fire stations and police stations make poor next-door neighbors (sirens, helicopters, round-the-clock traffic and lights), but they are essential and stay where they are. Land within the buffer takes a penalty by the weight, so fewer homes are added there. Nothing is barred and retreat never moves anyone. The buffer is the hospital\u2019s; fire stations get two thirds of it, police stations half, and hospital helipads twice. Default {len:150}.',
    source: 'OpenStreetMap',
  },
  school: {
    text: 'In sprawl repair, existing parks are protected the same way as school grounds. School grounds are public land that is hard to replace and needed more as a city grows. At weight 1 they take no new floor area: cells that are mostly school grounds become reserved open land (T2, sector O-2) and their buildings stay, and a cell that is half school keeps half its capacity. At 0 the protection is off. Cells that are at least half park take no new floor either, and rehoused residents never move into them; the plan\u2019s own new parks stay open. A clean slate and a growth plan keep the grounds as civic space too. Where the city has a civic layer, schools are also civic and institutional land (sector CI), which stays as it is whatever this weight.',
    source: 'OpenStreetMap',
  },
  blueLine: {
    text: 'An elevation set in the city charter above which the city will not extend water service, so nothing is built above it.',
    source: 'Boulder City Charter, Blue Line (1959)',
  },
  natural: {
    text: 'Zones these T1 natural with no new growth: cells at least half in the regulatory floodway (more than a tenth in a clean slate or a grown city, which have no buildings to work around), and prominences above the threshold. Existing homes stay unless Step 6 moves them.',
    source: TACHIEVA,
  },

  // ---- step 3: centers ---------------------------------------------------------------------
  siting: {
    text: 'How centers are chosen: from today\u2019s clusters of shops and services, from the ground alone, or a blend. The map\u2019s siting score shows the terrain ranking.',
  },
  sitingFrequent: {
    text: 'How strongly the plan favors sites for centers near today\u2019s frequent transit stops, most of all where several frequent lines meet. It acts fully with \u201cTerrain only\u201d and \u201cBlend\u201d; with \u201cExisting activity\u201d it only reorders today\u2019s clusters. Most of the effect comes by the middle of the slider. The share of residents near frequent transit rises because the slider puts centers there, so do not read that rise as a finding. Centers you placed stay where they are.',
  },
  centerCount: {
    text: 'How many centers the plan builds around: regional cores, town centers and neighborhood centers together. The three counts moved together in every test, so one number is enough. More centers spread growth across more walkable places, until the city runs out of places the data supports; past that, the number changes nothing.',
    source: TACHIEVA,
  },
  centerMix: {
    text: 'How the centers split among the three kinds. Regional cores draw the most growth (up to 10 stories, a half-mile of mid-rise around each); town centers are main streets with mixed use in a 5-minute walk; neighborhood centers are corner stores with townhouses within a quarter mile. Picking a mix keeps the total and changes the kinds.',
    source: TACHIEVA,
  },
  centers: {
    text: 'The centers in this plan, with homes per acre within a quarter-mile walk, today \u2192 proposed. Click one to select it: the map flies there and shows its details. The \u2715 removes a center after asking; Delete or Backspace on a focused row does the same. A removed center goes to the Dropped group, where each one can be restored, and the next best site takes its place.',
  },

  // ---- step 4: transit ---------------------------------------------------------------------
  transit: {
    text: 'How much frequent bus service lifts the land near stops. Higher values raise the zoning near stops and make those sites more appealing to build on.',
  },
  keepFrequent: {
    text: 'Keeps the lines that run every 20 minutes or better today, and adds the designed lines to them. Off, the network is designed from scratch and today\u2019s lines are dropped. The amount of new line barely changes. The designed network\u2019s own share of residents near a stop rises because today\u2019s stops now count in it.',
    beginner: 'Keeps today\u2019s frequent bus and rail lines, and adds the new lines to them.',
    source: 'Agency GTFS feeds via the Mobility Database; OpenStreetMap routes where a city has none',
  },
  network: {
    text: 'Three ways to design a transit network for the plan. The chosen one is drawn on the map; the table on the right scores all three on the same plan. In sprawl repair, the lines follow today\u2019s arterials and collectors, and use local streets only for the last stretch to a center; travel times use the streets\u2019 true lengths.',
  },
  decay: {
    text: 'How sharply trips fall off with distance. Higher keeps trips local; lower sends more trips across the region.',
    source: 'McNally, The Four-Step Model (2007)',
  },
  budgetKm: {
    text: 'Total length of line to build, as drawn: on the streets in sprawl repair, so the network\u2019s length matches it. More line reaches more people but costs more to build and run.',
  },
  attractors: {
    text: 'What the network connects: the plan\u2019s centers, or the peaks of where people live.',
    source: 'Kay et al. (2022)',
  },
  beta: {
    text: 'At 1, each trip takes a direct line. Toward 2, traffic consolidates onto shared, branching trunks: less line, more transfers.',
    source: 'Leite & De Bacco (2024)',
  },
  od: {
    text: 'Where trips start: at the centers, or at every home. Every home spreads the network over the whole city; centers give a leaner one.',
    source: 'Leite & De Bacco (2024)',
  },
  topology: {
    text: 'Via the core: lines radiate from downtown and town-to-town trips transfer there (least line, strongest core, slow crosstown trips, and one failure at the core cuts much of the network). Hub to hub: a ring links the towns directly, plus spokes to the core (faster crosstown trips and a sturdier network, for more line). Between them, a blend: four-step routes that share of trips directly, the slime mold adds the shortest crosstown links first, and optimal transport sends that share of trips to every hub. With a strong economy of scale (\u03b2 well above 1), optimal transport still merges hub-to-hub flows into trunks through the core.',
  },

  // ---- step 5: targets & form --------------------------------------------------------------
  intensity: {
    text: 'Scales the floor area each transect zone allows. Higher packs more homes onto the same land, so the plan needs less of it. It acts below about 1: at low values the plan cannot fit its target, so the slider reaches down to 0.3. It stops at 1.3. It works together with New residents to welcome (a big target needs more intensity) and with the nuisance buffer (a wide buffer leaves less land).',
  },
  maxStories: {
    text: 'The tallest buildings allowed anywhere. A lower limit keeps a human scale but holds less floor area, so growth spreads over more land.',
  },
  green: {
    text: 'Share of each repaired cell set aside for plazas, courtyards and pocket parks. More green means less floor area per cell.',
  },
  concentration: {
    text: 'A drawing choice for the zoomed-in view; it changes no homes, jobs or floor area, and it is not the Clustering overlay, which moves where the plan puts new floor area. At 0, new buildings are drawn on every block that gains floor area, as liners and courtyards, or as large buildings on workplace land and, in sprawl repair, on today\u2019s strips, malls and industrial land outside the urban centers. In sprawl repair they replace the existing buildings in their way, houses included, which show as red ghosts, at any setting. The people in those homes are not counted as displaced. Higher values put the same floor area on fewer blocks in each neighborhood, the best sites first (surface parking, strip commercial, dated single-story buildings), as one or a few large buildings at a lower floor-area ratio. At 1 it uses the fewest blocks that can hold the floor area. New buildings are colored by the homes and workplaces the plan puts there, and none is drawn above the height limit.',
    beginner: 'Choose how the new buildings are drawn when you zoom in: spread over every block, or gathered onto a few whole blocks that are rebuilt. The number of homes and jobs does not change. To change where new homes and jobs go, use Clustering under Overlays.',
  },
  parkingReform: {
    text: 'How much of today\u2019s surface parking the plan may redevelop, and how far parking minimums are relaxed. At 0 nothing changes. Higher values release up to 80% of each cell\u2019s parking: where the cell takes new homes, 70% of the released land is built on and 30% becomes green and stormwater land; anywhere else all of it becomes green. Dropping the minimums also lets buildings cover more of a cell and lifts the floor-area ratio a little where parking is common, and sites with parking rank higher for repair. The note under the slider reports the land recovered and where it went.',
    beginner: 'Turn parking lots into homes and green space. At 0 the lots stay as they are.',
    source: 'Shoup, The High Cost of Free Parking (2005); Gabbe et al. (2020)',
  },
  'overlay.rightsize': {
    text: 'An overlay on the seven steps, in Step 5b. It scores each cell people live in for distress (few residents, little floor area, vacant land or parking, a lot of street per resident) and sorts the city into three tiers: stabilize, reinvent and transform. With a negative \u201cNew residents to welcome\u201d, the most distressed cells empty first, in place of the usual rule (most exposed, then least central). Otherwise the residents of the transform tier move into the stabilize tier. The transform tier takes no new homes. Land no one lives on, such as parking lots and shopping strips, has no tier and can still be built on. The freed lots take the use you choose, and the results report the street length and service area that could be decommissioned. Moving residents toward the edge (a negative \u201cMove outlying residents to centers\u201d) works against it. Fairness: planned shrinkage has a contested history. Plans that withdrew services from some neighborhoods, or moved their residents, often fell on poor and minority neighborhoods that had little say, and the evidence for the full program is thin (Hollander and N\u00e9meth 2011). This is a what-if, not a plan: it ranks land by physical measures, not by who lives there, and shows who moves and where they go. A real program needs the consent, fair compensation and right of return of the people it moves. It is off in a clean slate, and in growth it moves only the grown city\u2019s thinnest cells, homes and workplaces together.',
    beginner: 'Decide which parts of a thin or shrinking city to keep, rebuild or empty. The emptiest, most spread-out blocks lose their residents first, and the land they free becomes green space or something else useful. This is a what-if: real programs like this have hurt the people they moved, so look at who moves and where they go.',
    source: 'Detroit Future City (2012); Hollander and N\u00e9meth, Housing Policy Debate (2011)',
  },
  'rightsize.threshold': {
    text: 'The share of the cells people live in that is designated transform: the most distressed ones. The next band, up to as many again, is reinvent, and the rest is stabilize. Higher values empty more of the city.',
  },
  'rightsize.reuse': {
    text: 'What the freed lots become. Green space counts as open space. Stormwater land is open space that also lifts the parking on it. With the water overlay on, it holds storm water, and a mix goes wholly to it. Productive landscape (gardens, orchards, meadows) counts as half open space. A mix puts low and wet land to stormwater, large lots to production, and the rest to green space.',
  },
  // ---- overlay: clustering (#163) ----
  'overlay.cluster': {
    text: 'An overlay on the seven steps, in every plan: how new, denser development sits relative to itself. At 0 the plan is as before. Toward clustered, new floor gathers into a few intense nodes: in sprawl repair each batch of new floor raises the appeal of the sites near it (along transit lines, with \u201cFollow transit\u201d above 0); on a clean slate the blocks at the planned stops are built denser; in growth the city grows along the corridors between its seeds. Toward spread out, new floor is pushed apart as gentle infill across many neighborhoods: in sprawl repair a site loses appeal near new floor, with a soft minimum spacing and a cap on how much one site takes; on a clean slate the density gradient flattens; in growth the city fills in between the corridors. The note under the card counts the nodes (groups of adjacent cells that each gain at least 0.3 floor-area ratio), the share of new homes within {len:400} of frequent transit, and how unevenly the new floor falls over the neighborhoods (a Gini index, 0 even to 1 all in one). Trade-offs: clustering supports frequent transit and walkable main streets, but concentrates change, and displacement pressure, in fewer neighborhoods; dispersal spreads change thinly, but cannot support frequent service on its own and can leave transit lines without riders. This is not the \u201cGather new buildings on fewer blocks (drawing)\u201d slider, which only changes how the same floor area is drawn. It moves where homes and jobs go, not how many. In growth, developed land depends on the seed more than on this slider, so read the Gini index there.',
    beginner: 'Should new homes and jobs spread thinly across many neighborhoods, or gather into a few busy places along transit lines? The middle keeps the plan as it is. Clustering makes frequent transit easier to support but packs change into fewer places; spreading out does the opposite.',
    source: 'Calthorpe, The Next American Metropolis (1993); Cervero and Kockelman, Transportation Research D (1997); Tachieva, Sprawl Repair Manual (2010)',
  },
  'cluster.transit': {
    text: 'How strongly the pull follows transit. At 0, new density gathers (or spreads) by itself, without regard to routes. At 1 it gathers only along transit routes and around stops, or, when spreading out, spreads across the transit network and stays out of car-only land as far as there is room. In sprawl repair the routes are today\u2019s frequent lines where the city has them, else every stop; the clean slate and growth plans use their own planned corridors and stops.',
  },
  'cluster.reach': {
    text: 'How far one site\u2019s pull or push carries, in distance along the street grid or the transit line. Short reach makes tight, small nodes; long reach makes broad nodes, or wider gaps when spreading out. The soft minimum spacing between intense sites when spreading out is 40% of it.',
  },
  // ---- overlay: the 15-minute city (#129) ----
  access: {
    text: 'An overlay on the seven steps, after the 15-minute city: everyone should reach six everyday functions (living, working, commerce, health care, education, and recreation) within a short walk or ride. On, Step 3 adds small mixed-use hubs where the most residents lack the most functions, under a land budget, and every center takes on its full mix of uses; zoning, density and transit then follow the centers as usual. Off, the access figures are still reported and nothing else changes.',
    beginner: 'Plan the city so shops, work, health care, school and a park are all a short walk from home. The map and the numbers update at once.',
    source: 'Moreno et al., Smart Cities (2021)',
  },
  'access.minutes': {
    text: 'The longest trip that counts as close, from 10 to 20 minutes. Trips run on the street network, at about {speed:5} on foot and {speed:14} by bicycle. A longer limit reaches more residents, so it asks less of the plan.',
  },
  'access.mode': {
    text: 'On foot, or by bicycle. A bicycle covers three times the ground in the same minutes on the same streets, so it is a faster speed, not a separate bike network.',
  },
  'access.hubs': {
    text: 'Land the plan may give to new hubs, in units. A neighborhood hub (shops, work, a school or library, and a plaza or park) costs 1; a town hub, which also holds a clinic, costs 2. Each goes where the most residents lack the most functions, at least {len:500} from any other center. A hub is assumed to open: its services count even where the plan adds no floor area there, and the results say how many hubs that is. 0 only changes the mix of uses at the existing centers.',
  },
  'access.categories': {
    text: 'Which of the six functions count toward \u201ceverything\u201d. Turn one off to see how much of the gap it explains. Every function has a proxy in the city data (parks for recreation, school grounds for education); bundles with the pipeline\u2019s amenity counts add shops, pharmacies, clinics and libraries. Civic cells of schools, universities, hospitals and clinics count as education and health care.',
  },
  accessAll: {
    text: 'Share of residents who reach every chosen function (a home, a job, everyday shopping, health care, a school and a park or plaza) within the chosen travel time, on the street network. Today\u2019s figure is the tick. \u201cLiving\u201d is always met, because a resident\u2019s own home counts, so the other five decide the figure. In a clean slate or growth plan it counts what the plan lays out, and assumes every center gets its full mix of uses.',
    beginner: 'The share of people who can get to shops, work, health care, a school and a park without a long trip. Higher means fewer errands need a car.',
    source: 'Moreno et al., Smart Cities (2021)',
  },
  accessCategory: {
    text: 'Share of residents with this function within the chosen travel time. The figure below it is the land where homes lack it.',
  },
  'layer.access': {
    text: 'Where homes stand, colored by how many of the chosen functions are within the travel time: dark where all are, pale where few are.',
  },
  'overlay.street': {
    text: 'An overlay on the seven steps. It turns the street network into a plan of its own: collectors and arterials form the perimeter, and the local streets between them become calm cells, closed to through traffic with modal filters (bollards or planters that let walkers, cyclists and emergency vehicles pass). Part of the interior street area is given back as green space or plaza. The costs are reported next to the benefits: through trips go around by the perimeter, so it carries more traffic. In sprawl repair it works on today\u2019s streets; on a clean slate or growth plan it reads the superblock street pattern, and only the share given back changes the plan. Off by default.',
    beginner: 'Quiet the side streets. Neighborhoods between the main roads keep their own streets for homes, walking and biking, and cut-through traffic stays on the main roads. Some street space becomes green space. The panel shows the benefit and the cost.',
    source: 'Rueda, Superblocks (Barcelona, 2018); Aldred and Goodman, low-traffic neighborhoods (2020)',
  },
  'street.mode': {
    text: 'Filters closes the calm cells that streets and main roads already outline, with modal filters only, and gives back a small share of the street at the filters (pocket plazas). Superblocks also cuts larger areas into cells along designated through streets, lets cells be larger, and can give back all of the interior street.',
  },
  'street.cellSize': {
    text: 'How wide a calm cell is meant to be. A piece of the local street network qualifies when it is between half this size and one and a half times it (twice in superblock mode), and opens onto a main road. Smaller cells mean more filters and shorter detours.',
  },
  'street.reclaim': {
    text: 'The share of the interior street area given back. Of what is reclaimed, a quarter becomes frontage the cell can build on, and the rest is green space or plaza (all of it on a clean slate or in growth). It never exceeds the interior street area. In filters mode only a fifth of the interior street can be reached.',
  },
  'ss.calmShare': {
    text: 'The share of residents in the repaired city who live inside a calm cell.',
  },
  'ss.cells': {
    text: 'Calm cells formed, and how many have a through route that filters cut (two or more entrances from main roads), with the number of modal filters.',
  },
  'ss.reclaimed': {
    text: 'Interior street area given back as green space, plaza or frontage, next to the interior street area in all cells. It cannot exceed it.',
  },
  'ss.through': {
    text: 'Length of the local streets that were shortcuts between main roads and no longer are. On a clean slate or in growth, every local street inside the superblocks.',
  },
  'ss.detour': {
    text: 'A cost. How much farther, on average, a trip that used to cut through a cell now drives by going around it, and the share of cell-crossing routes that go around.',
  },
  'ss.traffic': {
    text: 'A cost, as an indicator and not a forecast. Vehicle trips a day (an assumed three per resident, 15% of them cut-through) that move to the perimeter roads, and for each length of the roads that border the cells. Traffic can also disappear when a route gets slower; the model does not count that, so this is the worst case.',
  },
  streets: {
    text: 'Willingness to cut new streets through superblocks. Higher favors disconnected sites, such as cul-de-sacs and malls, for repair.',
    source: TACHIEVA,
  },
  terrain: {
    text: 'Scales every preservation weight at once. Higher protects more of the landscape; lower opens more of it to building. A weight that reaches 100% bars building there: at the default weights, floodplain from about ×1.15 and creek and lake setbacks from ×1.25.',
  },

  // ---- step 6: retreat ---------------------------------------------------------------------
  consolidation: {
    text: 'Share of the people who live in outlying low-density areas who move into the walk sheds of the core and town centers, on top of the new residents. Sending areas are cul-de-sac subdivisions and other car-dependent residential land that no center or transit corridor reaches (sub-urban, T3, outside every center\u2019s walk shed); retreat comes first, so no one moves twice. Their homes come out, their lots become open space, and they are housed first in the centers, so the city\u2019s total stays today\u2019s residents plus the new ones. The slider tops out at 50%. Below None (at the Intermediate and Advanced levels) the slider runs the other way, as a provocation, not a recommendation: a share of the residents in the walk sheds of every center (up to 25%) leave for new low-density homes (T3, or the best vacant land first) at the edge of the city, farthest from the center first. Their old homes lose that share of their floor area, and developed land and paved-over cover rise. Only as many move as the edge has room for, so the city keeps its people.',
    beginner: 'Moves some of the people who live far out in spread-out, car-dependent neighborhoods into the walkable centers, along with the new neighbors. Their old lots turn into open space. The city has the same number of people either way; they just live closer together.',
  },
  hazardMove: {
    text: 'Share of the residents on flood, wildfire and nuisance land who move out of it into the walk sheds of the core and town centers (managed retreat, Step 6). It sets the same share for all three hazards; the Step 6 switches and shares set each one alone, and this slider reads Custom when they differ. What counts as a hazard zone follows the Step 6 extents: the mapped floodway (or the wider floodplains you pick), the mapped wildfire land, and the buffers around airports, ports, landfills, wastewater and power plants plus the aviation-noise contour. A cell joins once 15% of it is exposed. Flood and fire land becomes open space; nuisance land keeps its jobs but takes no new homes. Below None (at the Intermediate and Advanced levels) the slider runs the other way, as a provocation, not a recommendation: it relaxes the Step 2 penalties for flood, wildfire and nuisance land (and lifts the natural floodway) in proportion, and draws the new residents you welcome to that land first, so more of them end up exposed. It needs new residents to welcome, and the Step 6 retreat shares go to 0 while it is on.',
    beginner: 'Helps people who live where floods, wildfires or noisy and smelly neighbors (airports, ports, landfills, wastewater and power plants, loud aircraft) put them at risk to move somewhere safer, into the walkable centers. A flood zone is the mapped floodway; a fire zone is the mapped wildfire land; a nuisance zone is the land closest to those neighbors. Slide it up to move more of them. The city keeps the same number of people. At the Intermediate and Advanced levels the slider also runs the other way, as a provocation: new neighbors are steered onto the risky land, to show what that would cost. It is not a recommendation.',
  },
  'retreat.flood': {
    text: 'Share of residents on flood land who move to the core and town centers. Their land becomes open space. A cell joins the retreat once 15% of it is flood land.',
    source: 'FEMA National Flood Hazard Layer',
  },
  'retreat.fire': {
    text: 'Share of residents on wildfire-exposed land who move. Their land becomes open space. A cell joins the retreat once 15% of it is exposed.',
    source: 'USDA Forest Service, Wildfire Risk to Communities',
  },
  'retreat.nuisance': {
    text: 'Share of residents near nuisances (airports, ports, landfills, wastewater plants, power plants, industry) or inside the aviation noise contour who move. The land keeps its jobs but takes no new homes.',
  },
  'retreat.on.flood': {
    text: 'Turns flood retreat on or off. Off keeps every home where it is; the Step 2 flood penalty still applies. Turning it back on restores the last share you chose.',
  },
  'mitigation.on': {
    text: 'Turns flood mitigation on or off: engineered measures that shrink the mapped floodplain so the land can stay in use, as an alternative or a complement to retreat. The Step 2 penalties, retreat, the clean slate and the metrics all read the shrunken extents. Mitigated land is not safe: it stays a residual risk on the map and in the metrics. Turning it back on restores the last reduction you chose.',
  },
  'mitigation.reduction': {
    text: 'How much of the mapped floodplain the measure takes on: channel, levee and detention remove this share of the 100-year and 500-year extents (levees the 100-year only), closest to the channel first; fill removes this share of the 100-year extent, farthest cells first. The regulatory floodway never changes, since building in it raises flood heights elsewhere. This is a first-pass screen from distance to the creek, not an engineering design.',
  },
  'mitigation.measure': {
    text: 'One measure at a time, since stacking them would count the same land twice; retreat combines with any of them. Channel improvements (widening, culverts, engineered creeks) shrink both extents. Levees and floodwalls take land out of the 100-year floodplain only, as FEMA treats areas protected by levees. Detention basins take whole cells of unbuilt land within {len:2000} of the channel, highest ground first, with an area of 0.3 times the floodplain area removed; if too little land fits, the reduction scales down and the metrics report what was achieved. Basin land becomes open space in every plan. Fill raises 100-year land (a {depth:0.6} depth over the footprint, like a site-by-site LOMR-F) and pushes 15% of that footprint\u2019s area of nearest 500-year land into the 100-year extent; the \u201cWhich land to raise\u201d choice says where it goes first. Stream restoration widens the riparian corridor and reconnects the floodplain: it takes half the floodplain a channel project of the same size would, but turns unbuilt land within {len:300} of the channel into greenway (open space, sector O-2). Whatever the measure, the land stays a residual risk.',
  },
  'mitigation.penalty': {
    text: 'A Step 2-style weight on residual-risk land, the land mitigation took out of the mapped floodplain. 0 treats it as safe for new development; 100% prohibits it. Mitigated land is not safe: channels can be overtopped, levees can fail and fill displaces storage nearby. It steers where new homes go, so it moves \u201cNew homes on mitigated land\u201d far more than the headline totals: population, homes and floor area follow the growth target, so homes kept off this land are placed elsewhere, and the residents already living on it stay unless retreat moves them.',
  },
  'retreat.on.fire': {
    text: 'Turns wildfire retreat on or off. Off keeps every home where it is; the Step 2 wildfire penalty still applies. Turning it back on restores the last share you chose.',
  },
  'retreat.on.nuisance': {
    text: 'Turns nuisance retreat on or off, for the buffers and the aviation noise contour together. Off keeps every home where it is; the Step 2 nuisance penalty still applies.',
  },
  'extent.flood': {
    text: 'How much flood land counts as exposed: the regulatory floodway alone, that plus the 100-year floodplain, or both plus the 500-year floodplain. The wider the extent, the more land and residents the retreat and the Step 2 penalties cover.',
    source: 'FEMA National Flood Hazard Layer',
  },
  'extent.fire': {
    text: 'Which land counts as wildfire-exposed. Transmission zone is wildland vegetation near homes that carries fire to them. Plus directly exposed adds land the vegetation can reach, which takes in many foothill neighborhoods.',
    source: 'USDA Forest Service, Wildfire Risk to Communities',
  },
  'buffer.fire': {
    text: 'Widens wildfire exposure past the mapped fire land by a flat distance, since most homes lost in recent fires burned inside built areas from embers and house-to-house spread. Most ember ignitions happen within about {len:400}, and many within half a mile, of the flame front. The Step 2 wildfire penalty and the "within the wildfire buffer" count use the widened extent; retreat and the exposed-land count stay on the mapped zones, since moving every home near wildland would empty much of a foothill city. Zero is the mapped zones only.',
    source: 'NIST and IBHS post-fire studies; USDA Forest Service, Wildfire Risk to Communities',
  },
  'penalty.fire': {
    text: 'How strongly wildfire-exposed land (the extent and buffer above) repels new homes, whatever the retreat switch says. 0 ignores wildfire when siting growth; 100% keeps new homes off it. The clean slate and growth leave such land unbuilt at any setting above 0. Scenarios set this: most use 60%, and Safe ground uses 100%. It scales with Terrain sensitivity.',
    source: 'USDA Forest Service, Wildfire Risk to Communities',
  },
  'penalty.nuisance': {
    text: 'How strongly land inside the nuisance buffers and the aviation noise contour repels new homes, whatever the retreat switch says. 0 ignores them when siting growth; 100% keeps new homes out. The clean slate and growth leave such land unbuilt at any setting above 0. Scenarios set this: most use 60%, and Safe ground uses 100%. It scales with Terrain sensitivity.',
  },
  bufferKind: {
    text: 'Which kind of nuisance the buffer below sets: industrial land, airports, ports, landfills, wastewater plants or power plants (only the kinds this city has). Industry carries most of the effect and starts off; the others keep their own distances until you pick them. The buffer and the retreat switch above act together: the buffer says how far, the switch says whether the people inside it move. A wide buffer leaves less land to build on, so if the target stops fitting, raise Intensity.',
  },
  'buffer.industry': {
    text: 'Distance from industrial land within which homes count as exposed. Zero means industry is not a nuisance; retrofitting it is often a goal of sprawl repair.',
    source: 'OpenStreetMap landuse=industrial',
  },
  'buffer.airport': { text: 'Distance from an airport within which homes count as exposed. Zero means airports are not a nuisance.', source: 'OpenStreetMap aeroway' },
  'buffer.port': { text: 'Distance from a port or harbor within which homes count as exposed. Zero means ports are not a nuisance.', source: 'OpenStreetMap landuse=port' },
  'buffer.landfill': { text: 'Distance from a landfill within which homes count as exposed. Zero means landfills are not a nuisance.', source: 'OpenStreetMap landuse=landfill' },
  'buffer.wastewater': { text: 'Distance from a wastewater plant within which homes count as exposed. Zero means wastewater plants are not a nuisance.', source: 'OpenStreetMap man_made=wastewater_plant' },
  'buffer.power': { text: 'Distance from a power plant (rooftop and solar arrays excluded) within which homes count as exposed. Zero means power plants are not a nuisance.', source: 'OpenStreetMap power=plant' },
  relocate: {
    text: 'A provocation: read the city as if the facility itself were gone. A switched-on facility stops counting as a nuisance everywhere: its buffer (and, for the airport, its aviation noise contour) no longer weighs on new homes, drives retreat or counts as exposure, and the facility\u2019s own grounds become ordinary land that sprawl repair and the clean slate may build on. The usual center scoring decides whether a center lands there; none is added. The facility does not disappear: it has to go somewhere else in the region, and moving it moves its burden onto another community, often one with less say. This is a what-if, not a recommendation, and the model does not place the new site. Ports are not offered: a port cannot move away from its water, and industry is land use, not one facility.',
    beginner: 'Imagine the airport, landfill, wastewater plant or power plant were moved out of town. The land and the people near it are freed from it, but the facility has to go somewhere, and the people who live near its new home carry the burden. This is a what-if, not a recommendation.',
  },
  'relocate.airport': { text: 'Treat the airport as gone: its buffer and aviation noise stop counting, its grounds become developable land, and a clean slate no longer keeps it as fixed infrastructure. A region still needs an airport somewhere, and the noise moves with it.', source: 'OpenStreetMap aeroway' },
  'relocate.landfill': { text: 'Treat landfills as gone: their buffers stop counting and their grounds become developable land. The waste still has to go somewhere, and a new landfill burdens its own neighbors. Closed landfills need long monitoring before anything is built on them.', source: 'OpenStreetMap landuse=landfill' },
  'relocate.wastewater': { text: 'Treat wastewater plants as gone: their buffers stop counting and their grounds become developable land. A city still needs its sewage treated, so the plant would be rebuilt elsewhere, usually downstream and next to someone else.', source: 'OpenStreetMap man_made=wastewater_plant' },
  'relocate.power': { text: 'Treat power plants as gone: their buffers stop counting and their grounds become developable land. The power still has to be made somewhere, and a new plant burdens its own neighbors.', source: 'OpenStreetMap power=plant' },
  noise: {
    text: 'Land at or above this aviation noise level counts as exposed. Levels are 24-hour averages (LAeq). The data has contours at 45, 50, 55, 60, 70 and 80 dB, so those are the choices; any other level would give the same map as the one above it. Off ignores noise; 60 dB is the default, and federal guidance discourages homes above about 65 dB (day-night average).',
    source: 'U.S. DOT National Transportation Noise Map',
  },
  keepInfrastructure: {
    text: 'Clean slate: a new city would still need its airport and seaport. Keeping them leaves their footprints unbuilt and keeps homes out of their buffers (Step 2 nuisance distances), even with nuisance retreat at 0. Off, they are cleared and treated as ordinary land. Growth always keeps them.',
  },
  localBus: {
    text: 'Clean slate: add neighborhood bus routes. Each neighborhood center is linked to the nearest point on the network that already reaches a core or town center, so every center has a bus that connects to the trunk corridors. Their stops count toward "Near a bus stop". Off leaves only the trunk corridors.',
  },
  cleanJobs: {
    text: 'Clean slate: how many jobs to plan. "Today\u2019s jobs" keeps the city\u2019s current estimate, with fewer workplaces in mixed-use blocks where they would hold more. A target sets jobs per home instead; about 1.5 is a balanced community, and today\u2019s ratio is often higher where many people commute in.',
  },

  streetPattern: {
    text: 'Clean slate and growth: how the new streets are laid out. Square is today\u2019s {len:100} grid. The others turn it, or swap in a different tessellation: each block is one face of the street network. Changing it changes street area, walking distances and every block\u2019s shape.',
  },
  'streetPattern.square': {
    text: 'Square: {len:100} blocks, {len:200} \u00d7 {len:100} in the suburban edge. Simple, legible and efficient lots, but every corner is a four-way crossing, so there are many conflict points. The default.',
  },
  'streetPattern.rotated': {
    text: 'Rotated grid: the same square grid turned to an angle, to fit the city\u2019s existing street bearing or a slope. Same efficiency and walking directness as the square grid; the buildings follow the new angle.',
  },
  'streetPattern.hex': {
    text: 'Hexagonal: three-way intersections only, no four-way crossings, so fewer places where cars and walkers conflict and slower through traffic. Good for neighborhoods. Walking is about as indirect as on a square grid, and the six-sided blocks have angled lots.',
  },
  'streetPattern.triangular': {
    text: 'Triangular (diagonals): a grid with diagonals, like L\u2019Enfant\u2019s Washington. Walking across town is much shorter, but every intersection joins six streets and the triangular blocks make odd, pointed lots.',
  },
  'streetPattern.voronoi': {
    text: 'Organic (Voronoi): blocks grown around jittered points, with streets along their edges, like a medieval town. Mostly three-way intersections and fairly direct walking, but irregular lots.',
  },
  'streetPattern.terrain': {
    text: 'Terrain-following: streets run along the contours and straight down the fall line, so cross streets stay gentle. Blocks get shorter down steep slopes, which means more contour streets and easier grades. On flat ground this is the square grid. Best in the foothills.',
  },
  'streetPattern.superblock': {
    text: 'Superblocks: arterials every {len:400} to {len:800} with local streets between them. The local streets inside each superblock connect to the arterial on one side only, so cars cannot cut through, while people on foot still can. Calmer interiors, but drivers detour onto the arterials.',
  },
  streetBlockSize: {
    text: 'Average block size for the rotated, hexagonal, triangular, organic, terrain-following and superblock patterns. Small blocks, about {len:70} on a side, mean more streets, more intersections and shorter walks. Large blocks, about {len:140} on a side, mean fewer streets and more land for buildings. The square pattern stays at the model\u2019s {len:100} cells, and it alone has longer blocks, {len:200}, at the suburban edge (T3), so any other pattern gives the edge more street.',
  },
  streetArterial: {
    text: 'Superblock pattern: how far apart the arterials run, from {len:400} to {len:800}. Wider spacing makes bigger, calmer interiors and longer drives around them.',
  },
  streetBearing: {
    text: 'How far the grid is turned, in degrees counterclockwise. "City\u2019s own" uses the prevailing bearing of today\u2019s street network, so new blocks line up with the old ones. Applies to the rotated, hexagonal, triangular and superblock patterns.',
  },
  streetIrregularity: {
    text: 'How far the organic pattern\u2019s block centers stray from a regular lattice. Low is nearly a square grid; high gives blocks of very different sizes and shapes.',
  },
  'street.intersections': {
    text: 'Intersections of three or more streets, per square kilometer of block area. More intersections mean shorter blocks and more route choices, but also more crossings to manage.',
  },
  'street.threeWay': {
    text: 'Share of intersections where three streets meet. Three-way (T) intersections have fewer conflict points and calm traffic.',
  },
  'street.fourWay': {
    text: 'Share of intersections where four streets cross. These have the most conflict points; the rest of the intersections join five or more streets.',
  },
  'street.detour': {
    text: 'Route directness: walking distance along the streets over straight-line distance, measured on a sample of the pattern. 1.0 would be a straight line; a square grid is about 1.27.',
  },
  'street.cityDetour': {
    text: 'Route directness measured on this city\u2019s own streets: street distance over straight-line distance between sampled intersections {len:300} to {len:1500} apart. Blocks cut at the edge of the built area and rivers or steep ground push it above the pattern\u2019s ideal value.',
  },
  'street.cityShare': {
    text: 'Share of the land given to streets, from the length of street in this city\u2019s own network for the land it serves, scaled to the planning tables. It rises where the built area has a long, ragged edge.',
  },
  'street.through': {
    text: 'Superblocks: the share of street segments open to through traffic. The rest are local streets inside the superblocks, closed to cars passing through; they are still open to walking and biking.',
  },
  'street.carDetour': {
    text: 'Superblocks: route directness for cars, which cannot use the closed interior streets. It is higher than the walking value because drivers go around on the arterials.',
  },
  'street.blockHa': {
    text: 'Mean block area. Smaller blocks are more walkable and give more street frontage, but need more street.',
  },
  'street.share': {
    text: 'Share of the land given to streets in a mixed-use neighborhood (T4\u2013T6). The more street, the less land for buildings and the more pavement.',
  },

  // ---- toolbar -----------------------------------------------------------------------------
  epoch: { text: 'Switch the map between today\u2019s city and the plan.' },
  retreatShow: { text: 'Open the Hazards & nuisances map: flood classes, wildfire exposure, nuisance buffers and aviation noise, with the land under retreat drawn solid.' },
  mapColors: {
    text: 'What the map\u2019s colors show. Repair domains, development penalty, center siting and hazards describe today, so the map stays on today for them.',
  },
  relief: {
    text: 'Exaggerates terrain height so landforms read at regional scale, from 1\u00d7 (as built) to 5\u00d7. It changes the view only, not the plan.',
  },
  'view.compass': { text: 'The direction the map faces. Click to turn the map north-up again. On a touchscreen, twist two fingers to turn the map, pinch to zoom, and drag two fingers up or down together to tilt it.' },
  'view.rotateLeft': { text: 'Turn the map 15\u00b0 counterclockwise (hold Shift for 45\u00b0). Shortcut: Q.' },
  'view.rotateRight': { text: 'Turn the map 15\u00b0 clockwise (hold Shift for 45\u00b0). Shortcut: E.' },
  'view.tilt': {
    text: 'The angle of the view, from 0\u00b0 (straight down) to 80\u00b0 (nearly level). Shortcuts: R tilts toward level, F toward straight down.',
  },
  'city.live': {
    text: 'Builds a US city here in your browser from OpenStreetMap, terrain tiles and FEMA flood zones, for cities up to about {dist:20} across; it takes a few minutes. Wildfire risk, aviation noise and mountain view corridors are not available, so those settings change nothing, and a city whose flood zones cannot be reached shows no floodplains. Residents are estimated from building footprints and levels; the prebuilt cities use 2020 Census counts instead. The city is kept in this browser, and you can remove it from this window.',
    source: 'OpenStreetMap, AWS terrain tiles, FEMA National Flood Hazard Layer',
  },
  'view.plan': { text: 'Look straight down with north at the top, like a printed plan.' },
  'view.reset': { text: 'Return to the default view of the city: north-up, default angle and zoom.' },
  'layer.flood': { text: 'FEMA floodway, 100-year and 500-year floodplains. Where FEMA has not mapped, a lighter shade marks an estimate from the terrain (low ground near a stream).', source: 'FEMA National Flood Hazard Layer; USGS 3DEP elevation' },
  'layer.buffers': { text: 'Creek and lake setbacks, at the widths set in Step 2.' },
  'layer.openSpace': { text: 'Parks, preserves and other open space mapped in OpenStreetMap.' },
  'layer.roads': { text: 'Today\u2019s streets from OpenStreetMap, or a clean slate\u2019s new grid.' },
  'layer.streetNames': { text: 'Names of the major streets, drawn along the road. Arterials show first; collectors join as you zoom in. Hidden on clean-slate and growth plans, where today\u2019s streets are gone.' },
  'layer.walksheds': { text: 'Land within a 5-minute ({len:400}) walk of each center, measured on the street network.' },
  'layer.viewCorridors': { text: 'Sightlines from public parks to the mountain backdrop, under which height is capped.' },
  'overlay.water': {
    text: 'An overlay: the plan is fitted around a blue-green network of drainage lines found in the terrain, laid out before the centers. The lines are widened into open corridors, low points become storage, new building keeps out of both, impervious cover is capped beside them, and some parking and street area along them becomes swales. It stacks with the other overlays, runs after Step 2 and before Step 3, and is not a hydrologic model. It pairs well with the Green weave and Park city scenarios.',
    beginner: 'Plan the city around where rainwater flows: keep the creeks, drainage lines and low spots open as green corridors and ponds, and build on higher ground. A rough terrain-based guide, not a flood model.',
  },
  'water.corridorWidth': {
    text: 'Width of the open corridor along each drainage line. Wider corridors keep more land open and cost more floor area. The corridor takes its share of each cell it crosses. No center goes where it takes half of the cell or more, and a new city leaves a cell alone where it takes 60%.',
  },
  'water.capture': {
    text: 'How much of a design storm\u2019s runoff the network\u2019s storage zones, basins and swales are sized to hold. Higher adds more storage zones at the low points on the drainage lines, up to a few percent of the city. Storage stops at 4% of the city, or when no open low ground is left; the note below says when that limit is reached.',
  },
  'water.depave': {
    text: 'The share of the parking and a quarter of the street area along the network that becomes swales and detention. Higher lowers impervious cover and runoff, and adds green space. It does not close the streets.',
  },
  'layer.transit': { text: 'The designed transit network: lines, stops and the trip ends it serves.' },
  'layer.frequent': {
    text: 'The transit lines that run today every 20 minutes or better, from each agency\u2019s published schedule: a weekday\u2019s median gap between buses or trains at midday (10:00 to 15:00). Drawn thin and muted under the designed network, in the agency\u2019s color; hover a line for its name and headway. Scheduled, not observed, service.',
    beginner: 'The bus and rail lines that come every 20 minutes or better today. Hover a line to see how often it runs.',
    source: 'Agency GTFS feeds via the Mobility Database; OpenStreetMap routes where a city has none',
  },

  // ---- metrics -----------------------------------------------------------------------------
  population: {
    text: 'Residents after the plan, and the change from today. In the prebuilt cities, today\u2019s residents are 2020 Census block counts.',
    beginner: 'How many people live in the city after the plan, and how that compares with today.',
  },
  homes: {
    text: 'Homes after the plan. Every new resident needs a share of a home: about 2.1 people per new home, against 2.3 in today\u2019s. A new city rehouses everyone, so it needs more homes for the same people. People who move within the city also go from larger households to smaller ones, so homes can rise with no growth.',
    beginner: 'How many homes the city has after the plan, compared with today.',
  },
  jobs: {
    text: 'Jobs, estimated from nonresidential floor area. New floor counts one job per {floor:45}. Today\u2019s buildings use a rate by type, from {floor:28} (offices) to {floor:140} (warehouses) and {floor:250} (churches), and {floor:70} where the type is not known, so they average fewer jobs for their size. New centers mix homes with shops and offices, so jobs rise even when people only move within the city; today\u2019s workplaces stay.',
    beginner: 'How many jobs the city has after the plan, estimated from the size of its shops and offices.',
  },
  greenHa: {
    text: 'Parks, preserves, farmland and any other dry land that is not developed, including land freed by managed retreat and new view parks. Each piece of land counts once.',
    beginner: 'The land kept as parks and open space, including land cleared of buildings in flood and fire zones.',
  },
  greenPerResident: { text: 'Green and open space per resident. It falls as population grows even when green space is added.' },
  densityDuAc: { text: 'Homes per acre of developed land, streets included. About 15 supports frequent bus service.', source: TACHIEVA },
  imperviousShare: { text: 'Share of land under roofs and pavement. Less impervious cover means less runoff and heat.' },
  developedHa: {
    text: 'Hectares in urban use: the city\u2019s footprint. Less land for the same people means less sprawl.',
  },
  runoffIndex: {
    text: 'The share of the rain from one illustrative design storm that leaves as runoff, after the blue-green network\u2019s storage. Pavement sheds most of it and open ground little, so it falls as impervious cover falls and as storage grows. A screening index on the terrain, not a hydrologic model: no soils, rainfall record, pipes or flood depths.',
    beginner: 'How much of a heavy rain runs off instead of soaking in or being held. Lower is better. A rough guide, not a flood forecast.',
  },
  stormStorageM3: {
    text: 'What the blue-green network can hold: its storage zones, any detention basins or restored greenway from Step 6, and the swales made by depaving. Storage zones and basins count as cell area times a depth.',
    beginner: 'How much stormwater the plan\u2019s ponds, basins and swales can hold.',
  },
  pluvialResidents: {
    text: 'Residents living on a drainage line or in a low spot where rain collects, which the network\u2019s storage lowers in proportion to the share of the storm it holds. Rain-driven flooding, apart from the mapped river floodplains. Estimated from the terrain alone.',
    beginner: 'People who live where rainwater gathers or runs through. Lower is better.',
  },
  jobsPerHome: {
    text: 'About 1.5 is a balanced community. Far above it means many people commute in; far below, a bedroom suburb.',
  },
  walkShedShare: { text: 'Residents within a 5-minute ({len:400}) walk of a chosen center, on the street network.' },
  transitShare: {
    text: 'Residents within {len:400} of a bus stop: today\u2019s stops in sprawl repair, and in a new city the stops on the plan\u2019s own corridors, which also set where it builds more densely. The network designed in Step 4 is drawn on top and has its own figure there.',
    beginner: 'The share of people who live a short walk from a bus stop. Higher means more people can get around without a car.',
  },
  frequentShare: {
    text: 'Residents within {len:400} of a stop on a line that runs every 20 minutes or better today (median midday headway on a weekday, from the agency\u2019s schedule), measured on the street network. Today\u2019s lines stay where they are in every plan, so the proposed figure shows how the plan moves people toward or away from them. In a clean slate or growth plan it leaves out the plan\u2019s own lines, which \u201cNear a bus stop\u201d counts.',
    beginner: 'The share of people who live a short walk from a bus or train that comes every 20 minutes or better. Higher means more people can rely on transit without checking a timetable.',
    source: 'Agency GTFS feeds via the Mobility Database',
  },
  nearGreenShare: {
    text: 'Residents within {len:400} of a park or open space.',
    beginner: 'The share of people who live a short walk from a park or open space. Higher means more people have green space nearby.',
  },
  transitSupportive: {
    text: 'Centers whose quarter-mile walk shed reaches 15 homes per acre of developed land, enough to support frequent bus service.',
    source: TACHIEVA,
  },
  'net.km': { text: 'Total length of line: the cost to build and run.' },
  'net.stops': { text: 'Stops at every end and junction, then evenly along the line, about every {len:500}.' },
  'net.coverage': { text: 'Share of residents within a {len:400} walk of a stop: along today\u2019s streets in sprawl repair, and on the plan\u2019s own street pattern in the other plans. It is measured like \u201cNear a bus stop\u201d, so the two can be compared.' },
  'net.travelMin': {
    text: 'Mean door-to-door time between the main centers: walk to the line, ride at {speed:22} with stops, walk off (or walk all the way when that is quicker).',
  },
  'net.crosstownMin': {
    text: 'Mean door-to-door time between hubs away from the core (more than {dist:1.5} out): the trips a ring speeds up.',
  },
  'net.throughCore': {
    text: 'Share of crosstown trips whose ride passes within {dist:1} of the core: each is a transfer downtown. 100% is a pure hub and spoke.',
  },
  'net.coreVulnerability': {
    text: 'The mean rise in center-to-center time when one of the busiest links within {dist:1} of the core is cut. A hub and spoke depends most on them.',
    source: 'Kay et al. (2022)',
  },
  'net.vulnerability': {
    text: 'The mean rise in center-to-center time when one link is cut, over links from busiest to quietest. Lower means a sturdier network.',
    source: 'Kay et al. (2022)',
  },
  'net.gini': {
    text: 'How unevenly traffic is spread over the lines: 0 spreads it evenly, 1 puts it all on one link.',
    source: 'Leite & De Bacco (2024)',
  },
  'net.branching': {
    text: 'Share of network nodes where three or more links meet: high for trees and grids, low for simple lines.',
    source: 'Leite & De Bacco (2024)',
  },
  floodResidents: { text: 'Residents living in the FEMA 100-year floodplain, after any flood mitigation in Step 6 (which shrinks the extent).', source: 'FEMA National Flood Hazard Layer' },
  floodResidentsBefore: { text: 'Residents in the 100-year floodplain as mapped, before flood mitigation. Compare with the row above to see what the measures remove.', source: 'FEMA National Flood Hazard Layer' },
  mitigatedNewHomes: { text: 'New homes the plan puts on land that flood mitigation took out of the mapped floodplain. The residual-risk penalty in Step 6 acts on exactly these: raise it and they fall as homes go elsewhere, while the headline totals barely move because they follow the growth target.' },
  mitigatedProtected: { text: 'Residents on land that flood mitigation took out of the 100-year floodplain, before counting residents that fill newly exposes.' },
  fillExposedResidents: { text: 'Fill displaces flood storage, so a share of the nearest 500-year land joins the 100-year floodplain. These residents are newly exposed by the fill; compare with the residents protected.' },
  fillExposedHa: { text: 'Land fill pushed into the 100-year floodplain (shown on the hazards map as displaced by fill).' },
  greenwayHa: { text: 'Greenway gained by stream restoration: unbuilt land within {len:300} of the channel that is widened into the riparian corridor. It becomes open space (sector O-2) in every plan.' },
  'compare.table': { text: 'For sprawl repair and the clean slate. The same flooding settings three ways: flood retreat alone, the chosen measure alone, and both. Each column is a model run with only flood retreat and the measure changed, so wildfire and nuisance retreat are left out. Protected residents are net of those fill newly exposes. Land given up is land retreat turns to open space plus detention basins; greenway gained is not counted as given up. The cost index is relative and has no entry for retreat. Residual risk counts residents on mitigated land, who are not safe.' },
  mitigatedResidents: { text: 'Residents on land that flood mitigation took out of the mapped floodplain. This is residual risk, not safety: a channel can be overtopped and a levee can fail.' },
  mitigatedHa: { text: 'Land that flood mitigation took out of the mapped 100- and 500-year floodplains. It stays a residual risk.' },
  mitigationAchieved: { text: 'The share of the reduction you asked for that the measure delivers. Detention can fall short when too little unbuilt, unmapped land lies within {len:2000} of the channel; the reduction then scales down.' },
  detentionHa: { text: 'Land given up to detention basins. It becomes open space (sector O-2) in every plan.' },
  fillM3: { text: 'Volume of fill placed: the filled footprint times a depth of {depth:0.6}. Fill displaces storage, so nearby 500-year land moves into the 100-year extent.' },
  mitigationCost: { text: 'A relative index, not money: one point is about {vol:1000} of fill. Channel, levee and stream restoration work are priced from the length of reach treated (restoration adds a small charge for the greenway land), detention from the storage area and fill from its volume. The unit costs are rough placeholders for comparing measures, not from a verified source, so treat the index as indicative.' },
  leveeAgainResidents: { text: 'Residents on land a levee protects, who are exposed again when it fails (the failure toggle in Step 6).' },
  fireResidents: {
    text: 'Residents on land exposed to wildfire: the transmission zone of wildland vegetation near homes and, with the wider extent in Step 6, directly exposed land.',
    source: 'USDA Forest Service, Wildfire Risk to Communities',
  },
  fireBufferedResidents: {
    text: 'Residents on wildfire-exposed land or within the Fire buffer of it (Step 6). Equals the exposed-land count when the buffer is off.',
    source: 'USDA Forest Service, Wildfire Risk to Communities',
  },
  nuisanceResidents: { text: 'Residents within the Step 6 buffers around industry, airports, ports, landfills, wastewater and power plants. Aviation noise is counted separately.' },
  noiseResidents: {
    text: 'Residents on land at or above the aviation noise level set in Step 6.',
    source: 'U.S. DOT National Transportation Noise Map',
  },
  retreated: {
    text: 'Residents who move to the core and town centers under managed retreat, by the hazard that moved them. A cell exposed to several hazards splits its share among them.',
  },
  whoRetreats: {
    text: 'Who lives on the land managed retreat moves people from, and who is left on exposed land, next to the whole city. Renters is the share of households that rent. Cost-burdened is the share of renter households paying 30% or more of their income on rent. Median income is the middle of the block groups\u2019 median household incomes, weighted by residents, with the middle half in parentheses. These are block-group estimates from the American Community Survey spread over cells by residential floor area. Each carries a margin of error that is large for a small block group, so read the shares as approximate. They are never shown for a single cell, and the model does not use them.',
    source: 'U.S. Census Bureau, American Community Survey 5-year estimates, 2019\u20132023',
  },
  bufferFloorArea: { text: 'New floor area the plan places inside creek and lake setbacks.' },
  viewConflicts: { text: 'Hectares where new building rises into a protected view corridor. Today\u2019s buildings are not counted.' },
  quasiNewHomes: { text: 'New homes within the Step 2 buffers of hospitals, fire stations and police stations, weighted by how much of each cell is inside. Housing next to them is discouraged, not barred.' },
  schoolHomes: { text: 'Homes within {len:800} of school grounds, measured from the cell centers.', source: 'OpenStreetMap' },
  hilltopHomes: { text: 'Homes on prominences above the Step 2 threshold.' },
} satisfies Record<string, Help>;

/** One plain-language entry per profile: what it does, the goal it aims at, and what it costs. */
export const PROFILE_HELP: Record<string, Help> = {
  optimistic_courtyard_city: {
    text: 'A middle path: moderate heights, a regional core, a few town centers and many neighborhood centers. Aims for a balance rather than one goal, so nothing is pushed hard and nothing is given up.',
  },
  transit_corridor_city: {
    text: 'Aims to raise the share of residents near frequent transit. Packs growth into two regional cores and up to seven stories along bus corridors, with a bit less green space to pay for it.',
  },
  bike_supergrid_city: {
    text: 'Aims to raise the share of residents within a 5-minute walk of a center. Spreads many small centers over a reconnected street grid instead of building a big core.',
  },
  green_weave_first: {
    text: 'Aims to raise green space per resident. Gives more land to parks, keeps wide creek setbacks, adds view parks and moves some homes out of the floodway, at the cost of lower intensity and less transit.',
  },
  park_city: {
    text: 'Aims to raise green acreage, green space per resident and the share of residents near a park. Builds taller and tighter (up to seven stories) to free land, then keeps twice the usual green share and 20 view parks. The cost is bigger buildings in the centers.',
  },
  safe_ground: {
    text: 'Aims to lower the number of residents in the floodplain, on wildfire-exposed land and near nuisances. Bars building on those lands (with a {len:100} margin around the floodplain) and moves residents out of harm\u2019s way: all of the floodway, three quarters of the fire zone and half of the nuisance zones. The cost is less room to build, so growth goes up in height or out to other land.',
  },
  transit_first: {
    text: 'Aims to raise the share of residents near a bus stop and the number of centers big enough to support frequent service. Builds up to eight stories around two regional cores and six town centers, and funds a larger bus network, designed with the four-step method. The cost is taller buildings and less green space.',
  },
  fifteen_minute_city: {
    text: 'Aims to raise the share of residents within a 5-minute walk of a center. Sites 16 neighborhood centers and six town centers, with no regional core, and cuts new streets more readily to link them. The cost is more small centers, each with fewer jobs and shops.',
  },
  missing_middle: {
    text: 'Aims to raise homes per acre and the number of homes while keeping to four stories: duplexes, courtyard apartments and small mid-rise buildings. Spreads them over 14 neighborhood centers, with no regional core. The cost is more land used than a taller plan would need.',
  },
  compact_low_carbon: {
    text: 'Aims to lower developed land and paved-over cover per resident. Builds up to ten stories at high intensity around two regional cores and frequent transit, so the same people need less land. The cost is tall buildings and less room for yards.',
  },
};

export type HelpKey = keyof typeof HELP;

/** The growth target's explanation, which depends on the plan. */
export function targetHelp(plan: PlanMode, today: number): Help {
  const t = fmt.int(today);
  const range = 'The range runs from 20% to 200% of today\u2019s residents; \u201cNone\u201d keeps today\u2019s population. Below None (at the Intermediate and Advanced levels) the slider runs the other way, as a provocation, not a recommendation: a shrinking city, down to 25% fewer residents than today. Sprawl repair removes them from the most exposed and least central land first, a cell at a time, so vacated buildings show as removed and their lots become open space.';
  return {
    text: plan === 'clean'
      ? `A clean slate houses today\u2019s ${t} residents and makes room for today\u2019s jobs, plus this many new residents. ${range}`
      : plan === 'growth'
        ? `The city grows until it houses today\u2019s ${t} residents and today\u2019s jobs, plus this many new residents. ${range}`
        : `The model places this many new residents on the most suitable land first; past what the limits allow, it reports a shortfall. ${range}`,
  };
}

/** Legend explainers: transect zones, sectors and repair domains, by their palette code. */
export const ZONE_HELP: Record<number, string> = {
  1: 'Natural: floodways, steep slopes, prominences and preserves. No new growth.',
  2: 'Reserved: hazard land or setbacks held open. Little or no new growth.',
  3: 'Sub-urban: houses and small apartment buildings, up to 3 stories.',
  4: 'General urban: townhouses, small apartment buildings and corner shops, up to 4 stories.',
  5: 'Urban center: main-street mixed use, shops below homes and offices, up to 6 stories.',
  6: 'Urban core: the region\u2019s densest center, up to 10 stories.',
};

export const SECTOR_HELP: Record<number, string> = {
  1: 'Preserved open: land protected now, such as preserves, floodways and view parks.',
  2: 'Reserved open: hazard land that should become open space, such as retreat areas and unbuilt setbacks.',
  3: 'Restricted growth: built land with no new floor area in this plan.',
  4: 'Controlled growth: land zoned for more, nearly all of it not built on in this plan.',
  5: 'Intended growth: new urban-center intensity away from the core and town centers.',
  6: 'Infill growth at the centers: new floor area near the core and town centers.',
  7: 'Sprawl repair: new floor area on strip malls, parking and cul-de-sac subdivisions.',
  8: 'Special district: nuisance buffers that keep their jobs but take no new homes.',
  9: 'Civic and institutional: schools, universities, hospitals and civic buildings (city hall, courthouse, library, fire and police stations, post office). They stay as they are in every plan: no new floor area, and no buildings, residents or jobs removed. A cell is civic when at least half of it is.',
};

/** What two sectors mean in a clean slate or a grown city, where all that is built is new. */
const NEW_CITY_SECTOR_HELP: Record<number, string> = {
  2: 'Reserved open: the greenbelt and other land the plan leaves unbuilt.',
  4: 'Controlled growth: the new city\u2019s suburban and general-urban neighborhoods, up to 4 stories, away from the core and town centers.',
};
export const sectorHelp = (newCity: boolean): Record<number, string> => (newCity ? { ...SECTOR_HELP, ...NEW_CITY_SECTOR_HELP } : SECTOR_HELP);

export const DOMAIN_HELP: Record<number, string> = {
  1: 'Parks, preserves, water and other open land.',
  2: 'Neighborhoods on a connected, walkable street grid.',
  3: 'Cul-de-sac subdivisions with few through streets: the main target of sprawl repair.',
  4: 'Strip malls, big boxes and parking lots: the easiest land to repair.',
  5: 'Campuses, hospitals, schools and other civic and institutional land (kept as it is: sector CI).',
  6: 'Industrial land.',
  7: 'Vacant or agricultural land.',
};

/** Legend explainers for the Hazards & nuisances map. */
export const HAZARD_HELP: Record<string, string> = {
  floodway: 'The regulatory floodway: the channel and the land that must stay clear to carry the 100-year flood.',
  flood100: 'The 100-year floodplain: land with a 1% chance of flooding in any year.',
  floodEst: 'An estimate, not a FEMA zone. Where FEMA has not mapped (Zone D, or no coverage), low ground near a mapped river or stream is flagged from the elevation model: within {depth:2.5} of the stream\u2019s bed and within {len:300} of it. It counts as 100-year land in the model. Check it against the local floodplain map before relying on it.',
  flood500: 'The 500-year floodplain: land with a 0.2% chance of flooding in any year.',
  mitigated: 'Land that Step 6 flood mitigation took out of the mapped 100- and 500-year floodplains. It is not safe: channels can be overtopped and levees can fail, so it stays a residual risk. It does not count as floodplain in the metrics, which list it on its own row.',
  displaced: 'Land that Step 6 fill pushed into the 100-year floodplain: raised ground displaces flood storage, so a share of the nearest 500-year land joins the 100-year extent. Residents here are newly exposed; the metrics count them beside the residents the fill protects.',
  buffer: 'Land within the Step 6 buffer of industry, an airport, a port, a landfill, a wastewater plant or a power plant.',
  noise: 'Land at or above the aviation noise level set in Step 6. The stripes keep it distinct from buffers without relying on color.',
  solid: 'Retreat covers this land. Residents move to the centers, or the land takes no new homes. The hue tells which hazard caused it.',
  faint: 'Exposed land that no retreat covers: retreat is off for that hazard, or too little of the cell is exposed.',
};
