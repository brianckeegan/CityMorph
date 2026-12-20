// Standalone page: renders out/data/<city>-<generator>.json with transitive.js.
//   index.html?city=boulder&gen=ot&style=custom|default
import Transitive from 'transitive-js';
import { customStyles } from './styles.js';

const q = new URLSearchParams(location.search);
const city = q.get('city') ?? 'boulder';
const gen = q.get('gen') ?? 'ot';
const style = q.get('style') ?? 'custom';
const GEN_NAME = { fourstep: 'Four-step model', slime: 'Slime mold', ot: 'Optimal transport' };

async function main() {
  const data = await (await fetch(`out/data/${city}-${gen}.json`)).json();
  document.getElementById('title').textContent = `${city[0].toUpperCase()}${city.slice(1)}: ${GEN_NAME[gen]} (${data.meta.routes} routes, ${data.meta.stops} stops, ${data.meta.km} km)`;
  const el = document.getElementById('map');
  const t0 = performance.now();
  const transitive = new Transitive({
    data: { routes: data.routes, patterns: data.patterns, stops: data.stops, places: data.places },
    styles: style === 'custom' ? customStyles(data) : undefined,
    el,
    zoomEnabled: true,
    autoResize: false,
    gridCellSize: 300,
    drawGrid: q.get('grid') === '1',
    displayMargins: { top: 40, bottom: 40, left: 40, right: 40 },
  });
  transitive.render();
  window.__renderMs = performance.now() - t0;
  window.__transitive = transitive;
  document.body.classList.add('ready');
}
main().catch((e) => { document.getElementById('title').textContent = `ERROR ${e}`; console.error(e); window.__error = String(e); document.body.classList.add('ready'); });
