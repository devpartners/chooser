import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const NAMES = ['Wayne', 'Emily', 'Priya', 'Marcus', 'Dana'];

async function createBattle(request, over = {}) {
  const res = await request.post('/api/events', { data: { title: 'Patriots tickets', choices: NAMES, target: 101, durationSeconds: 30, startInSeconds: 10, ...over } });
  expect(res.status()).toBe(201);
  return res.json();
}

/** WCAG 2.2 A and AA, plus axe's best practices, plus no sideways scrolling. */
async function expectAccessible(page, where) {
  // Cheers and messages fade in and out as they drift. Scan them fully shown, not at whatever moment this lands on.
  const holdDrifting = (hold) => page.evaluate((held) => {
    for (const chip of document.querySelectorAll('.cheer')) {
      for (const drift of chip.getAnimations()) {
        if (!held) { drift.play(); continue; }
        drift.pause();
        drift.currentTime = drift.effect.getComputedTiming().endTime / 2;
      }
    }
  }, hold);
  await holdDrifting(true);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
  expect(violations.map((v) => `${where}: ${v.id} – ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
  await holdDrifting(false);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${where} scrolls sideways`).toBeLessThanOrEqual(0);
}

const countdown = (page) => page.getByText('Starts in', { exact: true });

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (error) => { throw error; });
});

test('a whole battle: countdown, live, winner, results, replay', async ({ page, request }) => {
  const event = await createBattle(request);
  const seedLeaks = [];
  page.on('response', async (res) => {
    if (res.url().includes('/api/') && Date.now() < event.startAt + 25_000 && (await res.text().catch(() => '')).includes('"seed"')) seedLeaks.push(res.url());
  });

  await page.goto(`/w/${event.code}`);
  await expect(countdown(page)).toBeVisible();
  for (const name of NAMES) await expect(page.getByRole('listitem').filter({ hasText: name }).first()).toBeVisible();
  await expectAccessible(page, 'waiting');

  await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => Number(await page.locator('.lb-score').first().textContent()), { timeout: 15_000 }).toBeGreaterThan(8);
  await expectAccessible(page, 'live');

  // Pausing freezes this viewer's screen only (WCAG 2.2.2).
  await page.getByRole('button', { name: 'Pause' }).click();
  const frozen = await page.locator('.pane-score').allTextContents();
  await page.waitForTimeout(1500);
  expect(await page.locator('.pane-score').allTextContents()).toEqual(frozen);
  await page.getByRole('button', { name: 'Back to live' }).click();

  const done = page.getByRole('button', { name: 'See the full results' });
  await expect(done).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('.finale-name')).toBeInViewport();
  await expect(page.getByRole('status').filter({ hasText: /wins! Final scores/ })).toHaveCount(1);
  expect(seedLeaks).toEqual([]);
  await done.click();

  const heading = page.getByRole('heading', { level: 1, name: /wins!$/ });
  await expect(heading).toBeFocused();
  await expect(page.getByText('it matches the fingerprint')).toBeVisible();
  await expect(page.getByText('one this browser saw before the battle started')).toBeVisible();
  const winner = (await heading.textContent()).replace(' wins!', '');
  await expect(page.getByRole('row', { name: new RegExp(`1st ${winner} 101`) })).toBeVisible();

  // Next visit goes straight to the results.
  await page.goto(`/w/${event.code}`);
  await expect(page.getByRole('heading', { level: 1, name: `${winner} wins!` })).toBeVisible();
});

test('a finished battle: no spoilers on arrival, then replay and results', async ({ page }) => {
  await page.goto('/demo');
  await expect(page.getByRole('heading', { level: 1, name: /it’s all over$/ })).toBeVisible();
  await expect(page.getByText(/wins/)).toHaveCount(0);
  await expect(page).not.toHaveTitle(/wins/);
  await expectAccessible(page, 'finished, before spoilers');

  await page.getByRole('button', { name: 'Go to the results' }).click();
  const heading = page.getByRole('heading', { level: 1, name: /wins!$/ });
  await expect(heading).toBeFocused();
  const winner = (await heading.textContent()).replace(' wins!', '');
  await expect(page.getByText('This browser didn’t open the battle before it started')).toBeVisible();

  await page.getByText(/^Show all \d+ picks$/).click();
  await expect(page.getByRole('button', { name: 'Show 100 more' })).toBeVisible();
  await page.getByText('Show the race as a table').click();
  await page.getByLabel('Look back at any pick').fill('0');
  await expect(page.getByText('Nobody has been picked yet.')).toBeVisible();
  await expectAccessible(page, 'results');

  await page.getByRole('button', { name: 'Watch the replay' }).click();
  await page.getByLabel('Replay speed').selectOption('4');
  await expect.poll(async () => Number(await page.locator('.lb-score').first().textContent()), { timeout: 10_000 }).toBeGreaterThan(3);
  await expectAccessible(page, 'replay');
  const slider = page.getByLabel('Position in the replay');
  // Paused anywhere, the leaderboard and the panes agree.
  await page.getByRole('button', { name: 'Pause' }).click();
  for (const at of ['57000', '20000', '41000']) {
    await slider.fill(at);
    await expect.poll(() => page.evaluate(() => {
      const numbers = (selector) => [...document.querySelectorAll(selector)].map((el) => Number(el.textContent)).sort((a, b) => b - a).join();
      return numbers('.lb-score') === numbers('.pane-score') && numbers('.lb-score') !== '0,0,0,0,0';
    })).toBe(true);
  }
  await slider.fill('60000');
  await expect(page.locator('.finale-name')).toHaveText(winner);
  await slider.fill('1000');
  await expect(page.locator('.finale')).toHaveCount(0);
});


test('set up a battle, manage it, remove it', async ({ page }) => {
  await page.goto('/');
  await expectAccessible(page, 'home');

  await page.getByRole('button', { name: 'Create the battle' }).click();
  await expect(page.getByLabel('What are they playing for?')).toBeFocused();
  await expect(page.getByLabel('Who’s in?')).toHaveAccessibleDescription(/Add at least 2 names/);
  await expectAccessible(page, 'home with errors');

  await page.getByLabel('What are they playing for?').fill('Patriots tickets');
  await page.getByLabel('Who’s in?').fill('Wayne\nEmily\nwayne');
  await page.getByRole('button', { name: 'Create the battle' }).click();
  await expect(page.getByLabel('Who’s in?')).toBeFocused();
  await expect(page.locator('#choices-error')).toHaveText(/“wayne” is on the list twice/);
  await page.getByLabel('Who’s in?').fill('Wayne, Emily, <img src=x onerror=alert(1)>');
  await expect(page.locator('#choices-error')).toBeEmpty();
  await page.getByLabel('At a set date and time').check();
  await expect(page.getByLabel('Date and time', { exact: true })).not.toHaveValue('');
  await page.getByRole('button', { name: 'Create the battle' }).click();

  await page.waitForURL(/\/host#/);
  await expect(page.getByRole('heading', { level: 1, name: 'Patriots tickets' })).toBeVisible();
  await expect(page.getByText('<img src=x onerror=alert(1)>')).toBeVisible();
  await expectAccessible(page, 'host');
  const watch = await page.getByRole('link', { name: /\/w\// }).getAttribute('href');

  await page.getByRole('button', { name: 'Start in 10 seconds' }).click();
  await expect(page.getByText(/^Starts in 0:\d\d$/)).toBeVisible();

  await page.goto('/');
  await page.getByRole('link', { name: 'Patriots tickets' }).click();
  await page.getByRole('button', { name: 'Remove battle' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectAccessible(page, 'remove dialog');
  await page.getByRole('dialog').getByRole('button', { name: 'Remove battle' }).click();
  await expect(page.getByRole('heading', { name: 'Battle removed' })).toBeVisible();
  await page.goto(watch);
  await expect(page.getByRole('heading', { name: 'This battle was removed' })).toBeVisible();
  await expectAccessible(page, 'removed');
});

test('a practice round runs to a winner without creating anything', async ({ page }) => {
  let created = 0;
  page.on('request', (r) => { if (r.method() === 'POST') created++; });
  await page.goto('/');
  await page.getByLabel('Who’s in?').fill('Wayne\nEmily\nPriya');
  await page.getByRole('button', { name: 'Run a practice round' }).click();
  await expect(page.locator('.finale-name')).toHaveText(/Wayne|Emily|Priya/, { timeout: 30_000 });
  await expectAccessible(page, 'practice winner');
  await expect(page.getByRole('button', { name: 'Run another practice round' })).toBeVisible();
  expect(created).toBe(0);
});

test('the sample names all fit, with every score clear of the ring around the latest pick', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Run a practice round' }).click();
  await expect(page.locator('.pane-rank').last()).toHaveText(/\d/, { timeout: 15_000 });
  const RING = 5;
  const covered = await page.evaluate((ring) => [...document.querySelectorAll('.pane')].filter((pane) => {
    const box = pane.getBoundingClientRect();
    return pane.querySelector('.pane-score').getBoundingClientRect().top < box.top + ring
      || pane.querySelector('.pane-rank').getBoundingClientRect().bottom > box.bottom - ring;
  }).map((pane) => pane.textContent), RING);
  expect(covered).toEqual([]);
  await expect(page.locator('.pane')).toHaveCount(8);
});

test('watch codes: typed loosely, or wrong', async ({ page, request }) => {
  const { code } = await createBattle(request, { startInSeconds: 3600 });
  await page.goto('/');
  await page.getByLabel('Watch code').fill('nope');
  await page.getByRole('button', { name: 'Watch', exact: true }).click();
  await expect(page.getByLabel('Watch code')).toHaveAccessibleDescription(/6 letters and numbers/);
  await page.getByLabel('Watch code').fill(`${code.slice(0, 3).toLowerCase()}-${code.slice(3)}`);
  await page.getByLabel('Watch code').press('Enter');
  await page.waitForURL(`/w/${code}`);
  await expect(countdown(page)).toBeVisible();
  await page.goto('/w/ZZZZZZ');
  await expect(page.getByRole('heading', { name: 'No battle has that code' })).toBeVisible();
  await page.goto('/how-it-works');
  await expectAccessible(page, 'how it works');
});

async function checkIn(page, choice, typed) {
  await page.getByRole('button', { name: /^Check in(?! to chat)/ }).click();
  await page.getByLabel('Who are you?').selectOption(choice);
  if (typed) await page.getByLabel('Your name').fill(typed);
  await page.getByRole('dialog').getByRole('button', { name: 'Check in' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
}

test('checking in and cheering: everyone sees who is here and who cheered', async ({ browser, page, request, baseURL }, info) => {
  const event = await createBattle(request, { startInSeconds: 25 });
  const second = await browser.newContext({ ...info.project.use, baseURL });
  const other = await second.newPage();
  other.on('pageerror', (error) => { throw error; });
  await Promise.all([page.goto(`/w/${event.code}`), other.goto(`/w/${event.code}`)]);

  // An empty form says what's missing.
  await page.getByRole('button', { name: 'Check in', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Check in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Choose your name' })).toBeVisible();
  await expectAccessible(page, 'check-in dialog');
  await page.keyboard.press('Escape');

  await checkIn(page, 'Emily');
  await checkIn(other, 'Someone else', 'Uncle Bill');
  for (const p of [page, other]) {
    await expect(p.locator('.here')).toHaveText('Emily, Uncle Bill', { timeout: 10_000 });
    await expect(p.getByRole('button', { name: '2 here' })).toBeVisible();
  }
  await expectAccessible(page, 'checked in');

  // Every kind of cheer arrives, with the sender's name.
  for (const [label, emoji] of [['Clap', '👏'], ['Celebrate', '🎉'], ['On fire', '🔥'], ['Shocked', '😱'], ['In tears', '😭']]) {
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: label }).click();
    if (emoji === '👏') await expect(page.locator('.cheer').first()).toContainText('Emily');
  }
  await other.getByRole('button', { name: '2 here' }).click();
  for (const emoji of ['👏', '🎉', '🔥', '😱', '😭']) await expect(other.getByText('Latest cheers:')).toContainText(`Emily ${emoji}`, { timeout: 10_000 });
  await other.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  // Still checked in after a reload, and the host can see them.
  await page.reload();
  await expect(page.getByRole('button', { name: '2 here' })).toBeVisible();
  await page.goto(`/host#${event.code}.${event.hostKey}`);
  await expect(page.getByText('Emily, Uncle Bill')).toBeVisible();
  await expect(page.getByText('Not here yet: Wayne, Priya, Marcus, Dana')).toBeVisible();
  await expectAccessible(page, 'host page with a crowd');

  // Cheers carry on into the battle.
  await expect(other.getByRole('heading', { name: 'Leaderboard' })).toBeVisible({ timeout: 30_000 });
  await other.getByRole('button', { name: 'Celebrate' }).click();
  await expect(other.locator('.cheer')).toContainText('Uncle Bill');
  await second.close();
});

test('chat: messages reach everyone, with names, and float over the board', async ({ browser, page, request, baseURL, isMobile }, info) => {
  const event = await createBattle(request, { startInSeconds: 20 });
  const second = await browser.newContext({ ...info.project.use, baseURL });
  const other = await second.newPage();
  other.on('pageerror', (error) => { throw error; });
  await Promise.all([page.goto(`/w/${event.code}`), other.goto(`/w/${event.code}`)]);
  const log = (p) => p.getByRole('log', { name: 'Messages' });

  // You need a name to talk, and the button takes you there.
  await page.getByRole('button', { name: 'Check in to chat' }).click();
  await page.getByLabel('Who are you?').selectOption('Emily');
  await page.getByRole('dialog').getByRole('button', { name: 'Check in' }).click();
  await page.getByLabel('Message', { exact: true }).fill('Good luck <b>everyone</b>!');
  await page.getByLabel('Message', { exact: true }).press('Enter');
  await expect(log(page)).toContainText('Emily: Good luck <b>everyone</b>!');
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Message', { exact: true })).toBeFocused();

  // It reaches someone who hasn't checked in, in the panel and over the board.
  await expect(log(other)).toContainText('Emily: Good luck', { timeout: 10_000 });
  await expect(other.locator('.said')).toContainText('Emily: Good luck');
  await expectAccessible(page, 'chat');

  // A half-typed message survives the start of the battle.
  await page.getByLabel('Message', { exact: true }).fill('Come on');
  await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('Come on');
  await expect(page.getByLabel('Message', { exact: true })).toBeFocused();
  if (!isMobile) {
    // The panel can be put away, and counts what you miss.
    await expect(page.getByRole('region', { name: 'Chance of winning' })).toBeVisible();
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    await expect(log(page)).toBeHidden();
    await expect(page.getByRole('region', { name: 'How it’s going' })).toBeVisible();
    await checkIn(other, 'Wayne');
    await other.getByLabel('Message', { exact: true }).fill('I am winning');
    await other.getByRole('button', { name: 'Send' }).click();
    await page.getByRole('button', { name: 'Chat (1 new)' }).click({ timeout: 10_000 });
    await expect(log(page)).toContainText('Wayne: I am winning');
    const spill = await page.evaluate(() => document.querySelector('.chat').getBoundingClientRect().bottom - document.querySelector('.side').getBoundingClientRect().bottom);
    expect(spill).toBeLessThanOrEqual(1);
  }
  await expectAccessible(page, 'chat during a battle');

  // If it can't be sent, it says so and keeps what was typed.
  await page.route('**/crowd?*', (route) => route.abort());
  await page.getByLabel('Message', { exact: true }).fill('Hello?');
  await page.getByLabel('Message', { exact: true }).press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Not sent.' })).toBeVisible();
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('Hello?');
  await second.close();
});

test('chat: older messages say how long ago they were sent, and keep up', async ({ page, request }) => {
  const event = await createBattle(request, { startInSeconds: 600 });
  const now = Date.now();
  const old = [['Dana', 26 * 3600, '1d ago'], ['Bill', 2.5 * 3600, '2h ago'], ['Emily', 200, '3m ago']];
  // Long enough to fill the panel, in many lengths, so some wrap when their label appears.
  const recent = Array.from({ length: 30 }, (_, i) => ['Wayne', 50, 'blah '.repeat(i + 1).trim()]);
  const messages = [...old.map(([name, age]) => [name, age, 'Hello']), ...recent].map(([name, age, text], i) => ({ id: `m-${i}`, name, text, at: now - age * 1000 }));
  await page.route('**/crowd?*', (route) => route.fulfill({ json: { people: [], cheers: [], messages } }));
  await page.goto(`/w/${event.code}`);

  const log = page.getByRole('log', { name: 'Messages' });
  for (const [name, , label] of old) await expect(log.locator('p', { hasText: `${name}: ` })).toHaveText(`${name}: Hello ${label}`);
  const newest = log.locator('p').last().locator('time');
  await expect(newest).toBeEmpty();
  await expect(newest).toHaveAttribute('title', /\d:\d\d/);
  await expect(log).toHaveAttribute('aria-live', 'polite');
  await expect(newest).toHaveAttribute('aria-live', 'off');

  await expect(newest).toHaveText('1m ago', { timeout: 20_000 });
  const below = await log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  expect(below, 'the newest message is still in view').toBeLessThanOrEqual(1);
  await expectAccessible(page, 'chat with times');
});

test('chat: new labels never pull someone away from what they scrolled back to read', async ({ page, request }) => {
  const event = await createBattle(request, { startInSeconds: 600 });
  const now = Date.now();
  const messages = Array.from({ length: 30 }, (_, i) => ({ id: `m-${i}`, name: 'Wayne', text: 'blah '.repeat(i + 1).trim(), at: now - 45_000 }));
  await page.route('**/crowd?*', (route) => route.fulfill({ json: { people: [], cheers: [], messages } }));
  await page.goto(`/w/${event.code}`);
  const log = page.getByRole('log', { name: 'Messages' });
  const oldest = log.locator('p').first();
  await expect(log.locator('p')).toHaveCount(30);
  await log.evaluate((el) => { el.scrollIntoView({ block: 'center' }); el.scrollTop = 0; });
  await expect(oldest.locator('time')).toBeEmpty();

  await expect(oldest.locator('time')).toHaveText('1m ago', { timeout: 25_000 });
  expect(await log.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(oldest).toBeInViewport();
});

test('with less motion, a cheer sits still; and a broken crowd never stops the battle', async ({ page, request }) => {
  const event = await createBattle(request);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/w/${event.code}`);
  await checkIn(page, 'Emily');
  await page.getByRole('button', { name: 'Celebrate' }).click();
  const cheer = page.locator('.cheer');
  await expect(cheer).toHaveCount(1);
  const before = await cheer.boundingBox();
  await page.waitForTimeout(600);
  expect(await cheer.boundingBox()).toEqual(before);

  await page.route('**/crowd?*', (route) => route.abort());
  await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => Number(await page.locator('.lb-score').first().textContent()), { timeout: 15_000 }).toBeGreaterThan(8);
  await expect(page.getByText('Lost the connection')).toBeHidden();
});

test('watch links carry a preview that points at a real picture', async ({ request, baseURL }) => {
  const { code } = await createBattle(request, { startInSeconds: 3600 });
  const html = await (await request.get(`/w/${code}`)).text();
  expect(html).toContain('content="Patriots tickets: watch the battle live"');
  const image = /property="og:image" content="([^"]+)"/.exec(html)[1];
  expect(image).toBe(`${baseURL}/preview.png`);
  const picture = await request.get(image);
  expect(picture.headers()['content-type']).toBe('image/png');
  expect((await picture.body()).length).toBeLessThan(300_000); // WhatsApp ignores bigger ones
  expect((await request.head(`/w/${code}`)).status()).toBe(200);
});

test('a sample photo sits beside its name, and never beside a name someone typed', async ({ page }) => {
  // A plain square stands in for the photo, which is only added on deploy.
  const square = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="red"/></svg>')}`;
  await page.route('**/js/sample-names.js', (route) => route.fulfill({ contentType: 'text/javascript', body: "export const sampleNames = () => ['William', 'Monica', 'Pumpkin', 'Danny', 'Sharon', 'Billy', 'Kevin', 'Honey'];" }));
  await page.route('**/js/sample-photos.js', (route) => route.fulfill({ contentType: 'text/javascript', body: `export const SAMPLE_PHOTOS = { Billy: ${JSON.stringify(square)} };` }));
  await page.goto('/');
  const photo = page.locator('.pane img');
  await expect(photo).toHaveCount(1);
  await expect(page.locator('.pane').filter({ has: page.locator('img') })).toContainText('Billy');
  await page.getByRole('button', { name: 'Run a practice round' }).click();
  await expect(page.locator('.pane-rank').last()).toHaveText(/\d/, { timeout: 15_000 });
  await expect.poll(() => photo.evaluate((img) => {
    const [own, pane, score] = [img, img.closest('.pane'), img.closest('.pane').querySelector('.pane-meta')].map((el) => el.getBoundingClientRect());
    const lane = img.closest('.panes').dataset.shape === 'lane';
    return own.width > 20 && own.top >= pane.top && own.bottom <= pane.bottom && own.right <= (lane ? score.left : pane.right);
  })).toBe(true);
  await expectAccessible(page, 'practice board with a photo');

  await page.getByLabel('Who’s in?').fill('Billy\nWayne');
  await expect(page.locator('.pane')).toHaveCount(2);
  await expect(photo).toHaveCount(0);
});

test('the host page never shows a stray "false", before or after the start', async ({ page, request }) => {
  const battle = await createBattle(request, { startInSeconds: 10 });
  await page.goto(`/host#${battle.code}.${battle.hostKey}`);
  const here = page.locator('.facts dt', { hasText: 'Who’s here' }).locator('+ dd');
  await expect(here).toHaveText('Nobody has checked in yet');
  await expect(page.locator('#main')).not.toContainText(/false|undefined|null/);
  await expect(page.getByText('Change the timing')).toBeVisible();

  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Same link, now with the results')).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 40_000 });
  await expect(page.getByText('Change the timing')).toHaveCount(0);
  await expect(page.locator('#main')).not.toContainText(/false|undefined|null/);
});

test('every footer links to the source code', async ({ page }) => {
  for (const path of ['/', '/how-it-works', '/host', '/404.html']) {
    await page.goto(path);
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Open source on GitHub' }), path).toHaveAttribute('href', 'https://github.com/devpartners/chooser');
  }
});

test('the home page has a preview of its own, and so does every battle', async ({ request, baseURL }) => {
  const preview = async (path) => {
    const html = await (await request.get(path)).text();
    return Object.fromEntries([...html.matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)">/g)].map(([, name, content]) => [name, content]));
  };
  const site = 'https://chooser.famantics.com';
  const home = await preview('/');
  expect(home).toMatchObject({ 'og:site_name': 'Chooser', 'og:title': 'Let the names battle it out', 'og:url': `${site}/`, 'og:image': `${site}/preview.png` });

  const [tickets, dishes] = await Promise.all(['Patriots tickets', 'Who does the dishes'].map((title) => createBattle(request, { title, startInSeconds: 3600 })));
  const [one, two] = await Promise.all([tickets, dishes].map(({ code }) => preview(`/w/${code}`)));
  expect(one).toMatchObject({ 'og:title': 'Patriots tickets: watch the battle live', 'og:url': `${baseURL}/w/${tickets.code}` });
  expect(two).toMatchObject({ 'og:title': 'Who does the dishes: watch the battle live', 'og:url': `${baseURL}/w/${dishes.code}` });
  // The same kinds of tag everywhere, so a link looks alike wherever it points.
  expect(Object.keys(home).sort()).toEqual(Object.keys(one).sort());
});

test('a viewer who is already waiting sees the host start early', async ({ page, request }) => {
  const event = await createBattle(request, { startInSeconds: 600 });
  await page.goto(`/w/${event.code}`);
  await expect(countdown(page)).toBeVisible();
  await request.post(`/api/events/${event.code}/host`, { headers: { 'x-host-key': event.hostKey }, data: { action: 'start' } });
  await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible({ timeout: 20_000 });
});

test('the host changes the title, and people already waiting see it', async ({ browser, page, request, baseURL }, info) => {
  const event = await createBattle(request, { startInSeconds: 600 });
  const other = await browser.newContext({ ...info.project.use, baseURL });
  const viewer = await other.newPage();
  await viewer.goto(`/w/${event.code}`);
  await expect(viewer.getByRole('heading', { level: 1, name: 'Patriots tickets' })).toBeVisible();

  await page.goto(`/host#${event.code}.${event.hostKey}`);
  const field = page.getByLabel('What are they playing for?');
  await expect(field).toHaveValue('Patriots tickets');
  await field.fill('  ');
  await page.getByRole('button', { name: 'Save new title' }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(/Say what they’re playing for/);
  await expectAccessible(page, 'host with a title error');

  // As long as a title can be, to be sure it fits.
  const title = 'Patriots tickets week 18 vs. Dolphins, '.padEnd(80, 'section 112, row 9, ').trim();
  await field.fill(title);
  await expect(page.locator('#new-title-error')).toBeEmpty();
  await expect(field).not.toHaveAttribute('aria-invalid');
  await page.getByRole('button', { name: 'Save new title' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(page).toHaveTitle(`Hosting: ${title}`);
  await expectAccessible(page, 'host with a new title');

  await expect(viewer.getByRole('heading', { level: 1 })).toHaveText(title, { timeout: 10_000 });
  await expect(viewer).toHaveTitle(`${title}: battle`);
  await expect(viewer.getByRole('status').filter({ hasText: 'The title is now' })).toBeAttached();
  await expectAccessible(viewer, 'waiting, with a new title');

  await page.goto('/');
  await expect(page.getByRole('link', { name: title })).toBeVisible();

  // The winner's screen names the new prize too.
  await request.post(`/api/events/${event.code}/host`, { headers: { 'x-host-key': event.hostKey }, data: { action: 'start' } });
  await expect(viewer.locator('.finale-note')).toContainText(title, { timeout: 60_000 });
  await other.close();
});

test('dropping offline mid-battle recovers and still reaches the winner', async ({ page, request, context }) => {
  const event = await createBattle(request);
  await page.goto(`/w/${event.code}`);
  await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible({ timeout: 15_000 });
  await context.setOffline(true);
  await expect(page.getByText('Lost the connection')).toBeVisible({ timeout: 10_000 });
  await context.setOffline(false);
  await expect(page.getByText('Lost the connection')).toBeHidden({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'See the full results' })).toBeVisible({ timeout: 45_000 });
});

test('with reduced motion, names stay put and scores update in steps', async ({ browser, request, baseURL }, info) => {
  const event = await createBattle(request);
  const context = await browser.newContext({ ...info.project.use, baseURL, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(`/w/${event.code}`);
  await expect(page.getByRole('button', { name: 'Less motion' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible({ timeout: 15_000 });
  const moved = await page.evaluate(async () => {
    let animations = 0; let changes = 0;
    const seen = new MutationObserver(() => { changes++; });
    seen.observe(document.querySelector('.panes'), { subtree: true, childList: true, characterData: true });
    for (let i = 0; i < 40; i++) { animations += document.getAnimations().length; await new Promise((r) => { setTimeout(r, 100); }); }
    return { animations, changes };
  });
  expect(moved.animations).toBe(0);
  expect(moved.changes).toBeGreaterThan(0);
  expect(moved.changes).toBeLessThanOrEqual(6);
  await context.close();
});

test('a handful of names get full-width lanes and huge lettering', async ({ page, request, isMobile }) => {
  const event = await createBattle(request, { startInSeconds: 3600 });
  await page.goto(`/w/${event.code}`);
  await expect(countdown(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('.panes')).toHaveAttribute('data-shape', 'lane');
  const sizes = await page.locator('.pane-name').evaluateAll((names) => names.map((n) => Number.parseFloat(getComputedStyle(n).fontSize)));
  expect(Math.min(...sizes)).toBeGreaterThan(isMobile ? 36 : 90);
});

test('live stats fill spare room, add up, and match the results', async ({ page, isMobile }) => {
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Watch the replay' }).click();
  const chances = page.getByRole('region', { name: 'Chance of winning' });
  const story = page.getByRole('region', { name: 'How it’s going' });
  await expect(chances).toBeVisible();
  await expect(story).toBeVisible();
  if (!isMobile) {
    const bottom = await story.evaluate((el) => el.getBoundingClientRect().bottom - document.querySelector('.side').getBoundingClientRect().bottom);
    expect(bottom).toBeLessThanOrEqual(0);
  }

  await page.getByRole('button', { name: 'Pause' }).click();
  const slider = page.getByLabel('Position in the replay');
  await slider.fill('20000');
  await expect(chances.getByRole('listitem')).toHaveCount(5);
  await expect.poll(async () => {
    const all = await chances.locator('.chance').allTextContents();
    return all.every((text) => /^\d+%$/.test(text)) && Math.abs(all.reduce((sum, text) => sum + parseInt(text, 10), 0) - 100) <= 3;
  }).toBe(true);
  await expectAccessible(page, 'replay with stats');

  await slider.fill('60000');
  await expect(chances.locator('.chance').filter({ hasText: '100%' })).toHaveCount(1);
  const changes = await story.locator('dd').nth(2).textContent();
  const streak = (await story.locator('dd').nth(0).textContent()).match(/, (\d+) in a row/)[1];
  await page.getByRole('button', { name: 'Results' }).click();
  await expect(page.getByText(`The longest run was ${streak} in a row`)).toBeVisible();
  await expect(page.getByText(changes === '1' ? 'changed hands once' : changes === '0' ? 'led from start to finish' : `changed hands ${changes} times`)).toBeVisible();
});

test('a replay at 10× speed is quick, and its commentary can still be read', async ({ page }) => {
  await page.goto('/demo');
  await page.getByRole('button', { name: 'Watch the replay' }).click();
  await expect(page.locator('.call')).toBeVisible();
  await page.evaluate(() => {
    window.lines = [];
    new MutationObserver(() => window.lines.push({ at: performance.now(), text: document.querySelector('.call').textContent }))
      .observe(document.querySelector('.call'), { childList: true, characterData: true, subtree: true });
  });
  await page.getByLabel('Replay speed').selectOption('10× speed');
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible({ timeout: 15_000 });
  const lines = await page.evaluate(() => window.lines);
  expect(lines.at(-1).text).toMatch(/ wins!$/);
  // Only the run-in and the winner may cut a line short.
  const calm = lines.filter(({ text }) => !/ wins!$| needs? | need /.test(text));
  calm.slice(1).forEach(({ at }, i) => expect(at - calm[i].at).toBeGreaterThan(3000));
});

test('every name is set in the same size, whatever its length', async ({ page, request }) => {
  for (const choices of [['Wayne Jr', 'Emily'], ['Jo', 'Christopher', 'Emily', 'Maximiliana van der Berg'], [...NAMES, 'Bartholomew Featherstonehaugh III']]) {
    const event = await createBattle(request, { choices, startInSeconds: 3600 });
    await page.goto(`/w/${event.code}`);
    await expect(countdown(page)).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect.poll(() => page.locator('.pane-name').evaluateAll((names) => new Set(names.map((n) => {
      const { fontSize, fontStretch } = getComputedStyle(n);
      return `${fontSize} ${fontStretch}`;
    })).size)).toBe(1);
    // And none of them is cut off.
    const cut = await page.locator('.pane-name').evaluateAll((names) => names.filter((n) => n.scrollWidth > n.parentElement.clientWidth + 1 || n.scrollHeight > n.clientHeight * 1.25).map((n) => n.textContent));
    expect(cut).toEqual([]);
    // Long names wrap between words, never inside one.
    const split = await page.locator('.pane-name').evaluateAll((names) => names.flatMap((n) => {
      const text = n.firstChild; const range = document.createRange();
      return [...text.data.matchAll(/\S+/g)].filter((word) => {
        range.setStart(text, word.index); range.setEnd(text, word.index + word[0].length);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
      }).map((word) => word[0]);
    }));
    expect(split).toEqual([]);
  }
});

test('the set-up form takes up to 10,000 picks', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Who’s in?').fill('Wayne\nEmily');
  const target = page.getByLabel('Picks needed to win');
  const length = page.getByLabel('How long should it last?');
  const estimate = page.locator('#estimate');
  const before = (await length.boundingBox()).height;

  await target.fill('10001');
  await target.blur();
  await expect(page.getByText('Enter a whole number from 3 to 10,000.')).toBeVisible();
  await expect(estimate).toBeHidden();
  expect((await length.boundingBox()).height).toBe(before);

  await target.fill('10,000');
  await expect(page.getByText('Enter a whole number from 3 to 10,000.')).toBeHidden();
  await expect(estimate).toContainText('About 20,000 picks');
});

test('the biggest battle there can be: 50 names, first to 10,000', async ({ page, request }) => {
  const choices = Array.from({ length: 50 }, (_, i) => `Player ${i + 1}`);
  const event = await createBattle(request, { choices, target: 10_000 });
  await page.goto(`/w/${event.code}`);
  const done = page.getByRole('button', { name: 'See the full results' });
  await expect(done).toBeVisible({ timeout: 60_000 });
  await done.click();
  await expect(page.getByText('it matches the fingerprint.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('cell', { name: '10,000' }).first()).toBeVisible();
  await expectAccessible(page, 'huge results');
});

for (const count of [2, 13, 24, 50]) {
  test(`${count} names: every pane is on the board, and nothing covers the controls`, async ({ page, request }) => {
    const choices = Array.from({ length: count }, (_, i) => (i === 1 ? 'Bartholomew Featherstonehaugh-Cholmond' : `Player ${i + 1}`));
    const event = await createBattle(request, { choices, startInSeconds: 3600 });
    await page.goto(`/w/${event.code}`);
    await expect(countdown(page)).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    const layout = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const board = box(document.querySelector('.board'));
      return {
        outside: [...document.querySelectorAll('.pane')].filter((p) => { const r = box(p); return r.bottom > board.bottom + 1 || r.right > board.right + 1 || r.height < 44; }).length,
        clipped: [...document.querySelectorAll('.pane-name')].filter((n) => n.scrollWidth > n.closest('.pane-namebox').clientWidth + 1).map((n) => n.textContent),
        gap: box(document.querySelector('.controls')).top - board.bottom,
        boardTall: board.height / innerHeight,
      };
    });
    expect(layout.outside).toBe(0);
    expect(layout.clipped).toEqual([]);
    expect(layout.gap).toBeGreaterThanOrEqual(0);
    expect(layout.boardTall).toBeLessThan(count > 24 ? 1.5 : 1);
    await expectAccessible(page, `${count} names`);
  });
}
