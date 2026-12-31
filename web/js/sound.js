// Sound is off until someone asks for it. Each name has its own note.
const SCALE = [0, 2, 4, 7, 9];
let audio;
let lastBlip = 0;

export const sound = {
  on: false,
  toggle() {
    this.on = !this.on;
    if (this.on) {
      audio ??= new AudioContext();
      audio.resume();
      note(0, 0.12);
    }
    return this.on;
  },
  pick(index) {
    if (!this.on || performance.now() - lastBlip < 70) return;
    lastBlip = performance.now();
    note(index, 0.09);
  },
  win() {
    if (!this.on) return;
    [0, 2, 3, 5, 5].forEach((step, i) => note(step + 5, i === 4 ? 0.9 : 0.16, i * 0.15, 0.16));
  },
};

function note(index, length, delay = 0, volume = 0.1) {
  const at = audio.currentTime + delay;
  const semitones = SCALE[index % SCALE.length] + 12 * (Math.floor(index / SCALE.length) % 3);
  const osc = new OscillatorNode(audio, { type: 'triangle', frequency: 262 * 2 ** (semitones / 12) });
  const gain = new GainNode(audio, { gain: 0 });
  gain.gain.setValueAtTime(volume, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(at);
  osc.stop(at + length);
}
