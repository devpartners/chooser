import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../../api/src/app.js';
import { memoryStore } from '../../api/src/store-memory.js';
import { drawPicks, fingerprint } from '../../api/src/shared/draw.js';

const START = Date.parse('2027-01-03T18:00:00Z');
const VALID = { title: 'Patriots tickets', choices: ['Wayne', 'Emily', 'Priya'], target: 101, durationSeconds: 60, startInSeconds: 300 };

function setup(options = {}) {
  const clock = { now: START };
  const store = memoryStore();
  const app = createApp({ store, now: () => clock.now, log: { error() {} }, ...options });
  const call = async (route, { code, body, query, headers } = {}) => {
    const res = await app.handle(route, { params: { code }, query, headers, rawBody: body ? JSON.stringify(body) : '' });
    return { status: res.status, headers: res.headers, raw: res.body, body: res.headers['content-type'].includes('json') ? JSON.parse(res.body) : res.body };
  };
  const create = (over = {}, headers) => call('POST events', { body: { ...VALID, ...over }, headers });
  return { clock, store, call, create };
}

test('create returns a readable watch code and a host key, and never the seed', async () => {
  const { create, store } = setup();
  const { status, body, raw } = await create();
  assert.equal(status, 201);
  assert.match(body.code, /^[BCDFGHJKMNPQRTVWXYZ2346789]{6}$/);
  assert.equal(body.status, 'scheduled');
  assert.equal(body.startAt, START + 300_000);
  const saved = await store.get(body.code);
  assert.ok(!raw.includes(saved.seed));
  assert.ok(!JSON.stringify(saved).includes(body.hostKey), 'host key is stored only as a hash');
});

test('nobody can see ahead: no seed or future picks until they are due', async () => {
  const { create, call, clock, store } = setup();
  const { code, startAt, durationMs, fingerprint: published } = (await create()).body;
  const { seed } = await store.get(code);

  const before = await call('GET events/{code}/picks', { code });
  assert.deepEqual(before.body.picks, []);

  const all = await drawPicks({ seed, count: 3, target: 101 });
  let seen = [];
  for (let t = 0; t < durationMs; t += 2000) {
    clock.now = startAt + t;
    for (const route of ['GET events/{code}', 'GET events/{code}/picks']) {
      assert.ok(!(await call(route, { code })).raw.includes(seed), `seed leaked at ${t}ms`);
    }
    const { body } = await call('GET events/{code}/picks', { code, query: { from: String(seen.length) } });
    assert.equal(body.status, 'live');
    assert.ok(body.times.every((due) => due <= t + 4000), 'a pick was sent too early');
    seen = seen.concat(body.picks);
  }
  assert.deepEqual(seen, all);

  clock.now = startAt + durationMs;
  const { body: over } = await call('GET events/{code}', { code });
  assert.equal(over.status, 'finished');
  assert.equal(over.seed, seed);
  assert.equal(await fingerprint(over), published);
});

test('bad battles are refused with the field to fix', async () => {
  const { create } = setup();
  const cases = [
    [{ title: '  ' }, 'title'],
    [{ title: 'x'.repeat(81) }, 'title'],
    [{ choices: ['Wayne'] }, 'choices'],
    [{ choices: 'Wayne, Emily' }, 'choices'],
    [{ choices: ['Wayne', ' wayne '] }, 'choices'],
    [{ choices: Array.from({ length: 51 }, (_, i) => `n${i}`) }, 'choices'],
    [{ choices: ['Wayne', 'E'.repeat(41)] }, 'choices'],
    [{ target: 2 }, 'target'],
    [{ target: 10.5 }, 'target'],
    [{ target: '101' }, 'target'],
    [{ durationSeconds: 7 }, 'durationSeconds'],
    [{ startInSeconds: undefined, startAt: 'tomorrow-ish' }, 'startAt'],
    [{ startInSeconds: undefined, startAt: '2020-01-01T00:00:00Z' }, 'startAt'],
    [{ startInSeconds: 400 * 86_400 }, 'startAt'],
  ];
  for (const [over, field] of cases) {
    const { status, body } = await create(over);
    assert.equal(status, 400, JSON.stringify(over).slice(0, 60));
    assert.equal(body.field, field);
    assert.ok(body.message);
  }
});

test('names are tidied, and direction-override tricks removed', async () => {
  const { create } = setup();
  const { body } = await create({ choices: ['  Wayne   B. ', 'Emi\u202Ely', '', 'José'] });
  assert.deepEqual(body.choices, ['Wayne B.', 'Emi ly', 'José']);
});

test('codes work however people type them', async () => {
  const { create, call } = setup();
  const { code } = (await create()).body;
  const typed = ` ${code.slice(0, 3).toLowerCase()}-${code.slice(3)} `;
  assert.equal((await call('GET events/{code}', { code: typed })).body.code, code);
  for (const bad of ['', 'nope', 'ZZZZZZ', '../../x']) {
    assert.equal((await call('GET events/{code}', { code: bad })).status, 404);
  }
});

test('host controls need the host key', async () => {
  const { create, call } = setup();
  const { code, hostKey } = (await create()).body;
  for (const key of [undefined, '', 'wrong', `${hostKey}x`]) {
    const res = await call('POST events/{code}/host', { code, body: { action: 'start' }, headers: { 'x-host-key': key } });
    assert.equal(res.status, 403);
  }
  const res = await call('POST events/{code}/host', { code, body: { action: 'start' }, headers: { 'x-host-key': hostKey } });
  assert.equal(res.body.startAt, START + 10_000);
});

test('rescheduling keeps the sealed draw, and is refused once it has started', async () => {
  const { create, call, clock } = setup();
  const { code, hostKey, fingerprint: published } = (await create()).body;
  const host = (body) => call('POST events/{code}/host', { code, body, headers: { 'x-host-key': hostKey } });
  const later = new Date(START + 3_600_000).toISOString();
  const moved = await host({ action: 'reschedule', startAt: later });
  assert.equal(moved.body.startAt, START + 3_600_000);
  assert.equal(moved.body.fingerprint, published);
  assert.equal((await host({ action: 'explode' })).status, 400);
  clock.now = START + 3_600_001;
  assert.equal((await host({ action: 'start' })).status, 409);
  assert.equal((await host({ action: 'reschedule', startAt: '2027-02-01T00:00:00Z' })).status, 409);
});

test('a new title keeps the link, the time and the sealed draw', async () => {
  const { create, call, clock, store } = setup();
  const made = (await create()).body;
  const { code, hostKey, startAt } = made;
  const before = await store.get(code);
  const rename = (title, key = hostKey) => call('POST events/{code}/host', { code, body: { action: 'rename', title }, headers: { 'x-host-key': key } });

  assert.equal((await rename('Mine now', 'wrong')).status, 403);
  for (const bad of [undefined, '', '  ', 'x'.repeat(81)]) {
    const { status, body } = await rename(bad);
    assert.deepEqual([status, body.field], [400, 'title']);
  }
  assert.deepEqual(await store.get(code), before, 'a refused title changes nothing');

  const renamed = await rename('  Patriots tickets   week 18 vs. Dolphins ');
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.title, 'Patriots tickets week 18 vs. Dolphins');
  assert.ok(!renamed.raw.includes(before.seed));
  assert.deepEqual(await store.get(code), { ...before, title: renamed.body.title }, 'only the title changes');
  assert.match((await call('GET watch', { headers: { 'x-ms-original-url': `https://example.com/w/${code}` } })).raw, /og:title" content="Patriots tickets week 18 vs. Dolphins: watch/);

  clock.now = startAt - 6_001;
  assert.equal((await rename('Just in time')).status, 200);
  for (clock.now of [startAt - 6_000, startAt - 1, startAt, startAt + 60_000]) assert.equal((await rename('Too late')).status, 409);
  const over = (await call('GET events/{code}', { code })).body;
  assert.equal(over.title, 'Just in time');
  assert.equal(await fingerprint(over), made.fingerprint, 'the draw still checks out');
});

test('nobody can see a pick and still move the start', async () => {
  const { create, call, clock } = setup();
  const { code, hostKey, startAt } = (await create()).body;
  const host = (body) => call('POST events/{code}/host', { code, body, headers: { 'x-host-key': hostKey } });
  const move = () => host({ action: 'reschedule', startAt: new Date(startAt + 3_600_000).toISOString() });
  const picks = async () => (await call('GET events/{code}/picks', { code })).body.picks.length;

  for (clock.now = startAt - 6_000; clock.now < startAt; clock.now += 100) assert.equal((await move()).status, 409);
  clock.now = startAt - 1;
  assert.ok(await picks() > 0, 'picks do go out before the start');
  const start = await host({ action: 'start' });
  assert.deepEqual([start.status, start.body.startAt], [200, startAt], 'starting now changes nothing this late');

  clock.now = startAt - 6_001;
  assert.equal(await picks(), 0);
  assert.equal((await move()).status, 200);
});

test('removing erases the names, and viewers are told', async () => {
  const { create, call, store } = setup();
  const { code, hostKey } = (await create()).body;
  await call('POST events/{code}/host', { code, body: { action: 'remove' }, headers: { 'x-host-key': hostKey } });
  assert.deepEqual(Object.keys(await store.get(code)).sort(), ['code', 'deleteAfter', 'removed', 'removedAt']);
  const res = await call('GET events/{code}', { code });
  assert.equal(res.status, 410);
  assert.match(res.body.message, /removed/);
});

test('with a passcode set, only people who know it can create', async () => {
  const { create, call } = setup({ passcode: 'touchdown' });
  assert.equal((await call('GET config')).body.passcodeRequired, true);
  assert.equal((await create()).status, 401);
  assert.equal((await create({}, { 'x-passcode': 'nope' })).body.field, 'passcode');
  assert.equal((await create({}, { 'x-passcode': 'touchdown' })).status, 201);
});

test('odd requests get tidy errors', async () => {
  const app = createApp({ store: memoryStore(), log: { error() {} } });
  assert.equal((await app.handle('POST events', { rawBody: '{oops' })).status, 400);
  assert.equal((await app.handle('POST events', { rawBody: 'null' })).status, 400);
  assert.equal((await app.handle('POST events', { rawBody: `"${'x'.repeat(30_000)}"` })).status, 413);
  assert.equal((await app.handle('GET nothing', {})).status, 404);
});

test('health endpoints', async () => {
  const { call } = setup({ version: '1.2.3', commit: 'abc1234' });
  const live = await call('GET livez');
  assert.equal(live.body, 'OK');
  assert.match(live.headers['content-type'], /text\/plain/);
  const ready = await call('GET readyz');
  assert.equal(ready.status, 200);
  assert.deepEqual(Object.keys(ready.body), ['status', 'version', 'commit', 'timestamp']);

  const broken = { ...memoryStore(), async ping() { throw new Error('down'); } };
  const res = await createApp({ store: broken, log: { error() {} } }).handle('GET readyz', {});
  assert.equal(res.status, 503);
  assert.equal(JSON.parse(res.body).status, 'unhealthy');
});

test('up to 10,000 picks to win, and no more', async () => {
  const { create } = setup();
  assert.equal((await create({ target: 10_000 })).status, 201);
  const { status, body } = await create({ target: 10_001 });
  assert.equal(status, 400);
  assert.equal(body.field, 'target');
  assert.match(body.message, /3 to 10,000/);
});

test('arriving late to a huge battle: picks come in parts, and the seed only with the last', async () => {
  const { create, call, clock, store } = setup();
  const choices = Array.from({ length: 12 }, (_, i) => `Player ${i + 1}`);
  const { code, startAt, durationMs } = (await create({ choices, target: 10_000 })).body;
  const { seed } = await store.get(code);
  const all = await drawPicks({ seed, count: 12, target: 10_000 });
  clock.now = startAt + durationMs;
  const seen = [];
  let replies = 0;
  for (let more = true; more; replies++) {
    const { body, raw } = await call('GET events/{code}/picks', { code, query: { from: String(seen.length) } });
    for (const pick of body.picks) seen.push(pick);
    more = body.more;
    assert.equal(raw.includes(seed), !more);
  }
  assert.ok(replies > 1, `${replies} replies`);
  assert.deepEqual(seen, all);
});

const DAY = 86_400_000;

test('a battle stops opening 90 days after it ends, then opening the home page erases it', async () => {
  const { create, call, clock, store } = setup();
  const { code, startAt, durationMs } = (await create()).body;
  const kept = (await create({ startInSeconds: 40 * 86_400 })).body.code;

  clock.now = startAt + durationMs + 90 * DAY - 1;
  await call('GET config');
  assert.equal((await call('GET events/{code}', { code })).status, 200);

  clock.now += DAY + 1;
  assert.equal((await call('GET events/{code}', { code })).status, 404);
  assert.equal((await call('GET events/{code}/picks', { code })).status, 404);
  assert.ok(await store.get(code), 'nothing has cleaned up yet');
  await call('GET config');
  assert.equal(await store.get(code), null);
  assert.ok(await store.get(kept), 'a battle that is not due is left alone');
});

test('moving a battle moves its delete date, and markers for removed battles go too', async () => {
  const { create, call, clock, store } = setup();
  const { code, hostKey } = (await create()).body;
  const headers = { 'x-host-key': hostKey };
  const later = START + 100 * DAY;
  await call('POST events/{code}/host', { code, body: { action: 'reschedule', startAt: new Date(later).toISOString() }, headers });
  assert.equal((await store.get(code)).deleteAfter, later + 60_000 + 90 * DAY);
  await call('POST events/{code}/host', { code, body: { action: 'remove' }, headers });
  clock.now = START + 91 * DAY;
  await call('GET config');
  assert.equal(await store.get(code), null);
});

test('a failed clean-up never gets in the way, and is retried', async () => {
  const { call, clock, store } = setup();
  let tries = 0;
  store.purge = async () => { tries++; throw new Error('storage is down'); };
  assert.equal((await call('GET config')).status, 200);
  await call('GET config');
  assert.equal(tries, 1);
  clock.now += DAY / 24;
  await call('GET config');
  assert.equal(tries, 2);
});

const page = (call, path) => call('GET watch', { headers: { 'x-ms-original-url': `https://battle.example${path}` } });
const tag = (html, name) => new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)">`).exec(html)?.[1];

test('link previews: the prize and where things stand, never the names or the winner', async () => {
  const { create, call, clock } = setup();
  const { code, startAt } = (await create()).body;
  const before = await page(call, `/w/${code}`);
  assert.equal(before.status, 200);
  assert.match(before.headers['content-type'], /^text\/html/);
  assert.match(before.headers['content-security-policy'], /script-src 'self'/);
  assert.equal(tag(before.raw, 'og:title'), 'Patriots tickets: watch the battle live');
  assert.equal(tag(before.raw, 'og:description'), '3 names, drawn at random until one has been picked 101 times.');
  assert.equal(tag(before.raw, 'og:url'), `https://battle.example/w/${code}`);
  assert.equal(tag(before.raw, 'og:image'), 'https://battle.example/preview.png');

  clock.now = startAt + DAY;
  const after = await page(call, `/w/${code}`);
  assert.equal(tag(after.raw, 'og:title'), 'Patriots tickets: see how it went');
  for (const { raw } of [before, after]) for (const name of VALID.choices) assert.ok(!raw.includes(name), name);
});

test('link previews: titles are escaped, and the page still opens when anything is wrong', async () => {
  const { create, call, store } = setup();
  const { code } = (await create({ title: '"><script>alert(1)</script> $& $1' })).body;
  const { raw } = await page(call, `/w/${code}`);
  assert.ok(!raw.includes('<script>alert'));
  assert.ok(raw.includes('&#34;&#62;&#60;script&#62;alert(1)&#60;/script&#62; $&#38; $1: watch'));

  store.get = async () => { throw new Error('storage is down'); };
  for (const path of [`/w/${code}`, '/w/', '/w/nope', '/w/%E0%A4%A']) {
    const { status, raw: html } = await page(call, path);
    assert.equal(status, 200, path);
    assert.equal(tag(html, 'og:title'), 'Watch the battle');
    assert.ok(html.includes('/js/watch.js'));
  }
  assert.equal((await call('GET watch')).status, 200);
});

const viewerId = (n) => String(n).padStart(32, '0');
const joiner = (call, code) => (n, name, cheers = []) => call('POST events/{code}/crowd', { code, body: { viewer: viewerId(n), name, cheers } });

test('checking in: everyone sees who is here, once each, and who has gone', async () => {
  const { create, call, clock } = setup();
  const { code } = (await create()).body;
  const join = joiner(call, code);
  const look = async () => (await call('GET events/{code}/crowd', { code })).body.people;

  assert.deepEqual(await look(), []);
  assert.deepEqual((await join(1, ' emily ')).body.people, [{ name: 'Emily', away: false }]);
  clock.now += 10;
  await join(2, 'Bill');
  await join(3, 'EMILY'); // the same person on a second screen
  assert.deepEqual(await look(), [{ name: 'Emily', away: false }, { name: 'Bill', away: false }]);

  for (let i = 0; i < 6; i++) { clock.now += 10_000; await join(2, 'Bill'); }
  assert.deepEqual(await look(), [{ name: 'Emily', away: true }, { name: 'Bill', away: false }]);
  await join(2, 'Billy');
  assert.deepEqual((await look()).map(({ name }) => name), ['Emily', 'Billy']);
});

test('cheers reach everyone else, with a name, and only for a few seconds', async () => {
  const { create, call, clock } = setup();
  const { code } = (await create()).body;
  const join = joiner(call, code);
  await join(1, 'Emily');
  await join(2, 'Bill');
  const sent = await join(1, 'Emily', [{ n: 7, emoji: '🎉' }, { n: 8, emoji: 'rude words' }, { n: 'x', emoji: '👏' }, null]);
  assert.deepEqual(sent.body.cheers, [], 'your own are not sent back');

  const got = await join(2, 'Bill');
  assert.deepEqual(got.body.cheers.map(({ name, emoji }) => [name, emoji]), [['Emily', '🎉']]);
  await join(1, 'Emily', [{ n: 7, emoji: '🎉' }]); // sent again, in case the first was lost
  assert.equal((await join(2, 'Bill')).body.cheers[0].id, got.body.cheers[0].id);
  assert.ok(!got.raw.includes(viewerId(1)), 'nobody learns the ID that would let them speak for someone else');

  clock.now += 11_000;
  assert.deepEqual((await join(2, 'Bill')).body.cheers, []);
});

test('checking in: bad input, a full list, and a battle that is over', async () => {
  const { create, call, clock, store } = setup();
  const { code, startAt, durationMs } = (await create()).body;
  const join = joiner(call, code);
  assert.equal((await join(1, '  ')).body.field, 'name');
  assert.equal((await join(1, 'x'.repeat(41))).body.field, 'name');
  assert.equal((await call('POST events/{code}/crowd', { code, body: { viewer: 'short', name: 'Emily' } })).status, 400);
  assert.equal((await call('POST events/{code}/crowd', { code: 'ZZZZZZ', body: { viewer: viewerId(1), name: 'Emily' } })).status, 404);

  for (let n = 1; n <= 300; n++) await join(n, `Fan ${n}`);
  assert.equal((await join(301, 'Late')).status, 409);
  assert.equal((await join(300, 'Fan 300')).status, 200, 'people already in are not turned away');

  clock.now = startAt + durationMs + 61 * 60_000;
  assert.deepEqual((await join(1, 'Fan 1')).body, { closed: true, people: [], cheers: [], messages: [] });
  assert.deepEqual((await call('GET events/{code}/crowd', { code })).body.people, []);

  // Names of the crowd go long before the battle does.
  clock.now = startAt + durationMs + 2 * DAY;
  for (let i = 0; i < 5; i++) await call('GET config');
  assert.equal((await store.crowd(code)).viewers.length, 0);
  assert.ok(await store.get(code));
});

test('removing a battle erases the crowd, and a crowd that fails leaves the battle alone', async () => {
  const { create, call, store } = setup();
  const { code, hostKey } = (await create()).body;
  await joiner(call, code)(1, 'Emily');
  await call('POST events/{code}/host', { code, body: { action: 'remove' }, headers: { 'x-host-key': hostKey } });
  assert.deepEqual(await store.crowd(code), { viewers: [], messages: [] });
  assert.equal((await joiner(call, code)(1, 'Emily')).status, 410);

  const next = (await create()).body.code;
  store.crowd = async () => { throw new Error('storage is down'); };
  assert.equal((await call('GET events/{code}/crowd', { code: next })).status, 500);
  assert.equal((await call('GET events/{code}/picks', { code: next })).status, 200);
});

test('chat: everyone reads it, in order and once, and late arrivals catch up', async () => {
  const { create, call, clock, store } = setup();
  const { code, hostKey } = (await create()).body;
  const say = (n, name, text, id, since = 0) => call('POST events/{code}/crowd', { code, query: { since: String(since) }, body: { viewer: viewerId(n), name, say: { n: id, text } } });
  assert.equal((await say(1, 'emily', '  Go   me!  ', 1)).status, 200);
  await say(1, 'emily', 'Go me!', 1); // sent twice because the reply was lost
  clock.now += 20_000;
  await say(2, 'Uncle Bill', '<b>Go Wayne</b>', 1);

  const { messages } = (await call('GET events/{code}/crowd', { code })).body;
  assert.deepEqual(messages.map(({ name, text }) => [name, text]), [['Emily', 'Go me!'], ['Uncle Bill', '<b>Go Wayne</b>']]);
  const later = await call('GET events/{code}/crowd', { code, query: { since: String(messages[1].at) } });
  assert.deepEqual(later.body.messages.map(({ name }) => name), ['Uncle Bill']);

  assert.equal((await say(1, 'Emily', '   ', 2)).body.field, 'say');
  assert.equal((await say(1, 'Emily', 'x'.repeat(281), 3)).body.field, 'say');
  for (let i = 10; i < 18; i++) assert.equal((await say(1, 'Emily', 'hi', i)).status, 200);
  assert.equal((await say(1, 'Emily', 'hi', 18)).status, 429);
  assert.equal((await say(2, 'Uncle Bill', 'hi', 18)).status, 200, 'only slows down whoever is flooding');

  await call('POST events/{code}/host', { code, body: { action: 'remove' }, headers: { 'x-host-key': hostKey } });
  assert.deepEqual(await store.crowd(code), { viewers: [], messages: [] });
});
