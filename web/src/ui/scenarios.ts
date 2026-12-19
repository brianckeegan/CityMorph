/** The three scenario cards a Beginner picks from (issue #78): distinct, easy to explain, each a repair profile. */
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

export const BEGINNER_SCENARIOS: ScenarioCard[] = [
  {
    id: 'optimistic_courtyard_city',
    text: 'A bit of everything: more homes around neighborhood centers, with courtyards and green space.',
    // Perimeter blocks around green courtyards.
    art: `<svg ${FRAME}>${GROUND}` +
      [8, 52].flatMap((x) => [6, 31].map((y) =>
        `<rect x="${x}" y="${y}" width="36" height="19" rx="2" fill="#c0392f"/><rect x="${x + 7}" y="${y + 5}" width="22" height="9" rx="1.5" fill="#7bb26a"/>`)).join('') +
      '</svg>',
  },
  {
    id: 'transit_corridor_city',
    text: 'Homes and shops line frequent bus routes, so more people can get around without a car.',
    // A bus line with stops and taller buildings beside it.
    art: `<svg ${FRAME}>${GROUND}<path d="M4 30 H92" stroke="#2a6f97" stroke-width="3" stroke-linecap="round"/>` +
      [14, 38, 62, 84].map((x) => `<circle cx="${x}" cy="30" r="3.5" fill="#fff" stroke="#2a6f97" stroke-width="2"/>`).join('') +
      [[10, 14, 8], [22, 10, 12], [34, 16, 9], [48, 8, 14], [58, 18, 9], [72, 12, 11], [82, 15, 8]].map(([x, h, w]) =>
        `<rect x="${x}" y="${30 - 7 - h}" width="${w}" height="${h}" fill="#de7d36"/><rect x="${x + 1}" y="${37}" width="${w}" height="${Math.max(6, h - 4)}" fill="#c0392f"/>`).join('') +
      '</svg>',
  },
  {
    id: 'safe_ground',
    text: 'Moves homes out of floods and fire, and keeps creeks and open land green.',
    // A creek with a green setback on both sides and homes kept to higher ground.
    art: `<svg ${FRAME}>${GROUND}<path d="M0 36 C20 20 36 46 54 30 S86 18 96 24 V36 C86 30 70 44 54 40 S18 34 0 46 Z" fill="#9ec9e2"/>` +
      '<path d="M0 30 C20 14 36 40 54 24 S86 12 96 18 V24 C86 18 70 30 54 30 S18 20 0 36 Z" fill="#7bb26a" opacity="0.8"/>' +
      '<path d="M0 50 C18 36 34 54 54 44 S86 34 96 40 V56 H0 Z" fill="#7bb26a" opacity="0.8"/>' +
      [[8, 4], [24, 2], [44, 3], [64, 2], [82, 4]].map(([x, y]) => `<rect x="${x}" y="${y}" width="9" height="7" rx="1" fill="#c0392f"/>`).join('') +
      '</svg>',
  },
];
