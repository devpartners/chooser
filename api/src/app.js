// All API behaviour, independent of the host. Azure Functions (functions/index.js)
// and the local dev server (dev/server.mjs) are thin adapters around handle().
//
// There is no timer, queue or socket behind a live battle. The whole draw is
// fixed by a secret seed at creation, and "what has happened so far" is a pure
// function of (seed, start time, now). Any instance can answer any request, and
// a cold start or restart mid-battle loses nothing.

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { drawPicks, fingerprint, pickTimes } from './shared/draw.js';
import { loadWatchPage, renderWatchPage } from './watch-page.js';

export const LIMITS = {
  minChoices: 2, maxChoices: 50, choiceLength: 40, titleLength: 80,
  minTarget: 3, maxTarget: 10_000, bodyBytes: 20_000,
  durationsSeconds: [30, 60, 120, 180, 300, 600],
  maxDaysAhead: 365,
};

/** Shortest notice before a battle starts, so open pages can catch the countdown. */
const MIN_NOTICE_MS = 10_000;
/** Picks go out this far ahead of time, to ride out slow polls. Never further. */
const LOOKAHEAD_MS = 4_000;
/**
 * The start time is fixed this long before the start, so before any pick goes out.
 * Otherwise a host could make many battles, read each one's opening picks, and move
 * only a promising one to a later date. The extra 2 seconds cover a slow save.
 */
const START_FIXED_MS = LOOKAHEAD_MS + 2_000;
/** Someone joining a huge battle late catches up in several replies, not one enormous one. */
const MAX_PICKS_PER_REPLY = 50_000;
/** Finished draws kept in memory, counted in picks. Anything dropped is simply drawn again. */
const CACHED_PICKS = 2_000_000;

const DAY_MS = 86_400_000;
/** Battles, and the markers left by removed ones, are deleted this long after they end. */
const KEEP_MS = 90 * DAY_MS;
/** The only things a cheer can be, so nobody can send words. Same list as web/js/crowd.js. */
const CHEERS = new Set(['👏', '🎉', '🔥', '😱', '😭']);
const CROWD = {
  max: 300, cheersEach: 10,
  freshMs: 1000, // how old an instance's copy of the list may be
  heartbeatMs: 15_000, awayMs: 40_000, cheerMs: 10_000,
  closesMs: 60 * 60_000, keepMs: DAY_MS, // after the end
  messageLength: 280, maxMessages: 1000, messagesPerReply: 200,
  burst: 8, burstMs: 10_000, // most messages one person can send in that time
};
/** Most rows one clean-up deletes. If there are more, the next request carries on. */
const SWEEP_LIMIT = 100;

// No vowels, so no accidental words. No 0/O, 1/I/L, or 5/S, so it can be read aloud.
const CODE_ALPHABET = 'BCDFGHJKMNPQRTVWXYZ2346789';
const CODE_LENGTH = 6;

class ApiError extends Error {
  constructor(status, code, message, field) {
    super(message);
    Object.assign(this, { status, code, field });
  }
}
/** The result, or undefined if it takes too long. For things a page can do without. */
function within(ms, promise) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
const invalid = (field, message) => new ApiError(400, 'invalid', message, field);

const sha256 = (text) => createHash('sha256').update(text).digest();
const sameSecret = (a, b) => timingSafeEqual(sha256(a), sha256(b));
const newCode = () =>
  Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

export const normaliseCode = (raw) => String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Trim, collapse whitespace, and drop control and text-direction-override characters. */
const cleanText = (raw) =>
  String(raw ?? '').normalize('NFC')
    .replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, ' ')
    .replace(/\s+/gu, ' ').trim();

function readTitle(raw) {
  const title = cleanText(raw);
  if (!title) throw invalid('title', 'Say what they’re playing for.');
  if ([...title].length > LIMITS.titleLength) throw invalid('title', `Keep this to ${LIMITS.titleLength} characters.`);
  return title;
}

function readChoices(raw) {
  if (!Array.isArray(raw)) throw invalid('choices', 'Add at least 2 names.');
  const choices = raw.map(cleanText).filter(Boolean);
  if (choices.length < LIMITS.minChoices) throw invalid('choices', 'Add at least 2 names.');
  if (choices.length > LIMITS.maxChoices) {
    throw invalid('choices', `That's ${choices.length} names. The most a battle can hold is ${LIMITS.maxChoices}.`);
  }
  const long = choices.find((name) => [...name].length > LIMITS.choiceLength);
  if (long) throw invalid('choices', `“${long.slice(0, 20)}…” is too long. Keep names to ${LIMITS.choiceLength} characters.`);
  // A repeated name would quietly get double the chance, so make the host decide.
  const seen = new Set();
  for (const name of choices) {
    const key = name.toLocaleLowerCase('en');
    if (seen.has(key)) throw invalid('choices', `“${name}” is on the list twice. Tell them apart, for example with an initial.`);
    seen.add(key);
  }
  return choices;
}

function readStart(body, now) {
  let startAt;
  if (body.startInSeconds !== undefined) {
    // Relative, so a wrong clock on the host's computer doesn't matter.
    if (!Number.isFinite(body.startInSeconds) || body.startInSeconds < 0) throw invalid('startAt', 'Choose when it starts.');
    startAt = now + body.startInSeconds * 1000;
  } else {
    startAt = typeof body.startAt === 'string' ? Date.parse(body.startAt) : Number.NaN;
    if (Number.isNaN(startAt)) throw invalid('startAt', 'Choose a start date and time.');
    if (startAt < now - 60_000) throw invalid('startAt', 'That time has already passed. Choose a later one.');
  }
  if (startAt > now + LIMITS.maxDaysAhead * DAY_MS) throw invalid('startAt', 'Choose a time within the next year.');
  return Math.round(Math.max(startAt, now + MIN_NOTICE_MS));
}

const statusOf = (event, now) => {
  if (now < event.startAt) return 'scheduled';
  return now < event.startAt + event.durationMs ? 'live' : 'finished';
};

const deleteAfter = (event) => endOf(event) + KEEP_MS;

const endOf = (event) => event.startAt + event.durationMs;
const fold = (name) => name.toLocaleLowerCase('en');

/** Everything a viewer may know right now. The seed only leaves once it's over. */
function publicView(event, now) {
  const status = statusOf(event, now);
  return {
    code: event.code,
    title: event.title,
    choices: event.choices,
    target: event.target,
    startAt: event.startAt,
    durationMs: event.durationMs,
    fingerprint: event.fingerprint,
    status,
    serverNow: now,
    ...(status === 'finished' && { seed: event.seed }),
  };
}

export function createApp({ store, now = Date.now, passcode = '', version = 'unknown', commit = 'unknown', log = console, watchPage = loadWatchPage() }) {
  const drawCache = new Map(); // code -> { draw: Promise<{ picks, times }>, size }

  async function drawPicksAndTimes({ seed, target, durationMs, choices: { length: count } }) {
    const picks = await drawPicks({ seed, count, target });
    return { picks, times: pickTimes({ picks, count, target, durationMs }) };
  }

  /** Caches the promise, so a crowd arriving at once shares one draw. */
  function drawFor(event) {
    const cached = drawCache.get(event.code);
    if (cached) return cached.draw;
    const size = event.choices.length * event.target;
    const draw = drawPicksAndTimes(event);
    drawCache.set(event.code, { draw, size });
    draw.catch(() => drawCache.delete(event.code));
    let held = 0;
    for (const entry of drawCache.values()) held += entry.size;
    for (const [code, entry] of drawCache) {
      if (held <= CACHED_PICKS || code === event.code) break;
      drawCache.delete(code);
      held -= entry.size;
    }
    return draw;
  }

  async function load(rawCode) {
    const code = normaliseCode(rawCode);
    const event = code.length === CODE_LENGTH ? await store.get(code) : null;
    // Past its date is as good as gone, even if the clean-up hasn't got to it yet.
    if (!event || event.deleteAfter <= now()) throw new ApiError(404, 'not_found', 'No battle has that watch code.');
    if (event.removed) throw new ApiError(410, 'removed', 'The host removed this battle.');
    return event;
  }

  async function createEvent({ body, headers }) {
    if (passcode && !sameSecret(String(headers['x-passcode'] ?? ''), passcode)) {
      const message = headers['x-passcode'] ? 'That passcode isn’t right.' : 'Enter the host passcode.';
      throw new ApiError(401, 'passcode', message, 'passcode');
    }
    const at = now();
    const title = readTitle(body.title);
    const choices = readChoices(body.choices);
    const { target, durationSeconds } = body;
    if (!Number.isInteger(target) || target < LIMITS.minTarget || target > LIMITS.maxTarget) {
      throw invalid('target', `Choose a whole number from ${LIMITS.minTarget} to ${LIMITS.maxTarget.toLocaleString('en')}.`);
    }
    if (!LIMITS.durationsSeconds.includes(durationSeconds)) throw invalid('durationSeconds', 'Choose how long it should last.');
    const startAt = readStart(body, at);

    const seed = randomBytes(32).toString('hex');
    const hostKey = randomBytes(24).toString('base64url');
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newCode();
      const event = {
        code, title, choices, target, startAt,
        durationMs: durationSeconds * 1000,
        createdAt: at,
        seed,
        fingerprint: await fingerprint({ code, choices, target, seed }),
        hostKeyHash: sha256(hostKey).toString('hex'),
      };
      event.deleteAfter = deleteAfter(event);
      if (await store.create(event)) return { status: 201, body: { ...publicView(event, at), hostKey } };
    }
    throw new Error('Could not find an unused watch code.');
  }

  async function getEvent({ params }) {
    return { body: publicView(await load(params.code), now()) };
  }

  async function getPicks({ params, query }) {
    const event = await load(params.code);
    const at = now();
    const status = statusOf(event, at);
    const from = Math.max(0, Number.parseInt(query.from ?? '0', 10) || 0);
    const base = { status, serverNow: at, startAt: event.startAt, from };
    if (status === 'scheduled' && at < event.startAt - LOOKAHEAD_MS) return { body: { ...base, picks: [], times: [] } };

    const { picks, times } = await drawFor(event);
    const horizon = at - event.startAt + LOOKAHEAD_MS;
    let end = from;
    const furthest = Math.min(times.length, from + MAX_PICKS_PER_REPLY);
    while (end < furthest && times[end] <= horizon) end++;
    const more = end < times.length && times[end] <= horizon;
    return {
      body: {
        ...base,
        picks: picks.slice(from, end),
        times: times.slice(from, end),
        more,
        ...(status === 'finished' && !more && { seed: event.seed }),
      },
    };
  }

  async function hostAction({ params, headers, body }) {
    const event = await load(params.code);
    const key = String(headers['x-host-key'] ?? '');
    if (!timingSafeEqual(sha256(key), Buffer.from(event.hostKeyHash, 'hex'))) {
      throw new ApiError(403, 'host_key', 'This link can’t manage the battle. Use the host link you got when you set it up.');
    }
    const at = now();

    if (body.action === 'remove') {
      // Keep only the tombstone: names, title and seed are gone for good.
      await store.replace({ code: event.code, removed: true, removedAt: at, deleteAfter: at + KEEP_MS });
      await store.clearCrowd(event.code);
      drawCache.delete(event.code);
      crowds.delete(event.code);
      return { body: { code: event.code, status: 'removed' } };
    }
    if (!['start', 'reschedule', 'rename'].includes(body.action)) throw invalid('action', 'Unknown action.');
    if (statusOf(event, at) !== 'scheduled') throw new ApiError(409, 'started', 'The battle has already started.');
    if (at >= event.startAt - START_FIXED_MS) {
      if (body.action === 'start') return { body: publicView(event, at) }; // It's about to.
      throw new ApiError(409, 'starting', 'It’s about to start, so it can’t be changed now.');
    }

    // The fingerprint doesn't cover the title, so a new one leaves the draw as it was.
    if (body.action === 'rename') event.title = readTitle(body.title);
    else event.startAt = body.action === 'start' ? Math.min(event.startAt, at + MIN_NOTICE_MS) : readStart(body, at);
    event.deleteAfter = deleteAfter(event);
    await store.replace(event);
    return { body: publicView(event, at) };
  }

  // ---- The crowd: who has checked in, their cheers and their chat. One row per
  // viewer and one per message, each written only by one viewer's own page, so
  // nothing is ever fought over.

  const crowds = new Map(); // code -> { at, crowd: Promise<{ viewers: Map, messages: Map }> }

  function crowdOf(code) {
    const cached = crowds.get(code);
    if (cached && now() - cached.at < CROWD.freshMs) return cached.crowd;
    const byId = (list) => new Map(list.map((item) => [item.id, item]));
    const crowd = store.crowd(code).then(({ viewers, messages }) => ({ viewers: byId(viewers), messages: byId(messages) }));
    crowds.delete(code);
    crowds.set(code, { at: now(), crowd });
    crowd.catch(() => crowds.delete(code));
    if (crowds.size > 50) crowds.delete(crowds.keys().next().value);
    return crowd;
  }

  /** Saves a viewer or a message, and shows it on this instance straight away. */
  async function addToCrowd(event, kind, item) {
    const before = await crowdOf(event.code);
    const saved = { ...item, deleteAfter: endOf(event) + CROWD.keepMs };
    await store.addToCrowd(event.code, kind, saved);
    before[kind].set(item.id, saved);
    (await crowdOf(event.code))[kind].set(item.id, saved);
  }

  async function getCrowd({ params, query, viewer }) {
    const event = await load(params.code);
    const at = now();
    if (at > endOf(event) + CROWD.closesMs) return { body: { closed: true, people: [], cheers: [], messages: [] } };
    const crowd = await crowdOf(event.code);
    const viewers = [...crowd.viewers.values()].sort((a, b) => a.joinedAt - b.joinedAt);

    // Someone watching on two screens, or two people using one name, is listed once.
    const people = new Map();
    for (const { name, seenAt } of viewers) {
      const away = at - seenAt > CROWD.awayMs;
      const known = people.get(fold(name));
      if (!known) people.set(fold(name), { name, away });
      else known.away &&= away;
    }
    const cheers = viewers
      .filter(({ id, seenAt }) => id !== viewer && at - seenAt < CROWD.cheerMs)
      .flatMap(({ id, name, cheers: sent }) => sent.map(({ n, emoji }) => ({ id: `${id.slice(0, 12)}-${n}`, name, emoji })));
    // Overlaps with the last reply, in case a message was slow to be stored. Pages drop repeats.
    const since = (Number(query?.since) || 0) - CROWD.burstMs;
    const messages = [...crowd.messages.values()].filter((message) => message.at > since)
      .sort((a, b) => a.at - b.at).slice(-CROWD.messagesPerReply).map(({ id, name, text, at: sentAt }) => ({ id, name, text, at: sentAt }));
    return { body: { people: [...people.values()], cheers, messages, you: viewer?.slice(0, 12) } };
  }

  async function joinCrowd({ params, query, body }) {
    const event = await load(params.code);
    const at = now();
    if (at > endOf(event) + CROWD.closesMs) return getCrowd({ params });
    if (!/^[0-9a-f]{32}$/.test(body.viewer)) throw invalid('viewer', 'Reload the page and try again.');
    const typed = cleanText(body.name);
    if (!typed) throw invalid('name', 'Enter your name.');
    if ([...typed].length > LIMITS.choiceLength) throw invalid('name', `Keep your name to ${LIMITS.choiceLength} characters.`);
    const name = event.choices.find((choice) => fold(choice) === fold(typed)) ?? typed;
    const cheers = (Array.isArray(body.cheers) ? body.cheers : [])
      .filter((cheer) => Number.isSafeInteger(cheer?.n) && CHEERS.has(cheer.emoji))
      .slice(-CROWD.cheersEach).map(({ n, emoji }) => ({ n, emoji }));

    // Other viewers see part of this in cheer IDs, so it must not be the real one.
    const id = sha256(body.viewer).toString('hex').slice(0, 32);
    const { viewers, messages } = await crowdOf(event.code);
    const known = viewers.get(id);
    if (!known && viewers.size >= CROWD.max) throw new ApiError(409, 'full', 'The list is full, but you can still watch.');
    const news = !known || known.name !== name || at - known.seenAt > CROWD.heartbeatMs
      || cheers.some(({ n }) => !known.cheers.some((sent) => sent.n === n));
    if (news) {
      await addToCrowd(event, 'viewers', { id, name, cheers, joinedAt: known?.joinedAt ?? at, seenAt: at });
    }

    if (body.say) {
      const text = cleanText(body.say.text);
      if (!text || !Number.isSafeInteger(body.say.n)) throw invalid('say', 'Type a message first.');
      if ([...text].length > CROWD.messageLength) throw invalid('say', `Keep it to ${CROWD.messageLength} characters.`);
      const message = { id: `${id.slice(0, 12)}-${body.say.n}`, name, text, at };
      if (!messages.has(message.id)) {
        if (messages.size >= CROWD.maxMessages) throw new ApiError(409, 'full', 'This chat is full.');
        const recent = [...messages.values()].filter((sent) => sent.id.startsWith(id.slice(0, 12)) && at - sent.at < CROWD.burstMs);
        if (recent.length >= CROWD.burst) throw new ApiError(429, 'slow_down', 'That’s a lot of messages. Wait a few seconds and send it again.');
        await addToCrowd(event, 'messages', message);
      }
    }
    return getCrowd({ params, query, viewer: id });
  }

  /**
   * Functions in Static Web Apps can't run on a schedule, so opening the home
   * page does the cleaning, at most once a day per instance.
   */
  let nextSweep = 0;
  async function sweep() {
    const at = now();
    if (at < nextSweep) return;
    nextSweep = at + DAY_MS;
    try {
      if (await store.purge(at, SWEEP_LIMIT) === SWEEP_LIMIT) nextSweep = 0;
    } catch (error) {
      nextSweep = at + DAY_MS / 24;
      log.error('Clean-up failed; will try again in an hour:', error?.message ?? error);
    }
  }

  async function getConfig() {
    await within(2000, sweep());
    return { body: { passcodeRequired: Boolean(passcode) } };
  }

  /** /w/CODE is rewritten to here, with the address people see in a header. */
  async function getWatchPage({ headers }) {
    const original = headers['x-ms-original-url'];
    const url = original && URL.canParse(original) ? new URL(original) : null;
    const code = /^\/w\/([^/]+)/.exec(url?.pathname ?? '')?.[1];
    // The page works without this and reports any problem itself, so never hold it up.
    const event = await within(1500, load(code).catch((error) => {
      if (!(error instanceof ApiError)) log.error('Link preview: could not read the battle:', error?.message ?? error);
    }));
    return { headers: watchPage.headers, body: renderWatchPage(watchPage.html, { url, event, status: event && statusOf(event, now()) }) };
  }

  async function readyz() {
    let healthy = true;
    try {
      await store.ping();
    } catch (error) {
      healthy = false;
      log.error('readyz: storage is unreachable:', error?.message ?? error);
    }
    return {
      status: healthy ? 200 : 503,
      body: { status: healthy ? 'healthy' : 'unhealthy', version, commit, timestamp: new Date(now()).toISOString() },
    };
  }

  const routes = {
    'GET livez': () => ({ body: 'OK' }),
    'GET readyz': readyz,
    'GET config': getConfig,
    'GET watch': getWatchPage,
    'POST events': createEvent,
    'GET events/{code}': getEvent,
    'GET events/{code}/picks': getPicks,
    'POST events/{code}/host': hostAction,
    'GET events/{code}/crowd': getCrowd,
    'POST events/{code}/crowd': joinCrowd,
  };

  /** @returns {Promise<{status:number, headers:object, body:string}>} */
  async function handle(routeKey, { params = {}, query = {}, headers = {}, rawBody = '' }) {
    let result;
    try {
      const route = routes[routeKey];
      if (!route) throw new ApiError(404, 'no_route', 'Not found.');
      let body = {};
      if (routeKey.startsWith('POST')) {
        if (rawBody.length > LIMITS.bodyBytes) throw new ApiError(413, 'too_large', 'That’s too much text for one battle.');
        try { body = JSON.parse(rawBody); } catch { /* handled below */ }
        if (!body || typeof body !== 'object' || rawBody === '') throw invalid(undefined, 'Expected a JSON body.');
      }
      result = await route({ params, query, headers, body });
    } catch (error) {
      if (error instanceof ApiError) {
        result = { status: error.status, body: { error: error.code, message: error.message, field: error.field } };
      } else {
        log.error(`${routeKey} failed:`, error);
        result = { status: 500, body: { error: 'server', message: 'Something went wrong on our side. Try again.' } };
      }
    }
    const text = typeof result.body === 'string';
    return {
      status: result.status ?? 200,
      headers: { 'content-type': text ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'cache-control': 'no-store', ...result.headers },
      body: text ? result.body : JSON.stringify(result.body),
    };
  }

  return { handle, routes: Object.keys(routes) };
}
