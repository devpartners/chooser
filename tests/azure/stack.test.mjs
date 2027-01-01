// Run by scripts/test-azure-local.sh, which starts everything this needs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { tableStore } from '../../api/src/store-table.js';

const { SITE, TABLE_PID } = process.env;
const store = tableStore({ connectionString: 'UseDevelopmentStorage=true' });

async function call(path, { body, headers } = {}) {
  const response = await fetch(SITE + path, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* a page or plain text */ }
  return { status: response.status, headers: response.headers, text, json };
}

const battle = { title: 'Patriots tickets', choices: ['Wayne', 'Emily', 'José'], target: 101, durationSeconds: 30, startInSeconds: 3600 };
const passcode = { 'x-passcode': 'go pats' };
let event;

test('health', async () => {
  const live = await call('/api/livez');
  assert.deepEqual([live.status, live.text], [200, 'OK']);
  assert.equal((await call('/api/readyz')).json.status, 'healthy');
});

test('a visit to the home page erases battles that are due, and only those', async () => {
  const row = (code, deleteAfter) => ({ code, title: 'x', startAt: 1, deleteAfter });
  await store.create(row('OVERDUE', Date.now() - 1000));
  await store.create(row('NOTYET', Date.now() + 1e9));
  assert.equal((await call('/api/config')).json.passcodeRequired, true);
  assert.ok(!(await store.get('OVERDUE')));
  assert.ok(await store.get('NOTYET'));
});

test('creating needs the passcode, and managing needs the host key', async () => {
  assert.equal((await call('/api/events', { body: battle })).status, 401);
  const created = await call('/api/events', { body: battle, headers: passcode });
  event = created.json;
  assert.ok(event.code && event.hostKey, created.text);
  assert.deepEqual((await call(`/api/events/${event.code}/picks?from=0`)).json.picks, []);
  assert.equal((await call(`/api/events/${event.code}/host`, { body: { action: 'start' }, headers: { 'x-host-key': 'nope' } })).status, 403);
});

test('watch links carry a preview and the security headers', async () => {
  const page = await call(`/w/${event.code}`);
  assert.equal(page.status, 200);
  assert.match(page.text, /og:title" content="Patriots tickets: watch the battle live"/);
  assert.ok(page.text.includes(`og:url" content="${SITE}/w/${event.code}"`));
  assert.doesNotMatch(page.text, /Emily/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  assert.equal((await call('/preview.png')).headers.get('content-type'), 'image/png');
});

test('check-in, cheers and chat go through the table', async () => {
  const path = `/api/events/${event.code}/crowd`;
  const as = (n, name, extra) => call(path, { body: { viewer: String(n).repeat(32), name, cheers: [], ...extra } });
  await as(1, 'emily', { say: { n: 1, text: 'Go me!' } });
  await as(2, 'Bill', { cheers: [{ n: 5, emoji: '🎉' }] });
  await wait(1200); // the list may be a second old
  const { people, cheers, messages } = (await call(path)).json;
  assert.deepEqual(people.map(({ name }) => name), ['Emily', 'Bill']);
  assert.deepEqual(cheers.map(({ name, emoji }) => [name, emoji]), [['Bill', '🎉']]);
  assert.deepEqual(messages.map(({ name, text }) => [name, text]), [['Emily', 'Go me!']]);
  const saved = await store.crowd(event.code);
  assert.deepEqual([saved.viewers.length, saved.messages.length], [2, 1]);
});

test('a battle runs, and removing it erases everything', async () => {
  const host = { 'x-host-key': event.hostKey };
  assert.equal((await call(`/api/events/${event.code}/host`, { body: { action: 'rename', title: 'Dolphins tickets' }, headers: host })).status, 200);
  assert.match((await call(`/w/${event.code}`)).text, /og:title" content="Dolphins tickets: watch the battle live"/);
  assert.equal((await call(`/api/events/${event.code}/host`, { body: { action: 'start' }, headers: host })).status, 200);
  await wait(13_000);
  const live = (await call(`/api/events/${event.code}/picks?from=0`)).json;
  assert.equal(live.status, 'live');
  assert.ok(live.picks.length > 0);
  assert.equal(live.seed, undefined, 'the seed stays secret until the end');

  assert.equal((await call(`/api/events/${event.code}/host`, { body: { action: 'remove' }, headers: host })).status, 200);
  assert.equal((await call(`/api/events/${event.code}`)).status, 410);
  assert.deepEqual(await store.crowd(event.code), { viewers: [], messages: [] });
});

test('says it is not ready when storage is down', async () => {
  process.kill(Number(TABLE_PID));
  await wait(1000);
  const ready = await call('/api/readyz');
  assert.deepEqual([ready.status, ready.json.status], [503, 'unhealthy']);
});
