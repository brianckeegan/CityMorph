/** Scenario cards: a picture and one plain-language line for each of the ten repair profiles.
 *  Beginner picks among three (issue #78); Intermediate among all ten (issue #111). */
export interface ScenarioCard {
  /** A key of PROFILES. */
  id: string;
  /** One plain-language line. */
  text: string;
  /** A small picture of the outcome, as inline SVG (decorative). */
  art: string;
}

const FRAME = 'viewBox="0 0 96 56" width="96" height="56" role="presentation"';
const GROUND = '<rect width="96" height="56" rx="6" fill="#efeadf"/>';
const box = (x: number, y: number, w: number, h: number, fill: string, rx = 1) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`;
const dot = (x: number, y: number, r: number, fill: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;

/** Every profile's card, in the order the cards are listed within a group. */
export const PROFILE_CARDS: Record<string, ScenarioCard> = {
  optimistic_courtyard_city: {
    id: 'optimistic_courtyard_city',
    text: 'A bit of everything: more homes around neighborhood centers, with courtyards and green space.',
    // Perimeter blocks around green courtyards.
    art: `<svg ${FRAME}>${GROUND}` +
      [8, 52].flatMap((x) => [6, 31].map((y) =>
        `<rect x="${x}" y="${y}" width="36" height="19" rx="2" fill="#2a9670"/><rect x="${x + 7}" y="${y + 5}" width="22" height="9" rx="1.5" fill="#7bb26a"/>`)).join('') +
      '</svg>',
  },
  transit_corridor_city: {
    id: 'transit_corridor_city',
    text: 'Homes and shops line frequent bus routes, so more people can get around without a car.',
    // A bus line with stops and taller buildings beside it.
    art: `<svg ${FRAME}>${GROUND}<path d="M4 30 H92" stroke="#2a6f97" stroke-width="3" stroke-linecap="round"/>` +
      [14, 38, 62, 84].map((x) => `<circle cx="${x}" cy="30" r="3.5" fill="#fff" stroke="#2a6f97" stroke-width="2"/>`).join('') +
      [[10, 14, 8], [22, 10, 12], [34, 16, 9], [48, 8, 14], [58, 18, 9], [72, 12, 11], [82, 15, 8]].map(([x, h, w]) =>
        `<rect x="${x}" y="${30 - 7 - h}" width="${w}" height="${h}" fill="#8fd0a6"/><rect x="${x + 1}" y="${37}" width="${w}" height="${Math.max(6, h - 4)}" fill="#2a9670"/>`).join('') +
      '</svg>',
  },
  safe_ground: {
    id: 'safe_ground',
    text: 'Moves homes out of floods and fire, and keeps creeks and open land green.',
    // A creek with a green setback on both sides, new homes on higher ground, and red ghosts where homes leave the floodplain.
    art: `<svg ${FRAME}>${GROUND}<path d="M0 36 C20 20 36 46 54 30 S86 18 96 24 V36 C86 30 70 44 54 40 S18 34 0 46 Z" fill="#9ec9e2"/>` +
      '<path d="M0 30 C20 14 36 40 54 24 S86 12 96 18 V24 C86 18 70 30 54 30 S18 20 0 36 Z" fill="#7bb26a" opacity="0.8"/>' +
      '<path d="M0 50 C18 36 34 54 54 44 S86 34 96 40 V56 H0 Z" fill="#7bb26a" opacity="0.8"/>' +
      [[8, 4], [24, 2], [44, 3], [64, 2], [82, 4]].map(([x, y]) => `<rect x="${x}" y="${y}" width="9" height="7" rx="1" fill="#2a9670"/>`).join('') +
      // Homes leaving the creek's floodplain: red dashed ghosts (red means removal).
      [[20, 30], [40, 26], [62, 31]].map(([x, y]) => `<rect x="${x}" y="${y}" width="8" height="6" rx="1" fill="none" stroke="#d24626" stroke-width="1.4" stroke-dasharray="2 1.4"/>`).join('') +
      '</svg>',
  },
  bike_supergrid_city: {
    id: 'bike_supergrid_city',
    text: 'Many small neighborhood centers on a reconnected street grid, with protected bike lanes between them.',
    // A grid of streets with a teal protected lane down each, and calm blocks between.
    art: `<svg ${FRAME}>${GROUND}` +
      [20, 44, 68].map((x) => `<path d="M${x} 0 V56" stroke="#d9d2c0" stroke-width="6"/>`).join('') +
      [19, 38].map((y) => `<path d="M0 ${y} H96" stroke="#d9d2c0" stroke-width="6"/>`).join('') +
      [[4, 4], [26, 4], [50, 4], [74, 4], [4, 25], [26, 25], [50, 25], [74, 25], [4, 44], [26, 44], [50, 44], [74, 44]].map(([x, y]) =>
        box(x + 1, y, 10, y === 25 ? 9 : 8, (x + y) % 2 ? '#8fd0a6' : '#2a9670')).join('') +
      [20, 44, 68].map((x) => `<path d="M${x} 0 V56" stroke="#2fa08a" stroke-width="2"/>`).join('') +
      [19, 38].map((y) => `<path d="M0 ${y} H96" stroke="#2fa08a" stroke-width="2"/>`).join('') +
      '</svg>',
  },
  transit_first: {
    id: 'transit_first',
    text: 'A bigger bus network with dense centers at its hubs, so most people live near a stop.',
    // A branching network of lines with hubs at the junctions and buildings around them.
    art: `<svg ${FRAME}>${GROUND}` +
      [[16, 8, 6], [24, 46, 8], [58, 6, 8], [74, 46, 10], [84, 14, 6], [44, 12, 7]].map(([x, y, w]) => box(x, y, w + 4, w, '#8fd0a6')).join('') +
      '<path d="M4 28 H92 M26 28 L40 8 M40 28 L56 50 M64 28 L84 8" stroke="#2a6f97" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
      [[40, 28], [64, 28]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5.5" fill="#fff" stroke="#2a6f97" stroke-width="2.5"/>`).join('') +
      [[10, 28], [26, 28], [84, 8], [56, 50], [86, 28], [40, 8]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.8" fill="#fff" stroke="#2a6f97" stroke-width="1.8"/>`).join('') +
      '</svg>',
  },
  fifteen_minute_city: {
    id: 'fifteen_minute_city',
    text: 'Shops, a school and a park within a short walk of home, with streets reconnected to reach them.',
    // A center with a dashed walking ring and a shop, a school and a park on it, homes between.
    art: `<svg ${FRAME}>${GROUND}` +
      '<circle cx="48" cy="28" r="23" fill="#fff" fill-opacity="0.55" stroke="#2a6f97" stroke-width="1.8" stroke-dasharray="4 3"/>' +
      '<path d="M48 28 L48 5 M48 28 L68 40 M48 28 L28 40" stroke="#d9d2c0" stroke-width="3"/>' +
      box(41, 21, 14, 14, '#0a5c47', 2) +
      box(43, 2, 10, 7, '#e3c04a') + box(63, 36, 10, 9, '#2a9670') + dot(26, 42, 6, '#7bb26a') +
      [[18, 16], [72, 14], [76, 28], [14, 28], [56, 44], [36, 8]].map(([x, y]) => box(x, y, 7, 6, '#8fd0a6')).join('') +
      '</svg>',
  },
  green_weave_first: {
    id: 'green_weave_first',
    text: 'Wide green corridors along creeks and between neighborhoods, with parks that open up views.',
    // Green corridors threading between blocks of homes.
    art: `<svg ${FRAME}>${GROUND}` +
      [[4, 4], [38, 4], [70, 4], [4, 40], [38, 40], [70, 40]].map(([x, y]) => box(x, y, 22, 12, y === 4 ? '#8fd0a6' : '#2a9670', 2)).join('') +
      '<path d="M-2 22 C24 14 30 34 52 28 S80 20 98 30" stroke="#7bb26a" stroke-width="9" stroke-linecap="round" fill="none"/>' +
      '<path d="M30 -2 C34 14 24 30 32 58" stroke="#7bb26a" stroke-width="7" stroke-linecap="round" fill="none"/>' +
      '<path d="M62 -2 C58 12 70 26 62 58" stroke="#7bb26a" stroke-width="7" stroke-linecap="round" fill="none"/>' +
      [[14, 24], [48, 28], [84, 25], [31, 8], [62, 50], [26, 46]].map(([x, y]) => dot(x, y, 2.6, '#3f6e35')).join('') +
      '</svg>',
  },
  park_city: {
    id: 'park_city',
    text: 'Taller, tighter buildings free up land for one big park, and homes ring it.',
    // A large park with trees and a pond, ringed by homes.
    art: `<svg ${FRAME}>${GROUND}` +
      box(22, 8, 52, 40, '#7bb26a', 6) +
      '<ellipse cx="54" cy="30" rx="11" ry="7" fill="#9ec9e2"/>' +
      [[32, 18], [42, 14], [34, 34], [44, 40], [64, 16]].map(([x, y]) => dot(x, y, 3.4, '#3f6e35')).join('') +
      [4, 15, 26, 37].map((y) => box(5, y + 3, 11, 8, '#2a9670')).join('') +
      [4, 15, 26, 37].map((y) => box(80, y + 3, 11, 8, '#2a9670')).join('') +
      [24, 38, 52].map((x) => box(x, 1, 11, 5, '#8fd0a6')).join('') +
      [24, 38, 52].map((x) => box(x, 50, 11, 5, '#8fd0a6')).join('') +
      '</svg>',
  },
  missing_middle: {
    id: 'missing_middle',
    text: 'Duplexes, courtyard apartments and small mid-rise buildings in many centers, with no towers.',
    // Detached homes, then small multi-unit houses, then a taller block, along one street.
    art: `<svg ${FRAME}>${GROUND}` +
      box(0, 40, 96, 5, '#d9d2c0', 0) +
      [[4, 8], [14, 8]].map(([x, w]) => box(x, 28, w, 12, '#8fd0a6') + `<path d="M${x - 1} 28 L${x + w / 2} 21 L${x + w + 1} 28 Z" fill="#2a9670"/>`).join('') +
      [24, 39, 54].map((x) => box(x, 22, 13, 18, '#2a9670') + `<path d="M${x + 6.5} 22 V40" stroke="#efeadf" stroke-width="1.4"/>` + box(x + 2, 26, 3, 3, '#efeadf', 0.5) + box(x + 8, 26, 3, 3, '#efeadf', 0.5) + box(x + 2, 32, 3, 3, '#efeadf', 0.5) + box(x + 8, 32, 3, 3, '#efeadf', 0.5)).join('') +
      box(72, 10, 20, 30, '#0a5c47') +
      [[75, 14], [83, 14], [75, 22], [83, 22], [75, 30], [83, 30]].map(([x, y]) => box(x, y, 5, 4, '#efeadf', 0.5)).join('') +
      dot(10, 50, 2.4, '#7bb26a') + dot(48, 50, 2.4, '#7bb26a') + dot(86, 50, 2.4, '#7bb26a') +
      '</svg>',
  },
  compact_low_carbon: {
    id: 'compact_low_carbon',
    text: 'Tall, tight centers on frequent transit, with solar roofs and trees, so people need less land and driving.',
    // A tight cluster of buildings with solar roofs, trees around it, and a sun.
    art: `<svg ${FRAME}>${GROUND}` +
      dot(84, 11, 5, '#e3c04a') +
      [[8, 40], [14, 46], [76, 38], [82, 46], [10, 6]].map(([x, y]) => dot(x, y, 4, '#3f6e35')).join('') +
      box(24, 22, 14, 28, '#2a9670') + box(40, 12, 14, 38, '#0a5c47') + box(56, 26, 14, 24, '#2a9670') + box(70, 34, 10, 16, '#8fd0a6') +
      [[24, 22, 14], [40, 12, 14], [56, 26, 14], [70, 34, 10]].map(([x, y, w]) => box(x + 1, y - 3, w - 2, 3.5, '#2a6f97', 0.5)).join('') +
      [[27, 30], [27, 38], [43, 20], [43, 28], [43, 36], [59, 34], [59, 42]].map(([x, y]) => box(x, y, 5, 4, '#efeadf', 0.5)).join('') +
      '<path d="M0 50 H96" stroke="#2a6f97" stroke-width="2"/>' +
      '</svg>',
  },
};

/** The three cards a Beginner picks from: distinct and easy to explain. */
export const BEGINNER_IDS = ['optimistic_courtyard_city', 'transit_corridor_city', 'safe_ground'];
export const BEGINNER_SCENARIOS: ScenarioCard[] = BEGINNER_IDS.map((id) => PROFILE_CARDS[id]);
