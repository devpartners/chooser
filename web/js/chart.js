import { num, Race } from './race.js';
import { count, h, HUES } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs, ...children) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
};
// Same hues as the panes, in the steps that hold up as thin lines on the dark stage.
const LINE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
const DASH = ['', '9 5', '2 5', '14 4 2 4', '5 3', '1 4', '18 5'];
const FEATURED = 4;

/** How far behind the leader each name was after every pick. The leader is always the top edge. */
export function raceChart({ picks, choices: names, target, facts }) {
  const race = new Race(names.length, target);
  // Scores after every pick, or evenly spaced through a long battle.
  const every = Math.max(1, Math.ceil(picks.length / 2000));
  const history = [{ n: 0, scores: [...race.scores], best: 0 }];
  picks.forEach((pick, i) => {
    race.apply(pick);
    if ((i + 1) % every === 0 || i === picks.length - 1) history.push({ n: i + 1, scores: [...race.scores], best: race.best });
  });
  const last = history.length - 1;
  const thin = Math.max(1, Math.ceil(last / 360));
  const samples = history.filter((_, k) => k % thin === 0 || k === last);

  const featured = facts.order.slice(0, FEATURED);
  const others = facts.order.slice(FEATURED);
  const color = (i) => LINE[i % HUES];
  const dash = (i) => DASH[Math.floor(i / HUES) % DASH.length];
  // Let the featured lines use the height; a no-hoper can run off the bottom.
  const worst = Math.max(...samples.map((p) => Math.max(...featured.map((i) => p.best - p.scores[i]))), 4);
  const tick = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((t) => worst / t <= 5) ?? 2000;
  const floor = Math.ceil((worst + tick * 0.2) / tick) * tick;

  const plot = h('div', {});
  const readout = h('p', { class: 'readout' });
  const slider = h('input', { type: 'range', id: 'chart-pick', min: 0, max: last, value: last });
  let cross; let place;

  const show = () => {
    const { n, scores } = history[Number(slider.value)];
    const top = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a]).slice(0, 5);
    const text = n === 0 ? 'Nobody has been picked yet.' : `After ${count(n, 'pick')}: ${top.map((i) => `${names[i]} ${num(scores[i])}`).join(', ')}${names.length > 5 ? ', and the rest behind' : ''}.`;
    readout.textContent = text;
    slider.setAttribute('aria-valuetext', text);
    if (cross) { const x = place(n); cross.setAttribute('x1', x); cross.setAttribute('x2', x); }
  };

  function draw() {
    const width = Math.max(280, plot.clientWidth);
    const labelled = width > 620;
    const height = Math.round(Math.min(420, Math.max(240, width * 0.45)));
    const box = { left: 44, right: width - (labelled ? 130 : 10), top: 12, bottom: height - 34 };
    place = (n) => box.left + (n / picks.length) * (box.right - box.left);
    const y = (behind) => box.top + (behind / floor) * (box.bottom - box.top);
    const path = (i) => samples.map((p, k) => `${k ? 'L' : 'M'}${place(p.n).toFixed(1)} ${y(p.best - p.scores[i]).toFixed(1)}`).join('');

    const svg = s('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `Line chart of how many picks each name was behind the leader. ${names[facts.winner]} finished in front, ${facts.margin} ahead of ${names[facts.order[1]]}.` });
    svg.append(s('clipPath', { id: 'plot-clip' }, s('rect', { x: box.left - 2, y: box.top - 4, width: box.right - box.left + 8, height: box.bottom - box.top + 4 })));
    for (let v = 0; v <= floor; v += tick) {
      svg.append(s('line', { x1: box.left, x2: box.right, y1: y(v), y2: y(v), stroke: '#38424c' }),
        s('text', { x: box.left - 8, y: y(v) + 5, 'text-anchor': 'end' }, v ? `−${num(v)}` : '0'));
    }
    svg.append(s('text', { x: box.left, y: height - 8 }, 'First pick'),
      s('text', { x: box.right, y: height - 8, 'text-anchor': 'end' }, `Pick ${num(picks.length)}`));
    const lines = s('g', { 'clip-path': 'url(#plot-clip)', fill: 'none', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    for (const i of others) lines.append(s('path', { d: path(i), stroke: '#56616c', 'stroke-width': 1 }));
    for (const i of featured.toReversed()) lines.append(s('path', { d: path(i), stroke: color(i), 'stroke-width': 2.5, 'stroke-dasharray': dash(i) }));
    svg.append(lines);

    if (labelled) {
      // Name the lines at their ends, nudged apart, with a thin leader where nudged.
      let previous = -Infinity;
      for (const i of featured) {
        const end = y(facts.scores[facts.winner] - facts.scores[i]);
        const at = Math.max(end, previous + 19);
        previous = at;
        const label = [...names[i]].length > 12 ? `${[...names[i]].slice(0, 11).join('')}…` : names[i];
        svg.append(s('line', { x1: box.right + 4, y1: end, x2: box.right + 16, y2: at, stroke: '#8794a0' }),
          s('circle', { cx: box.right, cy: end, r: 4.5, fill: color(i), stroke: '#101418', 'stroke-width': 2 }),
          s('text', { x: box.right + 20, y: at + 5, class: 'who' }, label));
      }
    }
    cross = s('line', { y1: box.top, y2: box.bottom, stroke: '#ffffff', 'stroke-width': 1 });
    svg.append(cross);
    const follow = (e) => {
      const r = svg.getBoundingClientRect();
      const n = (((e.clientX - r.left) / r.width) * width - box.left) / (box.right - box.left);
      slider.value = Math.round(Math.min(1, Math.max(0, n)) * last);
      show();
    };
    svg.addEventListener('pointermove', follow);
    svg.addEventListener('pointerdown', follow);
    plot.replaceChildren(svg);
    show();
  }

  slider.addEventListener('input', show);
  let drawnAt = 0;
  new ResizeObserver(() => requestAnimationFrame(() => {
    if (plot.clientWidth && plot.clientWidth !== drawnAt) { drawnAt = plot.clientWidth; draw(); }
  })).observe(plot);

  const key = (stroke, width, pattern, text) => h('li', {}, (() => {
    const svg = s('svg', { viewBox: '0 0 28 6', 'aria-hidden': 'true' });
    svg.append(s('line', { x1: 0, x2: 28, y1: 3, y2: 3, stroke, 'stroke-width': width, 'stroke-dasharray': pattern }));
    return svg;
  })(), text);

  const tenths = Array.from({ length: 11 }, (_, k) => history[Math.round((k / 10) * last)]).slice(1);
  return h('div', {},
    h('div', { class: 'chart dark' },
      h('p', {}, h('strong', {}, 'Picks behind the leader.'), ' A line touching the top is in the lead.'),
      h('ul', { class: 'legend', role: 'list' }, featured.map((i) => key(color(i), 3, dash(i), names[i])), others.length ? key('#8794a0', 1.5, '', `${count(others.length, 'other')}`) : null),
      plot,
      h('div', { class: 'chart-tools' }, h('label', { for: 'chart-pick' }, 'Look back at any pick'), slider, readout)),
    h('details', {}, h('summary', {}, 'Show the race as a table'),
      h('div', { class: 'scroll', tabIndex: 0, role: 'region', 'aria-label': 'Scores through the battle' },
        h('table', {}, h('caption', {}, 'Each name’s score at ten points through the battle'),
          h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Name'), tenths.map((p) => h('th', { scope: 'col', class: 'num' }, `Pick ${num(p.n)}`)))),
          h('tbody', {}, facts.order.map((i) => h('tr', {}, h('th', { scope: 'row' }, names[i]), tenths.map((p) => h('td', { class: 'num' }, num(p.scores[i]))))))))));
}
