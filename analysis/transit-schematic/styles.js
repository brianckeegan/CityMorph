// Style overrides for transitive.js: width by load class (five classes, as in the app), one color per route,
// small stops with larger terminals and transfers, labels only on stops that sit at a named center.
// transitive.js reads widths as strings such as "8px" and subtracts 2 from them, so the values here are +2.
export const WIDTHS = [4, 6, 8, 11, 14];

const routeOf = (segment) => segment.patterns && segment.patterns[0] && segment.patterns[0].route;
const widthPx = (segment) => {
  const r = routeOf(segment);
  return `${WIDTHS[r ? r.load_class : 0] + 2}px`;
};

export function customStyles() {
  return {
    segments: {
      envelope: [(display, segment) => widthPx(segment)],
      'stroke-width': [(display, segment) => widthPx(segment)],
      stroke: [(display, segment) => (routeOf(segment) ? routeOf(segment).getColor() : '#888')],
      'stroke-dasharray': [(display, segment) => (routeOf(segment) && routeOf(segment).crosstown ? '14, 5' : false)],
    },
    segments_halo: {
      'stroke-width': (display, segment) => segment.computeLineWidth(display) + 6,
    },
    stops_merged: {
      // transfers and terminals: white disc with a dark ring
      r: (display, point, index, utils) => utils.pixels(display.scale, 6, 8, 10),
      stroke: '#222',
      'stroke-width': 2.5,
      fill: '#fff',
    },
    stops_pattern: {
      r: (display, point, index, utils) => utils.pixels(display.scale, 2, 3, 4),
      fill: '#fff',
      stroke: '#222',
      'stroke-width': 1.5,
    },
    multipoints_merged: { r: (display, point, index, utils) => utils.pixels(display.scale, 6, 8, 10), stroke: '#222', 'stroke-width': 2.5, fill: '#fff' },
    labels: { 'font-size': 12 },
    segment_labels: { 'font-size': 11 },
  };
}
