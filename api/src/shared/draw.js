// The draw. This one file runs in the API *and* in every viewer's browser, so
// anyone can recompute a finished battle and check it against the fingerprint
// that was published before it started. Keep it dependency-free, and never
// change the behaviour of an existing version: old battles must still verify.

// The app's first name. It's part of every published fingerprint, so it stays.
export const DRAW_VERSION = 'choose-randomly/1';

const encoder = new TextEncoder();

export const toHex = (bytes) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

export const fromHex = (hex) =>
  Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

/** SHA-256 over everything that decides the result. Published before the start. */
export async function fingerprint({ code, choices, target, seed }) {
  const text = JSON.stringify([DRAW_VERSION, code, choices, target, seed]);
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

/**
 * Every pick, in order, as indexes into `choices`. Stops when one reaches target.
 *
 * The random stream is HMAC-SHA256(seed, "block:0"), HMAC-SHA256(seed, "block:1"), ...
 * read as big-endian 32-bit numbers. Numbers that would favour the first few
 * names (the leftover after dividing 2^32 by the number of names) are skipped,
 * so every name has exactly the same chance on every pick.
 */
export async function drawPicks({ seed, count, target }) {
  const key = await crypto.subtle.importKey(
    'raw', fromHex(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const limit = Math.floor(2 ** 32 / count) * count;
  const scores = new Array(count).fill(0);
  const picks = [];
  const BATCH = 256;

  for (let first = 0; ; first += BATCH) {
    const blocks = await Promise.all(
      Array.from({ length: BATCH }, (_, i) =>
        crypto.subtle.sign('HMAC', key, encoder.encode(`block:${first + i}`))),
    );
    for (const block of blocks) {
      const view = new DataView(block);
      for (let offset = 0; offset < 32; offset += 4) {
        const number = view.getUint32(offset);
        if (number >= limit) continue;
        const pick = number % count;
        picks.push(pick);
        if (++scores[pick] === target) return picks;
      }
    }
  }
}

/**
 * When each pick lands, in ms from the start. The last lands at exactly
 * `durationMs`. Pacing only; it has no effect on who wins.
 *
 * The time is shared out rather than set per pick, so a race to 10 and a race
 * to 10,000 both open slowly, speed through the middle, and brake smoothly
 * into a finish where every pick can be followed. Two things brake it: how
 * close the leader is to winning, and how few picks are left. The second is
 * what slows a crowded battle, where the leader may wait 50 picks for the last
 * one they need.
 */
export function pickTimes({ picks, count, target, durationMs }) {
  const SHARE = { opening: 0.06, steady: 0.46, finish: 0.26, closing: 0.22 };
  const RUN_IN = 60; // picks from winning; beyond this the braking fades out fast
  const scores = new Array(count).fill(0);
  let best = 0;
  const opening = new Float64Array(picks.length);
  const finish = new Float64Array(picks.length);
  const closing = new Float64Array(picks.length);
  let openingSum = 0;
  let finishSum = 0;
  let closingSum = 0;
  picks.forEach((pick, i) => {
    const needed = target - best;
    openingSum += opening[i] = 1 / (1 + i / 4) ** 2;
    finishSum += finish[i] = (1 / (needed + 1)) * Math.min(1, RUN_IN / needed);
    const left = picks.length - i;
    closingSum += closing[i] = (1 / (left + 1)) * Math.min(1, (RUN_IN / left) ** 2);
    best = Math.max(best, ++scores[pick]);
  });
  const gaps = finish.map((f, i) => durationMs * (
    (SHARE.opening * opening[i]) / openingSum + SHARE.steady / picks.length + (SHARE.finish * f) / finishSum + (SHARE.closing * closing[i]) / closingSum));

  // Suspense is good, dead air isn't: cap the longest wait and give the time back to the rest.
  const cap = Math.max(2500, (2 * durationMs) / picks.length);
  for (let round = 0; round < 6; round++) {
    let capped = 0;
    let free = 0;
    for (const gap of gaps) if (gap >= cap) capped += cap; else free += gap;
    if (!capped || !free) break;
    const scale = (durationMs - capped) / free;
    gaps.forEach((gap, i) => { gaps[i] = gap >= cap ? cap : Math.min(cap, gap * scale); });
  }

  const total = gaps.reduce((sum, gap) => sum + gap, 0);
  let sum = 0;
  return picks.map((_, i) => Math.round(((sum += gaps[i]) / total) * durationMs));
}
