import { api, ApiError } from './api.js';
import { drawPicks, pickTimes, toHex } from './draw.js';
import { Playback, ReplayClock } from './playback.js';
import { num, parseNames } from './race.js';
import { sampleNames } from './sample-names.js';
import { SAMPLE_PHOTOS } from './sample-photos.js';
import { sound } from './sound.js';
import { Show } from './stage.js';
import { $, announce, calm, cleanCode, count, formatCode, formatWhen, h, store } from './ui.js';

const form = $('#create');
const fields = ['title', 'choices', 'startAt', 'target', 'durationSeconds', 'passcode'];
const LIMITS = { names: 50, name: 40, minTarget: 3, maxTarget: 10_000 };

// ---- Watch code box
$('#join').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('#join-code');
  const code = cleanCode(input.value);
  const fail = (message) => {
    const error = $('#join-error');
    error.textContent = message;
    error.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', 'join-error');
    input.focus();
  };
  if (code.length !== 6) { fail('Watch codes have 6 letters and numbers, like KTR-4WX.'); return; }
  try {
    await api.event(code);
    location.href = `/w/${code}`;
  } catch (error) { fail(error.message); }
});

// ---- Errors: shown beside the field, focus goes to the first one
function showError(field, message) {
  const el = $(`#${field}-error`);
  const input = form.elements[field];
  el.textContent = message ?? '';
  if (!input?.setAttribute) return;
  const others = (input.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id && id !== el.id);
  input.setAttribute('aria-describedby', [...others, ...(message ? [el.id] : [])].join(' '));
  if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
}

function problems() {
  const found = {};
  const names = parseNames(form.elements.choices.value);
  if (!form.elements.title.value.trim()) found.title = 'Say what they’re playing for.';
  const lower = names.map((n) => n.toLocaleLowerCase());
  const twice = names.find((n, i) => lower.indexOf(n.toLocaleLowerCase()) !== i);
  const long = names.find((n) => [...n].length > LIMITS.name);
  if (names.length < 2) found.choices = 'Add at least 2 names.';
  else if (names.length > LIMITS.names) found.choices = `That’s ${names.length} names. The most a battle can hold is ${LIMITS.names}.`;
  else if (long) found.choices = `“${long.slice(0, 20)}…” is too long. Keep names to ${LIMITS.name} characters.`;
  else if (twice) found.choices = `“${twice}” is on the list twice. Tell them apart, for example with an initial.`;
  if (form.elements.start.value === 'at') {
    const at = Date.parse(form.elements.startAt.value);
    if (Number.isNaN(at)) found.startAt = 'Choose a start date and time.';
    else if (at < Date.now()) found.startAt = 'That time has already passed. Choose a later one.';
  }
  if (!readTarget()) found.target = `Enter a whole number from ${LIMITS.minTarget} to ${num(LIMITS.maxTarget)}.`;
  return found;
}
function readTarget() {
  const text = form.elements.target.value.replace(/[\s,]/g, ''); // "10,000" is fine
  const n = Number(text);
  return /^\d+$/.test(text) && n >= LIMITS.minTarget && n <= LIMITS.maxTarget ? n : null;
}
function focusFirst(found) {
  const first = fields.find((f) => found[f]);
  form.elements[first]?.focus();
}
// Check a field once people leave it, and clear its error as soon as it's fixed.
form.addEventListener('focusout', ({ target }) => {
  if (!fields.includes(target.name) || !target.value) return;
  const message = problems()[target.name];
  showError(target.name, message);
  if (message) setTimeout(() => announce(message), 400);
});
form.addEventListener('input', ({ target }) => {
  if (target.getAttribute('aria-invalid') === 'true' && !problems()[target.name]) showError(target.name);
  refresh();
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#submit');
  if (button.getAttribute('aria-disabled') === 'true') return;
  const found = problems();
  fields.forEach((f) => showError(f, found[f]));
  $('#form-error').textContent = '';
  if (Object.keys(found).length) { focusFirst(found); return; }

  button.setAttribute('aria-disabled', 'true');
  button.textContent = 'Creating…';
  const start = form.elements.start.value;
  try {
    const made = await api.create({
      title: form.elements.title.value,
      choices: parseNames(form.elements.choices.value),
      target: readTarget(),
      durationSeconds: Number(form.elements.durationSeconds.value),
      ...(start === 'at' ? { startAt: new Date(form.elements.startAt.value).toISOString() } : { startInSeconds: Number(start) }),
    }, form.elements.passcode.value);
    store.set('hosting', [{ code: made.code, key: made.hostKey, title: made.title, startAt: made.startAt }, ...store.get('hosting', [])].slice(0, 20));
    location.href = `/host#${made.code}.${made.hostKey}`;
  } catch (error) {
    button.removeAttribute('aria-disabled');
    button.textContent = 'Create the battle';
    if (error instanceof ApiError && fields.includes(error.field)) {
      if (error.field === 'passcode') $('#passcode-field').hidden = false;
      showError(error.field, error.message);
      form.elements[error.field].focus();
    } else {
      $('#form-error').textContent = error.message;
    }
  }
});

// ---- Start time
const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: 'long' }).formatToParts().find((p) => p.type === 'timeZoneName')?.value;
$('#startAt-hint').textContent = `Your time (${zone}). Viewers see it in theirs.`;
form.addEventListener('change', () => {
  const at = form.elements.start.value === 'at';
  $('#start-at-field').hidden = !at;
  if (at && !form.elements.startAt.value) {
    const next = new Date(Date.now() + 3_600_000);
    next.setMinutes(0, 0, 0);
    form.elements.startAt.value = new Date(next - next.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }
});

// ---- Practice board: shows the names as they're typed, and can run a mock battle
const EXAMPLE = sampleNames(8); // as many as there are colours
const PRACTICE_MS = 20_000;
const call = $('#preview-call');
const practice = $('#practice');
let show; let playback; let shownKey = '';

const usableNames = () => [...new Set(parseNames(form.elements.choices.value).map((n) => n.slice(0, LIMITS.name)))].slice(0, LIMITS.names);

function refresh() {
  const names = usableNames();
  const target = readTarget() ?? 101;
  $('#choices-count').textContent = names.length ? count(names.length, 'name') : '';
  const ready = names.length >= 2 && readTarget() !== null;
  $('#estimate').hidden = !ready;
  if (ready) estimate(names.length, target);
  const shown = names.length >= 2 ? names : EXAMPLE;
  const key = JSON.stringify([shown, target]);
  if (key === shownKey) return;
  shownKey = key;
  stopPractice();
  show?.destroy();
  // Photos belong to the sample names, not to anyone a visitor types in.
  show = new Show({ names: shown, target, call, quiet: true, photos: shown === EXAMPLE ? SAMPLE_PHOTOS : {} });
  $('#preview .row').before(show.board.el);
  call.textContent = names.length >= 2 ? `${names.length} names, first to ${num(target)}` : 'Add your names to see them here';
}

// A handful of quick trial runs is plenty for "about how many picks".
function estimate(n, target) {
  const RUNS = Math.min(12, Math.ceil(100_000 / (n * target)));
  let picks = 0;
  for (let run = 0; run < RUNS; run++) {
    const scores = new Uint16Array(n);
    do picks++; while (++scores[Math.floor(Math.random() * n)] < target);
  }
  picks = Number((picks / RUNS).toPrecision(2));
  const seconds = Number(form.elements.durationSeconds.value);
  const rate = picks / seconds;
  $('#estimate').textContent = `About ${count(picks, 'pick')}, ${rate < 1.5 ? 'roughly one a second or slower' : `around ${num(Math.round(rate))} a second`}.${
    rate > 12 ? ' The middle will be a blur, but it slows right down for the finish.' : ''}`;
}

function stopPractice() {
  playback?.stop();
  playback = null;
  practice.textContent = 'Run a practice round';
}

practice.addEventListener('click', async () => {
  if (playback) { shownKey = ''; refresh(); return; }
  const { names, target } = show;
  const size = { count: names.length, target };
  show.restart();
  practice.textContent = 'Stop';
  call.textContent = 'Practice round. This one doesn’t count.';
  const clock = new ReplayClock(PRACTICE_MS);
  const own = playback = new Playback({
    ...size, clock: clock.now, onFrame: show.frame, stepMs: () => (calm.on ? 1000 : 0),
    onEnd: (race) => { show.end(race); announce(`Practice round over. ${names[race.order()[0]]} won.`); stopPractice(); practice.textContent = 'Run another practice round'; },
  });
  const picks = await drawPicks({ ...size, seed: toHex(crypto.getRandomValues(new Uint8Array(32))) });
  if (own !== playback) return;
  own.push(picks, pickTimes({ picks, ...size, durationMs: PRACTICE_MS }));
  clock.play();
  own.start();
});
$('#preview-sound').addEventListener('click', (event) => event.currentTarget.setAttribute('aria-pressed', sound.toggle()));

// ---- Battles this browser is hosting
const hosting = store.get('hosting', []);
if (hosting.length) {
  $('#yours').hidden = false;
  $('#yours ul').append(...hosting.map((b) => h('li', {},
    h('a', { href: `/host#${b.code}.${b.key}` }, b.title), h('span', { class: 'hint' }, `${formatCode(b.code)}, ${formatWhen(b.startAt)}`))));
}

api.config().then(({ passcodeRequired }) => { $('#passcode-field').hidden = !passcodeRequired; }).catch(() => {});
refresh();
