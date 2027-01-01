import { h, vh, paint, calm, announce } from './ui.js';
import { Commentator, formatChance, num, ordinal, Race, RECENT, winChances } from './race.js';
import { sound } from './sound.js';

const MIN_PANE_HEIGHT = 48;
export const wide = matchMedia('(min-width: 60.01rem)');
/** Room for a name to grow into when it pops. */
const POP = 1.09;
const GAP = 4;

/** One pane per name. The pane is also that name's progress bar. */
export class Board {
  constructor(names, target, photos = {}) {
    this.names = names;
    this.target = target;
    this.ringed = -1;
    this.ringAt = -Infinity;
    this.panes = names.map((name, i) => {
      const pane = {
        fill: h('span', { class: 'pane-fill', 'aria-hidden': 'true' }),
        name: h('span', { class: 'pane-name' }, name, h('span', { class: 'bang', 'aria-hidden': 'true' }, '!')),
        score: h('span', { class: 'pane-score' }, '0'),
        rank: h('span', { class: 'pane-rank' }),
        poppedAt: -Infinity, shown: 0, stretch: 60,
      };
      // Inside the name, so they pop together. Out of flow, so every name keeps its size.
      if (Object.hasOwn(photos, name)) pane.name.append(h('img', { class: 'pane-photo', src: photos[name], alt: '' }));
      pane.box = h('span', { class: 'pane-namebox' }, pane.name);
      pane.el = paint(h('li', { class: 'pane' }, pane.fill,
        h('span', { class: 'pane-in' }, pane.box,
          h('span', { class: 'pane-meta' }, pane.score, vh(` of ${num(target)} picks`), pane.rank))), i);
      return pane;
    });
    this.list = h('ul', { class: 'panes', role: 'list', 'aria-label': 'Scores by name' }, this.panes.map((p) => p.el));
    this.el = h('div', { class: 'board' }, this.list);
    this.observer = new ResizeObserver(() => requestAnimationFrame(() => this.layout()));
    this.observer.observe(this.el);
    document.fonts.ready.then(() => this.layout());
  }

  destroy() { this.observer.disconnect(); this.el.remove(); }

  /** Width of some text, in ems, at a given stretch. */
  measure(text, stretch) {
    const key = `${stretch} ${text}`;
    if (this.widths.has(key)) return this.widths.get(key);
    this.ruler.style.fontStretch = `${stretch}%`;
    this.ruler.textContent = text;
    const width = this.ruler.offsetWidth / 100;
    this.widths.set(key, width);
    return width;
  }

  /** Lines a name takes up when wrapped at this size. Never splits a word. */
  lines(name, size, width) {
    let lines = 1; let used = 0;
    for (const word of `${name}!`.split(' ')) {
      const w = this.measure(word, 60) * size * 1.02;
      if (w > width) return Infinity;
      const space = used ? size * 0.25 : 0;
      if (used + space + w <= width) { used += space + w; continue; }
      if (used) lines++;
      used = w;
    }
    return lines;
  }

  /**
   * One size and one stretch for the whole board, set by the name that needs
   * the most room. Nobody looks bigger because their name is shorter: only a
   * better score makes a name louder.
   */
  fit(boxWidth, height) {
    const width = boxWidth / POP;
    const sizeAt = (stretch) => Math.min(width / Math.max(...this.names.map((n) => this.measure(`${n}!`, stretch))), height * 0.86, 220);
    const biggest = sizeAt(60);
    // Take the widest lettering that doesn't cost too much height.
    const stretch = [150, 130, 115, 100, 85].find((s) => sizeAt(s) >= biggest * 0.62) ?? 60;
    const single = { size: sizeAt(stretch), stretch, wrap: false };
    // If one long name would shrink everybody, let long names run over several lines instead.
    let size = Math.min(height * 0.86, 60);
    while (size > 13 && this.names.some((n) => this.lines(n, size, width) * size * 1.05 > height)) size -= 1;
    return size > single.size * 1.3 || single.size < 13 ? { size: Math.max(13, size), stretch: 60, wrap: true } : single;
  }

  /** Equal panes for everyone, in whichever grid gives the names the biggest lettering. */
  layout() {
    this.el.style.minHeight = '';
    const width = this.el.clientWidth; const height = this.el.clientHeight;
    if (!width || !height) return;
    const n = this.names.length;
    this.ruler ??= h('span', { class: 'pane-name ruler', 'aria-hidden': 'true' });
    this.el.append(this.ruler);
    this.widths ??= new Map();
    const scoreWidth = 70 + 12 * num(this.target).length;

    let best = null;
    for (let cols = 1; cols <= Math.min(n, 8); cols++) {
      const rows = Math.ceil(n / cols);
      const w = (width - GAP * (cols - 1)) / cols;
      const ph = Math.max(MIN_PANE_HEIGHT, (height - GAP * (rows - 1)) / rows);
      if (cols > 1 && w < 116) break;
      const lane = w / ph > 2.6;
      const fit = lane ? this.fit(w - scoreWidth, ph) : this.fit(w - 32, Math.max(20, ph - 60));
      // Wide lettering on one line reads better than tall, squeezed lettering on several.
      let size = fit.size * Math.sqrt(fit.stretch / 100) * (fit.wrap ? 0.8 : 1);
      if (cols * rows > n) size *= 0.94; // leaves a hole
      const over = Math.max(0, Math.round(ph * rows + GAP * (rows - 1) - height));
      // Fitting on the screen comes first, then the size of the lettering.
      if (!best || over < best.over || (over === best.over && size > best.size)) best = { size, over, cols, rows };
    }
    if (best.over) this.el.style.minHeight = `${best.rows * (MIN_PANE_HEIGHT + GAP) - GAP}px`;
    const paneW = Math.floor((width - GAP * (best.cols - 1)) / best.cols);
    const paneH = Math.max(MIN_PANE_HEIGHT, Math.floor((height - GAP * (best.rows - 1)) / best.rows));
    this.list.style.setProperty('--pane-w', `${paneW}px`);
    this.list.style.setProperty('--pane-h', `${paneH}px`);
    this.list.dataset.shape = paneW / paneH > 2.6 ? 'lane' : 'tile';
    this.list.dataset.size = paneH < 84 || paneW < 150 ? 'small' : 'big';

    // Leave room for the longest score there can be, so nothing shifts as they climb.
    this.list.style.setProperty('--digits', num(this.target).length);
    const boxW = Math.min(...this.panes.map((p) => p.box.clientWidth));
    const boxH = Math.min(...this.panes.map((p) => p.box.clientHeight));
    const { size, stretch, wrap } = this.fit(boxW, boxH);
    this.panes.forEach((pane, i) => {
      pane.stretch = stretch;
      pane.name.classList.toggle('wrap', wrap && this.lines(this.names[i], size, boxW / POP) > 1);
      pane.name.style.setProperty('--lines', Math.max(1, Math.floor(boxH / (size * 1.05))));
      pane.name.style.fontSize = `${size}px`;
      this.stretch(pane);
    });
    this.ruler.remove();
  }

  /** Names start squeezed and get wider the closer they are to winning. */
  stretch(pane) {
    pane.name.style.fontStretch = `${Math.round(50 + (pane.stretch - 50) * (pane.shown / this.target))}%`;
  }

  update(race, fresh, { still = false } = {}) {
    const ranks = race.ranks();
    this.panes.forEach((pane, i) => {
      const score = race.scores[i];
      if (score !== pane.shown) {
        pane.shown = score;
        pane.score.textContent = num(score);
        pane.el.style.setProperty('--p', score / this.target);
        this.stretch(pane);
      }
      const rank = race.made ? ordinal(ranks[i]) : '';
      if (pane.rank.textContent !== rank) pane.rank.textContent = rank;
      pane.el.classList.toggle('leading', race.made > 0 && ranks[i] === 1);
    });
    if (!race.made) { this.ring(-1); return; }
    if (!fresh.length) return;
    const quiet = still || calm.on;
    if (!quiet) for (const i of new Set(fresh)) this.shout(i);
    // One white ring hops to whoever was picked last. In the fast stretch it
    // hops at most three times a second, so it can be followed.
    clearTimeout(this.ringTimer);
    const next = fresh.at(-1);
    const due = this.ringAt + 330 - performance.now();
    if (due <= 0 || race.finished) this.ring(next);
    else this.ringTimer = setTimeout(() => this.ring(next), due);
  }

  ring(index) {
    clearTimeout(this.ringTimer);
    this.ringAt = performance.now();
    if (index === this.ringed) return;
    this.panes[this.ringed]?.el.classList.remove('latest');
    this.panes[index]?.el.classList.add('latest');
    this.ringed = index;
  }

  /** "Wayne!" At most two pops a second per pane, and movement only: nothing here flashes. */
  shout(index) {
    const pane = this.panes[index];
    const now = performance.now();
    pane.el.classList.add('called');
    clearTimeout(pane.hush);
    pane.hush = setTimeout(() => pane.el.classList.remove('called'), 380);
    if (now - pane.poppedAt < 500) return;
    pane.poppedAt = now;
    pane.name.animate(
      [{ transform: 'none' }, { transform: `translateY(-4%) scale(${POP}) rotate(${index % 2 ? 1.5 : -1.5}deg)`, offset: 0.3 }, { transform: 'none' }],
      { duration: 420, easing: 'cubic-bezier(.2,1.4,.4,1)' },
    );
  }

  /** The winner's pane grows to fill the board. */
  finale(race, title) {
    this.clearFinale();
    const [winner, second] = race.order();
    const from = this.panes[winner].el.getBoundingClientRect();
    const board = this.el.getBoundingClientRect();
    const margin = this.target - race.scores[second];
    this.end = paint(h('div', { class: 'finale' },
      h('p', { class: 'finale-name' }, this.names[winner]),
      h('p', { class: 'finale-wins' }, 'wins!'),
      h('p', { class: 'finale-note' }, `${title ? `${title}. ` : ''}First to ${num(this.target)}, ${num(margin)} ahead of ${this.names[second]}.`)), winner);
    this.el.append(this.end);
    // Short names go big, long names still fit.
    const length = [...this.names[winner]].length;
    this.end.style.setProperty('--letters', Math.max(5, length));
    if (calm.on) return;
    const inset = [from.top - board.top, board.right - from.right, board.bottom - from.bottom, from.left - board.left]
      .map((n) => `${Math.max(0, n)}px`).join(' ');
    this.end.animate([{ clipPath: `inset(${inset})` }, { clipPath: 'inset(0)' }], { duration: 900, easing: 'cubic-bezier(.6,0,.1,1)' });
    confetti(this.end);
  }

  clearFinale() { this.end?.remove(); this.end = null; }
}

function confetti(host) {
  const canvas = h('canvas', { class: 'confetti', 'aria-hidden': 'true' });
  host.append(canvas);
  const scale = Math.min(2, devicePixelRatio);
  const w = canvas.width = host.clientWidth * scale; const hh = canvas.height = host.clientHeight * scale;
  const ctx = canvas.getContext('2d');
  const colors = ['#101418', '#ffffff', '#ffc72e', '#5aa9ff', '#ff85b8', '#1fd6b8'];
  const bits = Array.from({ length: 140 }, (_, i) => ({
    x: Math.random() * w, y: -Math.random() * hh * 0.7, size: (6 + Math.random() * 9) * scale,
    fall: (0.18 + Math.random() * 0.22) * hh, sway: Math.random() * 6, spin: Math.random() * 5, color: colors[i % colors.length],
  }));
  const began = performance.now();
  (function draw() {
    const t = (performance.now() - began) / 1000;
    if (t > 6 || !canvas.isConnected || calm.on) { canvas.remove(); return; }
    ctx.clearRect(0, 0, w, hh);
    for (const b of bits) {
      ctx.save();
      ctx.translate(b.x + Math.sin(t * 2 + b.sway) * 18 * scale, b.y + b.fall * t);
      ctx.rotate(b.spin + t * 2);
      ctx.fillStyle = b.color;
      ctx.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2);
      ctx.restore();
    }
    requestAnimationFrame(draw);
  })();
}

export class Leaderboard {
  constructor(names, target) {
    this.names = names;
    this.target = target;
    this.updatedAt = -Infinity;
    this.rows = names.map((name, i) => {
      const row = { rank: h('span', { class: 'lb-rank' }), score: h('span', { class: 'lb-score' }), gap: h('span', { class: 'lb-gap' }) };
      row.el = h('li', {}, row.rank, paint(h('span', { class: 'swatch', 'aria-hidden': 'true' }), i), h('span', { class: 'lb-name' }, name), row.score, row.gap);
      return row;
    });
    this.list = h('ol', { class: 'lb', role: 'list' }, this.rows.map((r) => r.el));
    // A long list scrolls inside its column on wide screens, so make that reachable by keyboard.
    const many = names.length > 12;
    this.el = h('section', { class: many ? 'leaderboard many' : 'leaderboard', 'aria-labelledby': 'lb-title', tabIndex: many ? 0 : undefined }, h('h2', { id: 'lb-title' }, 'Leaderboard'), this.list);
    this.update(new Race(names.length, target), true);
  }

  update(race, force = false) {
    const now = performance.now();
    const due = this.updatedAt + (calm.on ? 2000 : 450) - now;
    clearTimeout(this.timer);
    if (!force && !race.finished && due > 0) {
      // Too soon to move rows again, but never leave the last pick off the board.
      this.timer = setTimeout(() => this.update(race), due + 1);
      return;
    }
    this.updatedAt = now;
    this.onUpdate?.(race);
    const ranks = race.ranks();
    const order = race.order();
    this.rows.forEach((row, i) => {
      row.rank.textContent = race.made ? ordinal(ranks[i]) : '–';
      row.score.textContent = num(race.scores[i]);
      const behind = race.best - race.scores[i];
      row.gap.textContent = !race.made ? '' : behind ? `${num(behind)} behind` : race.finished ? 'winner' : 'leading';
    });
    const wanted = order.map((i) => this.rows[i].el);
    if (wanted.every((el, i) => el === this.list.children[i])) return;
    const animate = !calm.on && !force;
    const before = animate && wanted.map((el) => el.offsetTop);
    for (const el of wanted) this.list.append(el);
    if (!animate) return;
    const after = wanted.map((el) => el.offsetTop);
    wanted.forEach((el, i) => {
      if (before[i] !== after[i]) el.animate([{ transform: `translateY(${before[i] - after[i]}px)` }, { transform: 'none' }], { duration: 320, easing: 'ease-out' });
    });
  }
}

/** Board + leaderboard + commentary, driven by a Playback. */
/**
 * Win chances and the story so far, under the leaderboard. On wide screens they
 * only appear when the leaderboard leaves room; on phones the page just scrolls.
 */
export class Stats {
  constructor(names, target, leaderboard) {
    Object.assign(this, { names, leaderboard });
    this.race = new Race(names.length, target);

    // Everyone has a slice of the bar, always in the same place. The figures cover the front-runners.
    this.slices = names.map((_, i) => paint(h('span', { class: 'slice' }), i));
    this.featured = names.length <= 5 ? names.length : 4;
    this.rows = Array.from({ length: this.featured }, () => {
      const row = { swatch: h('span', { class: 'swatch', 'aria-hidden': 'true' }), name: h('span', { class: 'lb-name' }), chance: h('span', { class: 'chance' }) };
      row.el = h('li', {}, row.swatch, row.name, row.chance);
      return row;
    });
    this.rest = names.length > this.featured && h('span', { class: 'chance' });
    this.chances = h('section', { 'aria-labelledby': 'chance-title' }, h('h2', { id: 'chance-title' }, 'Chance of winning'),
      h('div', { class: names.length > 8 ? 'tug many' : 'tug', 'aria-hidden': 'true' }, this.slices),
      h('ul', { class: 'chances', role: 'list' }, this.rows.map((r) => r.el),
        this.rest && h('li', {}, h('span', {}), h('span', { class: 'lb-name' }, 'Everyone else'), this.rest)));

    this.facts = {};
    const fact = (key, label) => h('div', {}, h('dt', {}, label), this.facts[key] = h('dd', {}));
    this.story = h('section', { 'aria-labelledby': 'story-title' }, h('h2', { id: 'story-title' }, 'How it’s going'),
      h('dl', { class: 'story' }, fact('streak', 'Longest streak'), fact('lead', 'Biggest lead'), fact('changes', 'Lead changes'), fact('hot', `Most of the last ${RECENT} picks`)));

    this.el = h('div', { class: 'stats' }, this.chances, this.story);
    leaderboard.onUpdate = (race) => this.update(race);
    this.observer = new ResizeObserver(() => requestAnimationFrame(() => this.fit()));
    this.observer.observe(this.el);
    this.observer.observe(leaderboard.list);
    this.update(this.race);
  }

  destroy() { this.observer.disconnect(); this.el.remove(); }

  fit() {
    const side = this.el.parentElement;
    if (!side) return;
    this.chances.hidden = false;
    this.story.hidden = false;
    if (wide.matches) {
      const gap = parseFloat(getComputedStyle(this.el).rowGap);
      const taken = this.leaderboard.list.offsetTop + this.leaderboard.list.offsetHeight;
      const room = side.clientHeight - taken - gap - (this.reserved?.() ?? 0);
      const [chances, story] = [this.chances.offsetHeight, this.story.offsetHeight];
      this.chances.hidden = chances > room;
      this.story.hidden = chances + gap + story > room;
    }
    // If the list has to scroll, make that reachable by keyboard.
    const { el } = this.leaderboard;
    el.tabIndex = el.scrollHeight > el.clientHeight + 1 ? 0 : -1;
    this.update(this.race);
  }

  update(race) {
    this.race = race;
    if (!this.chances.hidden) this.showChances(race);
    if (!this.story.hidden) this.showStory(race);
  }

  showChances(race) {
    const chances = winChances(race);
    this.slices.forEach((slice, i) => { slice.style.flexGrow = chances[i]; });
    const front = race.order().slice(0, this.featured).sort((a, b) => a - b);
    this.rows.forEach((row, k) => {
      paint(row.swatch, front[k]);
      row.name.textContent = this.names[front[k]];
      this.say(row.chance, chances[front[k]]);
    });
    if (this.rest) this.say(this.rest, race.finished ? 0 : Math.max(0, 1 - front.reduce((sum, i) => sum + chances[i], 0)));
  }

  /** Long shots are set quietly, so they don't shout over whoever is likely to win. */
  say(el, chance) {
    el.textContent = formatChance(chance);
    el.classList.toggle('slim', chance < 0.01);
  }

  showStory(race) {
    const { names, facts } = this;
    const { longestStreak: streak, biggestLead: lead } = race;
    const hot = race.hot();
    facts.streak.textContent = streak.length > 1 ? `${names[streak.who]}, ${num(streak.length)} in a row` : 'None yet';
    facts.lead.textContent = lead.by > 0 ? `${names[lead.who]}, by ${num(lead.by)}` : 'None yet';
    facts.changes.textContent = num(race.leadChanges);
    facts.hot.textContent = !hot ? 'Not enough picks yet'
      : hot.who.length === 1 ? `${names[hot.who[0]]}, with ${hot.picks}`
        : hot.who.length === 2 ? `${names[hot.who[0]]} and ${names[hot.who[1]]}, ${hot.picks} each` : `${hot.who.length} names, ${hot.picks} each`;
  }
}

export class Show {
  constructor({ names, target, title, call, quiet = false, photos }) {
    Object.assign(this, { names, target, title, callEl: call, quiet });
    this.board = new Board(names, target, photos);
    this.leaderboard = new Leaderboard(names, target);
    this.stats = new Stats(names, target, this.leaderboard);
    this.restart();
  }

  restart() {
    this.commentator = new Commentator(this.names, this.target);
    this.announcedAt = -Infinity;
    this.board.clearFinale();
  }

  frame = (race, fresh, _t, jumped = false) => {
    if (jumped) this.restart();
    this.board.update(race, fresh, { still: jumped || fresh.length > 40 });
    this.leaderboard.update(race, jumped);
    if (fresh.length && !jumped) sound.pick(fresh.at(-1));
    // Paced by real time, not battle time, so a fast replay's commentary can still be read.
    const now = performance.now();
    const line = this.commentator.next(race, now);
    if (!line) return;
    this.callEl.textContent = line.text;
    if (!this.quiet && line.key && (race.finished || now - this.announcedAt > 6000)) {
      this.announcedAt = now;
      announce(race.finished ? `${line.text} Final scores: ${this.commentator.summary(race)}.` : line.text);
    }
  };

  end = (race) => {
    this.leaderboard.update(race, true);
    this.board.finale(race, this.title);
    sound.win();
  };

  destroy() { clearTimeout(this.board.ringTimer); clearTimeout(this.leaderboard.timer); this.board.destroy(); this.stats.destroy(); this.leaderboard.el.remove(); }
}
