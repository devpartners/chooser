import assert from 'node:assert/strict';
import test from 'node:test';
import { Race, Commentator, analyse, formatAgo, formatChance, ordinal, parseNames, winChances } from '../../web/js/race.js';
import { drawPicks, pickTimes } from '../../api/src/shared/draw.js';
import { SAMPLE_NAMES, sampleNames } from '../../web/js/sample-names.js';

const run = (picks, count, target) => { const r = new Race(count, target); picks.forEach((p) => r.apply(p)); return r; };

test('how long ago: quiet for a minute, then minutes, hours and days', () => {
  const minute = 60_000; const hour = 60 * minute; const day = 24 * hour;
  const cases = [
    [-5_000, ''], [0, ''], [minute - 1, ''], [minute, '1m ago'], [3.9 * minute, '3m ago'], [hour - 1, '59m ago'],
    [hour, '1h ago'], [day - 1, '23h ago'], [day, '1d ago'], [40 * day, '40d ago'],
  ];
  for (const [ms, text] of cases) assert.equal(formatAgo(ms), text, String(ms));
});

test('sample names: the right number, in order, and everyone gets a turn', () => {
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const names = sampleNames(5);
    assert.equal(names.length, 5);
    assert.deepEqual(names, SAMPLE_NAMES.filter((name) => names.includes(name)));
    for (const name of names) seen.add(name);
  }
  assert.deepEqual([...seen].sort(), [...SAMPLE_NAMES].sort());
});

test('ranking: ties share a rank, and whoever got there first is listed first', () => {
  const race = run([1, 0, 2, 2, 0, 3], 5, 10); // 0:2 1:1 2:2 3:1 4:0
  assert.deepEqual(race.order(), [2, 0, 1, 3, 4]);
  assert.deepEqual(race.ranks(), [1, 3, 1, 3, 5]);
  assert.deepEqual(race.leaders(), [2, 0]);
});

test('ordinals', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 42].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '42nd']);
});

test('analysis of a small battle worked out by hand', () => {
  // 0 leads 2-0, then 1 takes four in a row and wins 4-2.
  const facts = analyse({ picks: [0, 0, 1, 1, 1, 1], count: 2, target: 4 });
  assert.equal(facts.winner, 1);
  assert.equal(facts.leadChanges, 1);
  assert.equal(facts.tookLeadAt, 5);
  assert.deepEqual(facts.winnerWorst, { by: 2, at: 2 });
  assert.deepEqual(facts.longestStreak, { length: 4, who: 1, at: 6 });
  assert.deepEqual(facts.biggestLead, { by: 2, who: 0, at: 2 });
  assert.equal(facts.margin, 2);
});

test('commentary over a real battle: regular, true, and ends with the winner', async () => {
  const names = ['Wayne', 'Emily', 'Priya', 'Marcus', 'Dana'];
  const target = 101; const count = names.length; const durationMs = 120_000;
  const picks = await drawPicks({ seed: 'ab'.repeat(32), count, target });
  const times = pickTimes({ picks, count, target, durationMs });
  const race = new Race(count, target);
  const commentator = new Commentator(names, target);
  const lines = [];
  picks.forEach((p, i) => { race.apply(p); const l = commentator.next(race, times[i]); if (l) lines.push({ ...l, t: times[i] }); });
  assert.equal(lines.at(-1).text, `${names[picks.at(-1)]} wins!`);
  assert.ok(lines.some((l) => l.text.startsWith('Halfway: ')));
  assert.ok(lines.length > 10 && lines.length < 45, `${lines.length} lines`);
  const longest = Math.max(...lines.map((l, i) => l.t - (lines[i - 1]?.t ?? 0)));
  assert.ok(longest < 12_000, `went quiet for ${longest}ms`);
  if (process.env.SHOW) console.log(lines.map((l) => `${(l.t / 1000).toFixed(1)}s ${l.key ? '*' : ' '} ${l.text}`).join('\n'));
});

test('names can be typed one per line or pasted with commas', () => {
  assert.deepEqual(parseNames('Wayne, Emily;Priya'), ['Wayne', 'Emily', 'Priya']);
  assert.deepEqual(parseNames('Smith, Wayne\r\n\n  Jones,  Emily '), ['Smith, Wayne', 'Jones, Emily']);
  assert.deepEqual(parseNames('  \n '), []);
});

test('commentary only says halfway when it is about halfway', () => {
  const names = ['Wayne', 'Emily'];
  const at = (score) => {
    const race = new Race(2, 10_000);
    for (let i = 0; i < score; i++) race.apply(0);
    const commentator = new Commentator(names, 10_000);
    commentator.saidAt = 0;
    return commentator.next(race, 5000).text;
  };
  assert.match(at(5100), /^Halfway: /);
  assert.equal(at(6600), 'Wayne 6,600 and Emily 0.');
});

/** Exact, by working through every possible next pick. Only practical for small battles. */
function exactChances(needs, memo = new Map()) {
  if (needs.includes(0)) return needs.map((need) => (need === 0 ? 1 : 0));
  const key = needs.join();
  if (!memo.has(key)) {
    const sum = new Array(needs.length).fill(0);
    needs.forEach((_, i) => exactChances(needs.map((need, j) => need - (i === j)), memo).forEach((p, j) => { sum[j] += p / needs.length; }));
    memo.set(key, sum);
  }
  return memo.get(key);
}

test('win chances match the exact answer', () => {
  for (const needs of [[1, 1], [1, 15], [2, 3, 4], [1, 5, 9, 9], [30, 41], [12, 10, 25], [100, 80]]) {
    const exact = exactChances(needs);
    winChances({ scores: needs.map((need) => 200 - need), target: 200 }).forEach((p, i) => {
      assert.ok(Math.abs(p - exact[i]) < 0.001 && Math.abs(p / exact[i] - 1) < 0.02, `${needs}: got ${p}, exactly ${exact[i]}`);
    });
  }
});

test('win chances: fair at the start, certain at the end, always add up', () => {
  for (const [count, target] of [[2, 3], [5, 101], [50, 10_000]]) {
    const chances = winChances(new Race(count, target));
    assert.ok(chances.every((p) => Math.abs(p - 1 / count) < 1e-9));
  }
  assert.deepEqual(winChances({ scores: [3, 7], target: 7 }), [0, 1]);
  const mixed = winChances({ scores: [9000, 8990, 4000, 0], target: 10_000 });
  assert.ok(Math.abs(mixed.reduce((a, b) => a + b) - 1) < 1e-9);
  assert.ok(mixed[0] > mixed[1] && mixed[1] > 0.3 && mixed[2] < 1e-9);
});

test('win chances in words', () => {
  assert.deepEqual([1, 0.9999, 0.62, 0.01, 2 ** -15, 1e-9, 0].map(formatChance), ['100%', 'over 99%', '62%', '1%', '1 in 33,000', 'under 1 in a million', '0%']);
});

test('the running story agrees with checking every pick the slow way', async () => {
  for (const [count, target, seed] of [[2, 101, '1'], [5, 101, '2'], [9, 40, '3']]) {
    const picks = await drawPicks({ seed: seed.repeat(64), count, target });
    const race = new Race(count, target);
    let leader = -1; let changes = 0; let biggest = 0; let streak = 0; let longest = 0;
    picks.forEach((pick, i) => {
      race.apply(pick);
      const [top, second] = [...race.scores].sort((a, b) => b - a);
      const who = race.scores.indexOf(top);
      if (top > second && who !== leader) { if (leader !== -1) changes++; leader = who; }
      biggest = Math.max(biggest, top - second);
      streak = pick === picks[i - 1] ? streak + 1 : 1;
      longest = Math.max(longest, streak);
      assert.deepEqual([race.leadChanges, race.biggestLead.by, race.longestStreak.length], [changes, biggest, longest], `pick ${i + 1}`);
    });
    const last = picks.slice(-20);
    const { who, picks: most } = race.hot();
    assert.ok(who.every((i) => last.filter((pick) => pick === i).length === most));
  }
});
