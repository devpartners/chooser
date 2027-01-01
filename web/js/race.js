// Pure race logic: scores, ranking, commentary and after-the-fact analysis.
// No DOM here, so it is covered by unit tests.

/** 10000 -> "10,000" */
export const num = new Intl.NumberFormat('en').format;
const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const plural = new Intl.PluralRules('en', { type: 'ordinal' });
const SUFFIX = { one: 'st', two: 'nd', few: 'rd', other: 'th' };
const WORDS = ['', '', '', '', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export const ordinal = (n) => `${n}${SUFFIX[plural.select(n)]}`;

export const RECENT = 20;

export class Race {
  constructor(count, target) {
    this.count = count;
    this.target = target;
    this.scores = new Array(count).fill(0);
    this.reached = new Array(count).fill(0); // pick number of each one's latest pick
    this.made = 0;
    this.best = 0;
    this.last = -1;
    this.streak = 0;
    this.recent = []; // the last RECENT picks
    // The story so far. The live stats and the results both read these, so they always agree.
    this.leader = -1; // whoever last held the lead alone
    this.second = 0; // best score among everyone else
    this.tookLeadAt = 0;
    this.leadChanges = 0;
    this.biggestLead = { by: 0, who: -1, at: 0 };
    this.longestStreak = { length: 0, who: -1, at: 0 };
  }

  apply(pick) {
    this.made++;
    const score = ++this.scores[pick];
    this.reached[pick] = this.made;
    this.streak = pick === this.last ? this.streak + 1 : 1;
    this.last = pick;
    if (this.streak > this.longestStreak.length) this.longestStreak = { length: this.streak, who: pick, at: this.made };
    this.recent.push(pick);
    if (this.recent.length > RECENT) this.recent.shift();

    if (score > this.best) {
      if (pick !== this.leader) {
        if (this.leader !== -1) this.leadChanges++;
        this.leader = pick;
        this.second = this.best;
        this.tookLeadAt = this.made;
      }
      this.best = score;
      if (score - this.second > this.biggestLead.by) this.biggestLead = { by: score - this.second, who: pick, at: this.made };
    } else if (pick !== this.leader) this.second = Math.max(this.second, score);
  }

  /** Who has the most of the last RECENT picks, or null until there have been that many. */
  hot() {
    if (this.recent.length < RECENT) return null;
    const tally = new Array(this.count).fill(0);
    for (const pick of this.recent) tally[pick]++;
    const most = Math.max(...tally);
    return { picks: most, who: tally.flatMap((n, i) => (n === most ? [i] : [])) };
  }

  get finished() { return this.best >= this.target; }

  /** Indexes, best first. Level scores: whoever got there first is listed first. */
  order() {
    return this.scores.map((_, i) => i)
      .sort((a, b) => this.scores[b] - this.scores[a] || this.reached[a] - this.reached[b] || a - b);
  }

  /** Rank for each index. Level scores share a rank (1, 2, 2, 4). */
  ranks() {
    const ranks = new Array(this.count);
    let rank = 0; let previous = null;
    this.order().forEach((i, position) => {
      if (this.scores[i] !== previous) { rank = position + 1; previous = this.scores[i]; }
      ranks[i] = rank;
    });
    return ranks;
  }

  leaders() {
    return this.best === 0 ? [] : this.order().filter((i) => this.scores[i] === this.best);
  }
}

/**
 * Turns a race into a line of commentary every few seconds. `key` lines are the
 * ones worth interrupting a screen reader user for.
 */
export class Commentator {
  constructor(names, target) {
    this.names = names;
    this.target = target;
    this.saidAt = -Infinity;
    this.leader = -1;
    this.streakSaid = 3;
    this.quartersSaid = 0;
    this.needSaid = Infinity;
    this.done = false;
  }

  summary(race) {
    const top = race.order().slice(0, 3);
    return list.format(top.map((i) => `${this.names[i]} ${num(race.scores[i])}`));
  }

  /** @returns {{text: string, key: boolean} | null} */
  next(race, t) {
    if (this.done || race.made === 0) return null;
    const { names, target } = this;
    const leaders = race.leaders();
    const say = (text, key = false) => { this.saidAt = t; return { text, key }; };

    if (race.finished) {
      this.done = true;
      return say(`${names[leaders[0]]} wins!`, true);
    }
    const quiet = t - this.saidAt;
    const need = target - race.best;

    // The run-in: 10, 5, 3, 2, 1 to go.
    const mark = [1, 2, 3, 5, 10].find((n) => need <= n);
    if (mark && mark < this.needSaid && target > 10 && quiet > 1200) {
      this.needSaid = mark;
      this.leader = leaders.length === 1 ? leaders[0] : -1;
      const who = list.format(leaders.slice(0, 3).map((i) => names[i]));
      const verb = leaders.length === 1 ? 'needs' : leaders.length === 2 ? 'both need' : 'all need';
      return say(`${who} ${verb} ${need === 1 ? 'just one more' : `${num(need)} more`}.`, true);
    }
    if (quiet < 3500) return null;

    if (this.leader === -1 && leaders.length === 1 && race.made <= 3) {
      this.leader = leaders[0];
      return say(`${names[this.leader]} is first on the board.`, true);
    }
    const quarter = Math.floor((race.best / target) * 4);
    if (quarter > this.quartersSaid && quarter < 4) {
      this.quartersSaid = quarter;
      if (leaders.length === 1) [this.leader] = leaders;
      // A fast battle can race past the mark before there's a gap to say so.
      if (race.best / target - quarter / 4 > 0.05) return say(`${this.summary(race)}.`, true);
      return say(`${['', 'A quarter of the way', 'Halfway', 'Three quarters done'][quarter]}: ${this.summary(race)}.`, true);
    }
    if (leaders.length === 1 && leaders[0] !== this.leader) {
      [this.leader] = leaders;
      const second = race.scores[race.order()[1]];
      return say(`${names[this.leader]} takes the lead, ${num(race.best)} to ${num(second)}.`, true);
    }
    // Only a longer run than any mentioned so far. In a long battle, four in a row is nothing.
    if (race.streak > this.streakSaid) {
      this.streakSaid = race.streak;
      return say(`${WORDS[race.streak] ?? race.streak} in a row for ${names[race.last]}!`);
    }
    if (leaders.length === 2 && this.leader !== -2) {
      this.leader = -2;
      return say(`${names[leaders[0]]} and ${names[leaders[1]]} are level on ${num(race.best)}.`);
    }
    if (quiet > 9000) return say(`${this.summary(race)}.`, true);
    return null;
  }
}

/** What happened, for the results page. */
export function analyse({ picks, count, target }) {
  const race = new Race(count, target);
  const winner = picks.at(-1);
  let winnerWorst = { by: 0, at: 0 };
  let lowest = { chance: 1 / count, at: 0 };
  // The chance is worked out after every pick, or evenly spaced through a long battle.
  const every = Math.ceil(picks.length / 200);
  picks.forEach((pick, i) => {
    race.apply(pick);
    const behind = race.best - race.scores[winner];
    if (behind > winnerWorst.by) winnerWorst = { by: behind, at: i + 1 };
    if ((i + 1) % every === 0) {
      const chance = winChances(race)[winner];
      if (chance < lowest.chance) lowest = { chance, at: i + 1 };
    }
  });

  const order = race.order();
  const { leadChanges, biggestLead, longestStreak, tookLeadAt, scores } = race;
  return {
    leadChanges, biggestLead, longestStreak, tookLeadAt,
    winner, order, winnerWorst, lowest,
    ranks: race.ranks(),
    scores,
    margin: target - scores[order[1]],
    total: picks.length,
  };
}

/** ln(n!) */
function lnFactorial(n) {
  if (n < 10) { let product = 1; for (let i = 2; i <= n; i++) product *= i; return Math.log(product); }
  return n * Math.log(n) - n + Math.log(2 * Math.PI * n) / 2 + 1 / (12 * n) - 1 / (360 * n ** 3);
}

/**
 * Everyone's chance of winning from here, going by the scores alone. It never
 * sees the seed, so it can't hint at the result.
 *
 * Picks are equally likely to be anyone, so this is the same as everyone
 * collecting picks at random moments, at the same average rate, independently.
 * Then the time someone needs for their last `need` picks follows a gamma
 * distribution, and their chance is the sum, over every moment, of finishing
 * right then while nobody else has finished yet.
 */
export function winChances({ scores, target }) {
  const needs = scores.map((score) => target - score);
  if (needs.includes(0)) return needs.map((need) => (need === 0 ? 1 : 0));
  const least = Math.min(...needs);
  const spread = 8 * Math.sqrt(least);
  const from = Math.max(0, least - spread - 16);
  const to = least + spread + 16;
  const STEPS = 400;
  const step = (to - from) / STEPS;

  // Level scores have the same chance, so each different score is worked out once.
  const groups = [...new Set(needs)].filter((need) => need < to + 8 * Math.sqrt(need)).map((need) => {
    const ln = lnFactorial(need - 1);
    const finish = new Float64Array(STEPS);
    let total = 0;
    for (let k = 0; k < STEPS; k++) {
      const t = from + (k + 0.5) * step;
      total += finish[k] = Math.exp((need - 1) * Math.log(t) - t - ln) * step;
    }
    // Chance of still being unfinished at each moment, summed from the end so tiny chances stay accurate.
    const waiting = new Float64Array(STEPS);
    let after = 1 - total > 1e-3 ? 1 - total : 0;
    for (let k = STEPS - 1; k >= 0; k--) { waiting[k] = after + finish[k] / 2; after += finish[k]; }
    return { need, size: needs.filter((n) => n === need).length, finish, waiting, chance: 0 };
  });
  for (let k = 0; k < STEPS; k++) {
    let nobody = 1;
    for (const { waiting, size } of groups) nobody *= waiting[k] ** size;
    if (nobody > 0) for (const group of groups) group.chance += (group.finish[k] * nobody) / group.waiting[k];
  }
  const all = groups.reduce((sum, { chance, size }) => sum + chance * size, 0);
  const chances = new Map(groups.map(({ need, chance }) => [need, chance / all]));
  return needs.map((need) => chances.get(need) ?? 0);
}

/** 0.62 -> "62%", 0.00003 -> "1 in 33,000" */
export function formatChance(p) {
  if (p === 0 || p === 1) return `${p * 100}%`;
  if (p > 0.99) return 'over 99%';
  if (p >= 0.01) return `${Math.round(p * 100)}%`;
  return p < 1e-6 ? 'under 1 in a million' : `1 in ${num(Number((1 / p).toPrecision(2)))}`;
}

/** "Wayne, Emily" on one line, or one per line. Commas inside a line are kept when there are several lines. */
export function parseNames(text) {
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const parts = lines.length === 1 ? lines[0].split(/[,;\t]/) : lines;
  return parts.map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
}

/** "3m ago", "2h ago" or "4d ago". Nothing for the first minute, when it's just clutter. */
export function formatAgo(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}
