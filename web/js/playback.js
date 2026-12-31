import { Race } from './race.js';

/**
 * Plays picks against a clock. Live battles pass the shared server clock;
 * replays pass a ReplayClock they can pause, speed up and drag about.
 */
export class Playback {
  constructor({ count, target, clock, onFrame, onEnd, stepMs = () => 0 }) {
    Object.assign(this, { count, target, clock, onFrame, onEnd, stepMs });
    this.picks = [];
    this.times = [];
    this.paused = false;
    this.reset();
  }

  reset() {
    this.race = new Race(this.count, this.target);
    this.lastStep = -Infinity;
    this.ended = false;
  }

  push(picks, times) {
    // Not push(...picks): spreading a very long battle overflows the call stack.
    for (const pick of picks) this.picks.push(pick);
    for (const time of times) this.times.push(time);
  }

  start() {
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      if (!this.paused) this.tick();
    };
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(loop);
  }

  stop() { cancelAnimationFrame(this.frame); }

  tick() {
    const now = this.clock();
    let jumped = false;
    // The clock went backwards (someone dragged the replay slider): start over.
    if (this.race.made > 0 && this.times[this.race.made - 1] > now) { this.reset(); jumped = true; }

    // Calm mode updates in steps instead of on every pick.
    const wall = performance.now();
    if (!jumped && wall - this.lastStep < this.stepMs()) return;

    const fresh = [];
    while (this.race.made < this.picks.length && this.times[this.race.made] <= now) {
      const pick = this.picks[this.race.made];
      this.race.apply(pick);
      fresh.push(pick);
    }
    if (fresh.length || jumped) {
      this.lastStep = wall;
      this.onFrame(this.race, fresh, now, jumped);
    }
    if (this.race.finished && !this.ended) {
      this.ended = true;
      this.onEnd?.(this.race);
    }
  }
}

export class ReplayClock {
  constructor(durationMs) {
    this.durationMs = durationMs;
    this.rate = 1;
    this.running = false;
    this.base = 0;
    this.since = 0;
  }

  now = () => Math.min(this.durationMs, this.base + (this.running ? (performance.now() - this.since) * this.rate : 0));

  set(change) {
    this.base = this.now();
    this.since = performance.now();
    Object.assign(this, change);
  }

  play() { this.set({ running: true }); }
  pause() { this.set({ running: false }); }
  seek(ms) { this.set({}); this.base = ms; }
  speed(rate) { this.set({ rate }); }
}
