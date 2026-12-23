/* The lookup on docs/reference/model/index.md: pick an item, see what it depends on and what depends on it. Reads graph.json (spec/). */
(async () => {
  const box = document.getElementById('model-lookup');
  if (!box) return;
  const here = document.currentScript ? document.currentScript.src : [...document.scripts].map((s) => s.src).find((s) => s.includes('model-lookup.js'));
  let graph;
  try { graph = await (await fetch(new URL('graph.json', here))).json(); } catch { box.textContent = 'The lookup could not load. The pages above hold the same links.'; return; }
  const KINDS = { setting: 'Settings', metric: 'Figures', transit: 'Transit line figures', result: 'Maps and other results', rule: 'Rules', quantity: 'Working quantities', constant: 'Fixed values', field: 'Data fields' };
  const ONE = { setting: 'Setting', metric: 'Figure', transit: 'Transit line figure', result: 'Result', rule: 'Rule', quantity: 'Working quantity', constant: 'Fixed value', field: 'Data field' };
  const kind = (id) => id.slice(0, id.indexOf(':'));
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
  const plans = (t) => { const m = /\((.*)\)/.exec(t); return m && m[1].split(', ').length < 3 ? m[1].replace('repair', 'sprawl repair').replace('clean', 'clean slate') : ''; };

  const label = el('label', 'Look up');
  const input = el('input');
  input.type = 'search'; input.id = 'model-lookup-input'; input.placeholder = 'Type a name, such as height limit, homes or flood';
  input.setAttribute('autocomplete', 'off');
  label.htmlFor = input.id;
  const hits = el('ul', '', 'hits'), detail = el('div', '', 'detail');
  detail.setAttribute('aria-live', 'polite');
  box.replaceChildren(label, input, hits, detail);

  const button = (id, note) => {
    const li = el('li'), b = el('button', byId.get(id).title);
    b.type = 'button'; b.title = byId.get(id).means;
    b.addEventListener('click', () => show(id));
    li.append(b);
    if (note) li.append(el('span', ` ${note}`, 'note'));
    return li;
  };
  const group = (title, intro, items) => {
    if (!items.length) return [];
    const parts = [el('h4', title)];
    if (intro) parts.push(el('p', intro));
    for (const k of Object.keys(KINDS)) {
      const of = items.filter((i) => kind(i.id) === k);
      if (!of.length) continue;
      const d = el('details');
      d.open = of.length <= 12;
      d.append(el('summary', `${KINDS[k]} (${of.length})`));
      const ul = el('ul');
      for (const i of of) ul.append(button(i.id, i.note));
      d.append(ul);
      parts.push(d);
    }
    return parts;
  };
  const show = (id) => {
    const n = byId.get(id);
    hits.replaceChildren();
    input.value = n.title;
    const measured = (e) => e.type.startsWith('changes'), VERB = { caps: 'caps it', excludes: 'keeps out of it', overrides: 'overrides it', draws: 'drawing only' }, OUT = { caps: 'is capped', excludes: 'is kept out', overrides: 'is overridden', draws: 'drawing only' };
    const into = graph.edges.filter((e) => e.to === id), from = graph.edges.filter((e) => e.from === id);
    const uniq = (list) => { const m = new Map(); for (const i of list) m.set(i.id, { id: i.id, note: [m.get(i.id)?.note, i.note].filter(Boolean).join(', ') }); return [...m.values()]; };
    detail.replaceChildren(
      el('h3', n.title), el('p', `${ONE[kind(id)]}. ${n.means}${n.drawing ? ' Drawing only: no number reads it.' : ''}`),
      ...group('Depends on', '', uniq(into.filter((e) => !measured(e)).map((e) => ({ id: e.from, note: VERB[e.type] })))),
      ...group('Used by', '', uniq(from.filter((e) => !measured(e)).map((e) => ({ id: e.to, note: OUT[e.type] })))),
      ...group('Changes, when moved', 'Measured by running the model. The plan is named when it is not all three.', from.filter(measured).map((e) => ({ id: e.to, note: plans(e.type) }))),
      ...group('Moved by', 'Settings that changed it when the model was run.', into.filter(measured).map((e) => ({ id: e.from, note: plans(e.type) }))),
    );
    if (location.hash.slice(1) !== `item=${encodeURIComponent(id)}`) history.replaceState(null, '', `#item=${encodeURIComponent(id)}`);
  };
  input.addEventListener('input', () => {
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) { hits.replaceChildren(); return; }
    const order = Object.keys(KINDS);
    const found = graph.nodes.filter((n) => { const t = `${n.title} ${n.id} ${n.means}`.toLowerCase(); return words.every((w) => t.includes(w)); })
      .sort((a, b) => Number(words.every((w) => b.title.toLowerCase().includes(w))) - Number(words.every((w) => a.title.toLowerCase().includes(w))) || order.indexOf(kind(a.id)) - order.indexOf(kind(b.id)));
    hits.replaceChildren(...(found.length ? found.slice(0, 12).map((n) => button(n.id, ONE[kind(n.id)].toLowerCase())) : [el('li', 'Nothing matches.')]));
  });
  const start = /item=([^&]+)/.exec(location.hash);
  if (start && byId.has(decodeURIComponent(start[1]))) show(decodeURIComponent(start[1]));
})();
