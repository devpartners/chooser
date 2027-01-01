import { api, serverNow } from './api.js';
import { Crowd } from './crowd.js';
import { Playback } from './playback.js';
import { num } from './race.js';
import { renderResults, replayStage } from './results.js';
import { sound } from './sound.js';
import { Show, wide } from './stage.js';
import { $, announce, calendarButton, calm, cleanCode, count, formatCode, formatCountdown, formatLength, formatWhen, h, store } from './ui.js';

const main = $('#main');
const code = cleanCode(decodeURIComponent(location.pathname.split('/')[2] ?? ''));
const POLL_MS = 2000;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function message(title, detail, ...actions) {
  document.title = title;
  main.replaceChildren(h('div', { class: 'message' }, h('h1', {}, title), h('p', { class: 'lede' }, detail), h('div', { class: 'row' }, ...actions)));
}

function gone(error) {
  const again = h('a', { class: 'button', href: '/' }, 'Enter another code');
  if (error.code === 'removed') message('This battle was removed', 'The host took it down.', again);
  else if (error.code === 'not_found') message('No battle has that code', `Check the code ${code ? `“${formatCode(code)}” ` : ''}with whoever sent it to you. Battles are deleted 90 days after they finish.`, again);
  else message('Can’t load the battle', error.message, h('button', { type: 'button', class: 'button', onclick: () => location.reload() }, 'Try again'));
}

export function toggle(label, pressed, onToggle) {
  return h('button', { type: 'button', class: 'button quiet', 'aria-pressed': String(pressed), onclick: (e) => e.currentTarget.setAttribute('aria-pressed', String(onToggle())) }, label);
}
const calmToggle = () => toggle('Less motion', calm.on, () => { calm.on = !calm.on; return calm.on; });
const soundToggle = () => toggle('Sound', sound.on, () => sound.toggle());

/** Phones shouldn't go to sleep in the middle of it. */
async function stayAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* low battery, or not allowed */ }
}

async function live(event) {
  const size = { count: event.choices.length, target: event.target };
  const heading = h('h1', {});
  const showTitle = () => {
    document.title = `${event.title}: battle`;
    heading.textContent = event.title;
  };
  showTitle();
  // Remember the fingerprint from before the start, to compare afterwards.
  if (event.status === 'scheduled') store.set(`seal:${code}`, event.fingerprint);

  const call = h('p', { class: 'call' });
  const show = new Show({ names: event.choices, target: event.target, title: event.title, call });
  const net = h('p', { class: 'net', role: 'status', hidden: true }, 'Lost the connection. Trying to get back…');
  const side = h('div', { class: 'side' });
  const pause = h('button', { type: 'button', class: 'button quiet', hidden: true, onclick: () => {
    playback.paused = !playback.paused;
    pause.textContent = playback.paused ? 'Back to live' : 'Pause';
    if (playback.paused) call.textContent = 'Paused for you. The battle is still going.';
  } }, 'Pause');
  // Take it easier during a long wait with nobody to talk to.
  const crowd = new Crowd(event, show.board.el, () => (event.startAt - serverNow() > 60_000 && crowd.people.length < 2 ? 5000 : POLL_MS));
  // Chat goes last beside the board, but first under it on phones. It never
  // moves itself, so nobody loses their place in a message they're typing.
  let cards = [];
  const arrange = (...next) => {
    for (const el of cards) el.remove();
    cards = next;
    if (!crowd.chat.el.isConnected) side.append(...cards);
    else if (wide.matches) crowd.chat.el.before(...cards);
    else crowd.chat.el.after(...cards);
  };
  wide.addEventListener('change', () => arrange(...cards));
  crowd.chat.onToggle = () => show.stats.fit();
  // The least room chat needs, so the stats know what's left.
  show.stats.reserved = () => (crowd.chat.el.isConnected && crowd.chat.shown ? 256 : 0);
  const controls = h('div', { class: 'controls', role: 'group', 'aria-label': 'Viewing options' }, pause, soundToggle(), calmToggle(), crowd.el);
  const stage = h('div', { class: 'stage full' },
    h('div', { class: 'stage-top' }, heading, h('p', {}, `First to ${num(event.target)}`)),
    call, show.board.el, controls, side);
  side.append(crowd.chat.el);
  main.replaceChildren(stage, crowd.dialog);
  stage.prepend(net);
  net.style.gridColumn = '1 / -1';

  const playback = new Playback({
    ...size, clock: () => serverNow() - event.startAt, stepMs: () => (calm.on ? 1000 : 0),
    onFrame: show.frame,
    onEnd: (race) => {
      show.end(race);
      store.set(`seen:${code}`, true);
      pause.replaceWith(h('button', { type: 'button', class: 'button go', onclick: () => results(true) }, 'See the full results'));
    },
  });

  // ---- Waiting for the start
  const card = () => h('section', { class: 'waiting-card', 'aria-labelledby': 'about-title' },
    h('h2', { id: 'about-title' }, 'About this battle'),
    h('dl', { class: 'facts' },
      h('dt', {}, 'Starts'), h('dd', {}, formatWhen(event.startAt)),
      h('dt', {}, 'Lasts'), h('dd', {}, formatLength(event.durationMs)),
      h('dt', {}, 'How to win'), h('dd', {}, `Be the first of ${count(event.choices.length, 'name')} to be picked ${num(event.target)} times`)),
    h('div', {}, calendarButton(event, location.href)),
    h('details', {}, h('summary', {}, 'The draw is already sealed'),
      h('p', {}, 'Its fingerprint is ', h('code', {}, event.fingerprint), '. When the battle ends, this page checks the result against it. ',
        h('a', { href: '/how-it-works' }, 'How that works'))));

  if (serverNow() < event.startAt) {
    arrange(card());
    const clock = h('span', { class: 'clock' });
    call.replaceChildren(h('span', { class: 'countdown' }, h('span', {}, 'Starts in'), clock));
    const marks = [[600_000, '10 minutes'], [300_000, '5 minutes'], [60_000, '1 minute'], [10_000, '10 seconds']];
    let nextCheck = Date.now() + 5000;
    while (serverNow() < event.startAt) {
      const left = event.startAt - serverNow();
      const text = formatCountdown(left);
      if (clock.textContent !== text) clock.textContent = text;
      while (marks.length && left <= marks[0][0]) {
        const [mark, words] = marks.shift();
        if (left > mark - 2000) announce(`Starts in ${words}`);
      }
      // The host can start early, move it or change the title, so keep checking.
      if (Date.now() > nextCheck && left > 1500) {
        nextCheck = Date.now() + (left > 900_000 ? 30_000 : 5000);
        api.event(code).then((latest) => {
          net.hidden = true;
          const news = [];
          if (latest.title !== event.title) {
            event.title = latest.title;
            show.title = latest.title;
            showTitle();
            news.push(`The title is now ${event.title}.`);
          }
          if (latest.startAt !== event.startAt) {
            event.startAt = latest.startAt;
            arrange(card());
            news.push(`The start moved to ${formatWhen(event.startAt)}.`);
          }
          if (news.length) announce(news.join(' '));
        }).catch((error) => { if (error.code === 'removed') event.gone = error; else net.hidden = false; });
      }
      if (event.gone) { crowd.stop(); gone(event.gone); return; }
      await wait(200);
    }
    announce(`The battle is on. First to ${num(event.target)}.`);
  }

  // ---- Live
  stayAwake();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !playback.ended) stayAwake(); });
  call.textContent = 'Here we go!';
  arrange(show.leaderboard.el, show.stats.el);
  pause.hidden = false;
  playback.start();
  for (let failures = 0; ;) {
    try {
      const batch = await api.picks(code, playback.picks.length);
      failures = 0;
      net.hidden = true;
      if (batch.from === playback.picks.length) playback.push(batch.picks, batch.times);
      if (batch.more) continue;
      if (batch.status === 'finished') { Object.assign(event, { seed: batch.seed, status: 'finished' }); break; }
    } catch (error) {
      if (error.code === 'removed') { playback.stop(); crowd.stop(); gone(error); return; }
      if (++failures > 1) net.hidden = false;
    }
    await wait(POLL_MS);
  }

  async function results(moveFocus) {
    // The last poll may still be on its way when the winner lands.
    while (!event.seed) await wait(100);
    playback.stop();
    crowd.stop();
    show.destroy();
    await renderResults(main, event, { moveFocus });
  }
}

function finished(event) {
  if (store.get(`seen:${code}`)) return renderResults(main, event);
  message(`${event.title}: it’s all over`, `This battle finished ${formatWhen(event.startAt + event.durationMs)}. Watch it as it happened, or skip to the winner.`,
    h('button', { type: 'button', class: 'button', onclick: () => replayStage(main, event) }, 'Watch the replay'),
    h('button', { type: 'button', class: 'button quiet', onclick: () => renderResults(main, event, { moveFocus: true }) }, 'Go to the results'));
  return null;
}

try {
  const event = await api.event(code);
  await (event.status === 'finished' ? finished(event) : live(event));
} catch (error) {
  console.error(error);
  gone(error);
}
