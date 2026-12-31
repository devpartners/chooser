import assert from 'node:assert/strict';
import test from 'node:test';
import { drawPicks, fingerprint, pickTimes } from '../../api/src/shared/draw.js';

const seedOf = (n) => n.toString(16).padStart(64, '0');
const tally = (picks, count) => picks.reduce((t, p) => (t[p]++, t), new Array(count).fill(0));

test('same seed, same battle; different seed, different battle', async () => {
  const args = { count: 5, target: 101 };
  const a = await drawPicks({ ...args, seed: seedOf(1) });
  assert.deepEqual(a, await drawPicks({ ...args, seed: seedOf(1) }));
  assert.notDeepEqual(a, await drawPicks({ ...args, seed: seedOf(2) }));
});

test('ends the moment somebody reaches the target, and not before', async () => {
  for (const [count, target] of [[2, 3], [5, 101], [50, 40]]) {
    const picks = await drawPicks({ seed: seedOf(count), count, target });
    const scores = tally(picks, count);
    assert.equal(scores[picks.at(-1)], target);
    assert.equal(scores.filter((s) => s >= target).length, 1);
  }
});

test('the published algorithm does not drift (old battles must still verify)', async () => {
  const picks = await drawPicks({ seed: seedOf(7), count: 3, target: 4 });
  // Recomputed here from the written description, using node:crypto instead.
  const { createHmac, createHash } = await import('node:crypto');
  const block = createHmac('sha256', Buffer.from(seedOf(7), 'hex')).update('block:0').digest();
  const expected = [];
  for (let i = 0; i < 32; i += 4) expected.push(block.readUInt32BE(i) % 3);
  assert.deepEqual(picks.slice(0, 8), expected.slice(0, picks.length));

  const parts = { code: 'KTR4WX', choices: ['Wayne', 'Emily'], target: 101, seed: seedOf(7) };
  const text = JSON.stringify(['choose-randomly/1', 'KTR4WX', ['Wayne', 'Emily'], 101, seedOf(7)]);
  assert.equal(await fingerprint(parts), createHash('sha256').update(text).digest('hex'));
});

test('every name has the same chance of winning', async () => {
  // Fixed seeds, so this never flakes. Chi-squared, 4 degrees of freedom:
  // 18.5 is the 0.1% critical value.
  const count = 5; const battles = 2000;
  const wins = new Array(count).fill(0);
  await Promise.all(Array.from({ length: battles }, async (_, i) => {
    wins[(await drawPicks({ seed: seedOf(i + 1), count, target: 11 })).at(-1)]++;
  }));
  const expected = battles / count;
  const chi = wins.reduce((sum, w) => sum + (w - expected) ** 2 / expected, 0);
  assert.ok(chi < 18.5, `chi-squared ${chi.toFixed(1)}, wins ${wins}`);
});

test('pacing: in order, ends exactly on time, slows down for the finish', async () => {
  const count = 5; const target = 101; const durationMs = 120_000;
  const picks = await drawPicks({ seed: seedOf(3), count, target });
  const times = pickTimes({ picks, count, target, durationMs });
  assert.equal(times.length, picks.length);
  assert.equal(times.at(-1), durationMs);
  assert.ok(times.every((t, i) => i === 0 || t >= times[i - 1]));
  const middle = picks.length >> 1;
  const lastGap = times.at(-1) - times.at(-2);
  assert.ok(lastGap > 4 * (times[middle + 1] - times[middle]), `last gap ${lastGap}`);
});

test('pacing: the last picks can be followed, however many names or picks there are', async () => {
  for (const [count, target, durationMs] of [[2, 101, 30_000], [50, 101, 120_000], [2, 10_000, 180_000], [50, 10_000, 120_000]]) {
    const picks = await drawPicks({ seed: seedOf(4), count, target });
    const times = pickTimes({ picks, count, target, durationMs });
    const label = `${count} names to ${target}`;
    assert.equal(times.at(-1), durationMs, label);
    assert.ok(times.every((t, i) => i === 0 || t >= times[i - 1]), label);
    const last = times.slice(-6).map((t, i, all) => t - all[i - 1]).slice(1);
    assert.ok(last.every((gap) => gap >= 400 && gap <= 2600), `${label}: ${last}`);
  }
});
