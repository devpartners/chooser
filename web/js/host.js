import { api, serverNow } from './api.js';
import { listPeople } from './crowd.js';
import { $, announce, calendarButton, copyText, count, formatCode, formatCountdown, formatLength, formatWhen, h, shareButton, store, fill } from './ui.js';

const main = $('#main');
const [code, key] = location.hash.slice(1).split('.');
const watchUrl = `${location.origin}/w/${code}`;
let event;
let ticker;
let people = [];
const here = h('dd', {});

function forget() {
  store.set('hosting', store.get('hosting', []).filter((b) => b.code !== code));
}

/** Keeps the home page's list of battles you're hosting in step with this one. */
function remember() {
  const { title, startAt } = event;
  const list = store.get('hosting', []);
  store.set('hosting', list.some((b) => b.code === code)
    ? list.map((b) => (b.code === code ? { ...b, title, startAt } : b))
    : [{ code, key, title, startAt }, ...list]);
}

function fail(title, detail) {
  clearInterval(ticker);
  main.replaceChildren(h('h1', {}, title), h('p', { class: 'lede' }, detail), h('a', { class: 'button', href: '/' }, 'Set up a battle'));
}

async function act(body, button, done, error = $('#host-error')) {
  error.textContent = '';
  button.setAttribute('aria-disabled', 'true');
  try {
    const result = await api.host(code, key, body);
    done(result);
  } catch (e) {
    error.textContent = e.message;
  } finally {
    button.removeAttribute('aria-disabled');
  }
}

/** Shows a change the server has accepted. */
function changed(next, news) {
  event = next;
  remember();
  render();
  announce(news);
  main.focus();
}

/** Who has checked in, and which of the names in the battle haven't. */
function showPeople() {
  const missing = event.choices.filter((choice) => !people.some(({ name }) => name === choice));
  fill(here, h('span', {}, people.length ? listPeople(people) : 'Nobody has checked in yet'),
    people.length > 0 && missing.length > 0 && event.status !== 'finished' && h('span', { class: 'hint' }, `Not here yet: ${missing.join(', ')}`));
}

async function followCrowd() {
  for (;;) {
    try {
      const crowd = await api.crowd(code);
      if (crowd.closed) { here.previousElementSibling?.remove(); here.remove(); return; }
      people = crowd.people;
      showPeople();
    } catch (error) {
      if (error.code === 'removed') return;
    }
    await new Promise((resolve) => { setTimeout(resolve, 5000); });
  }
}

function render() {
  clearInterval(ticker);
  document.title = `Hosting: ${event.title}`;
  const waiting = event.status === 'scheduled';
  const status = h('dd', {});
  const invite = () => `${event.title}: watch the battle live, ${formatWhen(event.startAt)}. ${watchUrl} (watch code ${formatCode(code)})`;

  const local = new Date(event.startAt - new Date(event.startAt).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const when = h('input', { type: 'datetime-local', id: 'new-time', value: local });
  const title = h('input', { id: 'new-title', value: event.title, maxLength: 80, autocomplete: 'off', 'aria-describedby': 'new-title-hint new-title-error',
    oninput: () => { title.removeAttribute('aria-invalid'); titleError.textContent = ''; } });
  const titleError = h('span', { class: 'error', id: 'new-title-error', role: 'alert' });
  const confirm = h('dialog', { 'aria-labelledby': 'remove-title' },
    h('h2', { id: 'remove-title' }, 'Remove this battle?'),
    h('p', {}, 'The names, the prize and the results are erased for good. Anyone who opens the link will see that you removed it.'),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'button danger', onclick: (e) => act({ action: 'remove' }, e.currentTarget, () => {
        confirm.close(); forget(); fail('Battle removed', 'The names and results have been erased.'); main.focus();
      }) }, 'Remove battle'),
      h('button', { type: 'button', class: 'button quiet', onclick: () => confirm.close() }, 'Keep it')));

  fill(main,
    h('h1', {}, event.title),
    h('div', { class: 'ticket' },
      h('div', {}, h('p', {}, 'Watch code'), h('p', { class: 'big-code' }, formatCode(code))),
      h('p', {}, waiting ? 'Send this to everyone who should see it: ' : 'Same link, now with the results: ', h('a', { href: watchUrl }, watchUrl)),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'button', onclick: (e) => copyText(invite(), e.currentTarget) }, 'Copy invitation'),
        h('button', { type: 'button', class: 'button quiet', onclick: (e) => copyText(watchUrl, e.currentTarget) }, 'Copy link'),
        shareButton(() => ({ title: event.title, text: `Watch code ${formatCode(code)}, ${formatWhen(event.startAt)}`, url: watchUrl })),
        waiting && calendarButton(event, watchUrl))),
    h('dl', { class: 'facts' },
      h('dt', {}, 'Status'), status,
      h('dt', {}, 'Who’s here'), here,
      h('dt', {}, 'Starts'), h('dd', {}, formatWhen(event.startAt)),
      h('dt', {}, 'Lasts'), h('dd', {}, formatLength(event.durationMs)),
      h('dt', {}, 'Wins with'), h('dd', {}, count(event.target, 'pick')),
      h('dt', {}, 'Names'), h('dd', {}, new Intl.ListFormat('en').format(event.choices))),
    h('p', { class: 'error', id: 'host-error', role: 'alert' }),
    waiting && h('section', { id: 'timing' },
      h('h2', {}, 'Change the timing'),
      h('p', {}, 'The draw is already sealed. Changing the time doesn’t change the result, and nobody can see it early, including you.'),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'button', onclick: (e) => act({ action: 'start' }, e.currentTarget, (next) => changed(next, 'Starting in 10 seconds')) }, 'Start in 10 seconds')),
      h('form', { class: 'field', onsubmit: (e) => {
        e.preventDefault();
        const at = new Date(when.value);
        if (Number.isNaN(+at)) { $('#host-error').textContent = 'Choose a start date and time.'; when.focus(); return; }
        act({ action: 'reschedule', startAt: at.toISOString() }, e.submitter ?? when, (next) => changed(next, `Moved to ${formatWhen(next.startAt)}`));
      } }, h('label', { for: 'new-time' }, 'Or move it to'), when, h('div', {}, h('button', { class: 'button quiet' }, 'Save new time')))),
    waiting && h('section', {},
      h('h2', {}, 'Change the title'),
      h('form', { class: 'field', novalidate: '', onsubmit: (e) => {
        e.preventDefault();
        if (!title.value.trim()) {
          titleError.textContent = 'Say what they’re playing for.';
          title.setAttribute('aria-invalid', 'true');
          title.focus();
          return;
        }
        act({ action: 'rename', title: title.value }, e.submitter ?? title, (next) => changed(next, `The title is now ${next.title}`), titleError);
      } }, h('label', { for: 'new-title' }, 'What are they playing for?'),
      h('span', { class: 'hint', id: 'new-title-hint' }, 'The link and the draw stay the same. Messages you’ve already sent may still show the old title.'),
      title, titleError, h('div', {}, h('button', { class: 'button quiet' }, 'Save new title')))),
    h('section', {},
      h('h2', {}, 'Keep this page to yourself'),
      h('p', {}, 'Anyone with the address of this page can change or remove the battle. This browser remembers it, so you’ll find it again on the home page. To manage the battle from another device, copy the host link.'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'button quiet', onclick: (e) => copyText(location.href, e.currentTarget) }, 'Copy host link'),
        h('button', { type: 'button', class: 'button danger', onclick: () => confirm.showModal() }, 'Remove battle'))),
    confirm,
  );

  const tick = () => {
    const now = serverNow();
    const next = now < event.startAt ? 'scheduled' : now < event.startAt + event.durationMs ? 'live' : 'finished';
    if (next !== event.status) { event.status = next; render(); return; }
    const text = next === 'scheduled' ? `Starts in ${formatCountdown(event.startAt - now)}` : next === 'live' ? 'Live now' : 'Finished';
    if (status.textContent !== text) status.textContent = text;
  };
  tick();
  ticker = setInterval(tick, 500);
}

if (!code || !key) fail('This isn’t a full host link', 'Use the whole link you got when you set up the battle, including everything after the #.');
else {
  try {
    event = await api.event(code);
    showPeople();
    render();
    followCrowd();
    remember();
  } catch (error) {
    if (error.code === 'removed' || error.code === 'not_found') forget();
    fail('Can’t open this battle', error.message);
  }
}
addEventListener('hashchange', () => location.reload());
