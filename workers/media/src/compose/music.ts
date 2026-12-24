/**
 * An original bed, written here note by note so there's nothing to license: warm chords, a plucked arpeggio, soft bass
 * and light drums at 112 beats a minute. The same length always gives the same track.
 */
export const RATE = 48_000;
const BEAT = 60 / 112, BAR = BEAT * 4;
/** Cmaj9, Am9, Fmaj9, G6, as MIDI notes: bass, then chord tones. */
const CHORDS = [[36, 60, 64, 67, 71, 74], [33, 57, 64, 67, 71, 72], [41, 57, 60, 64, 67, 72], [43, 59, 62, 64, 67, 74]] as const;
const PATTERN = [0, 2, 4, 1, 3, 2, 4, 3] as const;
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** Interleaved stereo at about -16 dBFS RMS. Drums come in after `introMs`, and it ends on a fade. */
export function composeMusic(totalMs: number, introMs: number): Float32Array {
  const frames = Math.ceil((totalMs / 1000) * RATE), out = new Float32Array(frames * 2), seconds = totalMs / 1000;
  let seed = 7;
  const noise = () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
  const add = (at: number, length: number, pan: number, sample: (t: number) => number) => {
    const from = Math.round(at * RATE), left = Math.cos(((pan + 1) * Math.PI) / 4), right = Math.sin(((pan + 1) * Math.PI) / 4);
    for (let i = Math.max(0, from); i < Math.min(frames, from + length * RATE); i++) { const v = sample((i - from) / RATE); out[i * 2]! += v * left; out[i * 2 + 1]! += v * right; }
  };
  const drums = Math.ceil(introMs / 1000 / BEAT) * BEAT, tau = Math.PI * 2;
  for (let bar = 0; bar * BAR < seconds; bar++) {
    const at = bar * BAR, chord = CHORDS[bar % 4]!;
    // Chords: two slightly detuned sines each, dipping on every beat so they breathe with the kick.
    for (const [i, note] of chord.slice(1).entries()) for (const cents of [-5, 5]) {
      const w = tau * hz(note) * 2 ** (cents / 1200);
      add(at, BAR + 0.3, cents / 8, (t) => 0.034 * Math.min(1, t / 0.08) * Math.min(1, Math.max(0, (BAR + 0.3 - t) / 0.3)) * (0.55 + 0.45 * Math.min(1, (t % BEAT) / (BEAT * 0.6))) * (Math.sin(w * t) + 0.22 * Math.sin(2 * w * t + i)));
    }
    for (let n = 0; n < 8; n++) {
      const start = at + (n * BEAT) / 2, w = tau * hz(chord[1 + PATTERN[(n + bar) % 8]!]! + 12);
      const pluck = (gain: number) => (t: number) => gain * Math.min(1, t / 0.004) * Math.exp(-t * 7.5) * (Math.sin(w * t) + 0.35 * Math.exp(-t * 14) * Math.sin(3 * w * t));
      add(start, 0.7, n % 2 ? 0.45 : -0.45, pluck(0.13)); add(start + BEAT * 0.75, 0.6, n % 2 ? -0.7 : 0.7, pluck(0.034));
    }
    for (let b = 0; b < 4; b++) {
      const beat = at + b * BEAT;
      if (beat < drums - 0.001) continue;
      add(beat, 0.28, 0, (t) => 0.42 * Math.exp(-t * 13) * Math.sin(tau * (46 * t + 6.5 * (1 - Math.exp(-t * 32)) / 2)));
      if (b % 2) add(beat, 0.16, 0.1, (t) => 0.085 * Math.exp(-t * 30) * noise());
      let last = 0;
      add(beat + BEAT / 2, 0.07, -0.25, (t) => { const n = noise(), v = n - last; last = n; return 0.05 * Math.exp(-t * 70) * v; });
    }
    for (const [off, length] of [[0, 1.4], [1.5, 0.45], [2.5, 1.2]] as const) {
      const w = tau * hz(chord[0] + (chord[0] < 40 ? 0 : -12) + 12);
      if (at + off * BEAT >= drums - 0.001) add(at + off * BEAT, length * BEAT, 0, (t) => 0.2 * Math.min(1, t / 0.008) * Math.min(1, Math.max(0, (length * BEAT - t) / 0.05)) * Math.tanh(1.4 * Math.sin(w * t)));
    }
  }
  let power = 0;
  for (const v of out) power += v * v;
  const gain = 10 ** (-16 / 20) / Math.sqrt(power / out.length || 1);
  for (let i = 0; i < frames; i++) {
    const fade = Math.min(1, i / (RATE * 0.05), Math.max(0, (frames - i) / (RATE * 1.6)));
    for (const c of [0, 1]) out[i * 2 + c] = Math.tanh(out[i * 2 + c]! * gain) * fade;
  }
  return out;
}

/** Turns the bed down under speech and back up between scenes, with quarter-second ramps. */
export function duck(music: Float32Array, speech: [fromMs: number, toMs: number][], level: { open: number; under: number }) {
  const ramp = RATE * 0.25, spans = speech.map(([a, b]) => [(a / 1000) * RATE, (b / 1000) * RATE] as const);
  for (let i = 0; i < music.length / 2; i++) {
    let near = 0;
    for (const [a, b] of spans) near = Math.max(near, 1 - Math.max(0, a - i, i - b) / ramp);
    const g = level.open + (level.under - level.open) * near;
    music[i * 2]! *= g; music[i * 2 + 1]! *= g;
  }
}
