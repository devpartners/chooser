import { drawPicks, fingerprint, pickTimes } from './draw.js';
import { raceChart } from './chart.js';
import { Playback, ReplayClock } from './playback.js';
import { analyse, formatChance, num, ordinal } from './race.js';
import { sound } from './sound.js';
import { Show } from './stage.js';
import { calm, copyText, count, formatCode, formatLength, formatWhen, h, paint, shareButton, store } from './ui.js';

/** Redo the whole draw from the published seed. The results page shows only this, never the server's word. */
async function redraw(event) {
  if (event.picks) return event;
  const size = { count: event.choices.length, target: event.target };
  event.picks = await drawPicks({ seed: event.seed, ...size });
  event.times = pickTimes({ picks: event.picks, ...size, durationMs: event.durationMs });
  event.facts = analyse({ picks: event.picks, ...size });
  event.recomputed = await fingerprint(event);
  return event;
}

export async function renderResults(main, event, { moveFocus = false } = {}) {
  await redraw(event);
  const { choices: names, target, facts, title, code } = event;
  const { order } = facts;
  store.set(`seen:${code}`, true);
  document.title = `${names[facts.winner]} wins: ${title}`;
  const url = `${location.origin}/w/${code}`;
  const second = names[order[1]];

  const heading = h('h1', { tabIndex: -1 }, `${names[facts.winner]} wins!`);
  main.replaceChildren(h('div', { class: 'results page' },
    paint(h('div', { class: 'winner' }, h('p', {}, title), heading,
      h('p', {}, `First to ${num(target)}, ${num(facts.margin)} ahead of ${second}. ${formatWhen(event.startAt)}.`)), facts.winner),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'button', onclick: () => replayStage(main, event) }, 'Watch the replay'),
      h('button', { type: 'button', class: 'button quiet', onclick: (e) => copyText(url, e.currentTarget) }, 'Copy link'),
      shareButton(() => ({ title, text: `${names[facts.winner]} won: ${title}`, url }))),

    h('div', { class: 'columns' },
      h('section', { 'aria-labelledby': 'standings' }, h('h2', { id: 'standings' }, 'Final standings'),
        standings(event)),
      h('section', { 'aria-labelledby': 'moments' }, h('h2', { id: 'moments' }, 'How it went'),
        h('ul', { class: 'moments', role: 'list' }, moments(event).map((text) => h('li', {}, text))))),

    h('section', { 'aria-labelledby': 'race' }, h('h2', { id: 'race' }, 'The race, pick by pick'), raceChart(event)),
    h('section', { 'aria-labelledby': 'log' }, h('h2', { id: 'log' }, 'Every pick'), pickLog(event)),
    fairness(event)));
  scrollTo(0, 0);
  if (moveFocus) heading.focus({ preventScroll: true });
}

function standings({ choices: names, facts: { order, ranks, scores } }) {
  const FOLD = 10;
  const rows = order.map((i) => h('tr', { tabIndex: -1 },
    h('td', {}, ordinal(ranks[i])),
    h('th', { scope: 'row' }, paint(h('span', { class: 'swatch', 'aria-hidden': 'true' }), i), names[i]),
    h('td', { class: 'num' }, num(scores[i]))));
  const hidden = rows.length > FOLD + 2 ? rows.slice(FOLD) : [];
  hidden.forEach((row) => { row.hidden = true; });
  const more = hidden.length > 0 && h('button', { type: 'button', class: 'button quiet', onclick: () => {
    hidden.forEach((row) => { row.hidden = false; });
    hidden[0].focus();
    more.remove();
  } }, `Show all ${count(names.length, 'name')}`);
  return h('div', {}, h('table', {},
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Place'), h('th', { scope: 'col' }, 'Name'), h('th', { scope: 'col', class: 'num' }, 'Picks'))),
    h('tbody', {}, rows)), more && h('div', { class: 'row' }, more));
}

function moments({ choices: names, facts, target, picks }) {
  const { leadChanges, biggestLead, longestStreak, winnerWorst, lowest, tookLeadAt, winner, total } = facts;
  const at = (n) => `pick ${num(n)}`;
  return [
    `It took ${count(total, 'pick')} to find a winner.`,
    leadChanges === 0 ? `${names[picks[0]]} led from start to finish.` : `The lead changed hands ${leadChanges === 1 ? 'once' : `${num(leadChanges)} times`}.`,
    leadChanges > 0 && `${names[winner]} went ahead for good at ${at(tookLeadAt)}.`,
    winnerWorst.by > 2 && `${names[winner]} was ${num(winnerWorst.by)} behind at ${at(winnerWorst.at)} and still won.`,
    lowest.chance < 0.7 / names.length && `At its lowest, around ${at(lowest.at)}, ${names[winner]}’s chance of winning was ${formatChance(lowest.chance)}.`,
    biggestLead.by > 1 && `The biggest lead was ${num(biggestLead.by)}, held by ${names[biggestLead.who]} at ${at(biggestLead.at)}.`,
    longestStreak.length > 2 && `The longest run was ${longestStreak.length} in a row for ${names[longestStreak.who]}, ending at ${at(longestStreak.at)}.`,
    facts.margin === 1 && target > 3 && 'It came down to a single pick.',
  ].filter(Boolean);
}

function pickLog({ picks, choices: names, code }) {
  const PAGE = 100;
  // One row at a time: a long battle has hundreds of thousands of them.
  function* rows() {
    const scores = new Array(names.length).fill(0);
    for (let i = 0; i < picks.length; i++) yield [i + 1, names[picks[i]], ++scores[picks[i]]];
  }
  const pending = rows();
  const body = h('tbody', {});
  const more = h('button', { type: 'button', class: 'button quiet' });
  const add = () => {
    for (let i = 0; i < PAGE; i++) {
      const { value, done } = pending.next();
      if (done) break;
      body.append(h('tr', {}, h('td', { class: 'num' }, num(value[0])), h('td', {}, value[1]), h('td', { class: 'num' }, num(value[2]))));
    }
    const left = picks.length - body.children.length;
    more.hidden = left <= 0;
    more.textContent = `Show ${Math.min(PAGE, left)} more`;
  };
  more.addEventListener('click', add);

  const download = h('button', { type: 'button', class: 'button quiet', onclick() {
    // A leading = + - @ would run as a formula in a spreadsheet.
    const cell = (v) => `"${String(v).replace(/^(?=[=+\-@])/, "'").replaceAll('"', '""')}"`;
    const lines = ['"Pick","Name","Score"'];
    for (const [n, name, score] of rows()) lines.push(`${n},${cell(name)},${score}`);
    const link = h('a', { href: URL.createObjectURL(new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv' })), download: `battle-${code}.csv` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  } }, 'Download as a spreadsheet (CSV)');

  const details = h('details', { ontoggle: () => { if (!body.children.length) add(); } },
    h('summary', {}, `Show all ${count(picks.length, 'pick')}`),
    h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col', class: 'num' }, 'Pick'), h('th', { scope: 'col' }, 'Name'), h('th', { scope: 'col', class: 'num' }, 'Their score'))), body),
    h('div', { class: 'row' }, more));
  return h('div', {}, details, h('div', { class: 'row' }, download));
}

function fairness(event) {
  const matches = event.recomputed === event.fingerprint;
  const saved = store.get(`seal:${event.code}`);
  const item = (ok, good, bad) => h('li', { class: ok ? '' : 'bad' }, ok ? good : bad);
  return h('section', { 'aria-labelledby': 'fair' }, h('h2', { id: 'fair' }, 'Was it fair?'),
    h('ul', { class: 'checks', role: 'list' },
      item(matches, 'Your browser redrew the whole battle from the published seed, and it matches the fingerprint.', 'The published seed does not match the fingerprint. Don’t trust this result.'),
      saved
        ? item(saved === event.fingerprint, 'The fingerprint is the one this browser saw before the battle started.', 'The fingerprint has changed since this browser first saw it. Don’t trust this result.')
        : null),
    !saved && h('p', { class: 'hint' }, 'This browser didn’t open the battle before it started, so it can’t confirm when the fingerprint was published. Someone who did can compare it with theirs.'),
    h('details', {}, h('summary', {}, 'The seed and fingerprint'),
      h('dl', { class: 'facts' },
        h('dt', {}, 'Watch code'), h('dd', { class: 'mono' }, event.code),
        h('dt', {}, 'Seed'), h('dd', { class: 'mono' }, event.seed),
        h('dt', {}, 'Fingerprint'), h('dd', { class: 'mono' }, event.fingerprint))),
    h('p', {}, h('a', { href: '/how-it-works' }, 'How this works, and what it doesn’t prove')));
}

// ---- Replay

export async function replayStage(main, event) {
  await redraw(event);
  const { choices: names, target, durationMs, title } = event;
  document.title = `Replay: ${title}`;
  const clock = new ReplayClock(durationMs);
  const call = h('p', { class: 'call' }, 'Here we go!');
  const show = new Show({ names, target, title, call });

  const play = h('button', { type: 'button', class: 'button go', onclick: () => {
    if (playback.ended) { clock.seek(0); clock.play(); } else if (clock.running) clock.pause(); else clock.play();
    label();
  } });
  const label = () => { play.textContent = playback.ended ? 'Play again' : clock.running ? 'Pause' : 'Play'; };
  const speed = h('select', { 'aria-label': 'Replay speed', onchange: (e) => clock.speed(Number(e.target.value)) },
    [0.5, 1, 2, 4, 10].map((x) => h('option', { value: x, selected: x === 1 }, `${x}× speed`)));
  const slider = h('input', { type: 'range', min: 0, max: durationMs, step: 1000, value: 0, 'aria-label': 'Position in the replay' });
  const describe = () => slider.setAttribute('aria-valuetext', `${formatLength(Math.round(clock.now() / 1000) * 1000)} of ${formatLength(durationMs)}`);
  let dragging = false;
  slider.addEventListener('input', () => { clock.seek(Number(slider.value)); playback.tick(); describe(); label(); });
  slider.addEventListener('pointerdown', () => { dragging = true; });
  slider.addEventListener('pointerup', () => { dragging = false; });

  const press = (text, on, flip) => h('button', { type: 'button', class: 'button quiet', 'aria-pressed': String(on), onclick: (e) => e.currentTarget.setAttribute('aria-pressed', String(flip())) }, text);
  const leave = h('button', { type: 'button', class: 'button quiet', onclick: () => {
    clearInterval(follow); playback.stop(); show.destroy(); renderResults(main, event, { moveFocus: true });
  } }, 'Results');

  const heading = h('h1', { tabIndex: -1 }, title);
  main.replaceChildren(h('div', { class: 'stage full' },
    h('div', { class: 'stage-top' }, heading, h('p', {}, `Replay of ${formatCode(event.code)}. First to ${num(target)}`)),
    call, show.board.el,
    h('div', { class: 'controls', role: 'group', 'aria-label': 'Replay controls' }, play, h('div', { class: 'grow' }, slider), speed,
      press('Sound', sound.on, () => sound.toggle()), press('Less motion', calm.on, () => { calm.on = !calm.on; return calm.on; }), leave),
    h('div', { class: 'side' }, show.leaderboard.el, show.stats.el)));

  const playback = new Playback({
    count: names.length, target, clock: clock.now, onFrame: show.frame, stepMs: () => (calm.on ? 1000 : 0),
    onEnd: (race) => { clock.pause(); show.end(race); store.set(`seen:${event.code}`, true); label(); },
  });
  playback.push(event.picks, event.times);
  const follow = setInterval(() => { if (!dragging && clock.running) { slider.value = clock.now(); describe(); } }, 500);
  describe();
  scrollTo(0, 0);
  heading.focus({ preventScroll: true });
  clock.play();
  label();
  playback.start();
}
