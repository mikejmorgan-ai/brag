/** Two small grayscale frames per second are enough to tell an empty picture from an app. */
export const SAMPLE = { width: 320, height: 180, fps: 2 } as const;
export interface BlankSpan { startMs: number; endMs: number }

/** One flat shade, whatever its brightness. A few stray pixels are allowed for a mouse pointer. */
export function isBlankFrame(frame: Uint8Array): boolean {
  const seen = new Uint32Array(256);
  for (const p of frame) seen[p]!++;
  let common = 0;
  for (let i = 1; i < 256; i++) if (seen[i]! > seen[common]!) common = i;
  let same = 0;
  for (let i = Math.max(0, common - 6); i <= Math.min(255, common + 6); i++) same += seen[i]!;
  return frame.length - same <= frame.length * 0.0005;
}

export function findBlankSpans(samples: Uint8Array, durationMs: number): { blank: BlankSpan[]; blankShare: number } {
  const size = SAMPLE.width * SAMPLE.height, count = Math.floor(samples.length / size), step = 1000 / SAMPLE.fps;
  const blank: BlankSpan[] = [];
  let total = 0, start = -1;
  for (let i = 0; i <= count; i++) {
    const flat = i < count && isBlankFrame(samples.subarray(i * size, (i + 1) * size));
    if (flat) { total++; if (start < 0) start = i; }
    else if (start >= 0) {
      const span = { startMs: start * step, endMs: Math.min(durationMs, i * step) };
      // A single flat sample is usually a page loading.
      if (span.endMs - span.startMs >= 1000) blank.push(span);
      start = -1;
    }
  }
  return { blank, blankShare: count ? total / count : 1 };
}

/** Enough to place a click within a tenth of a second. */
export const MOTION = { width: 320, height: 180, fps: 10 } as const;
/** Longer than a text cursor's blink or a spinner's turn, so neither counts as something happening. */
const REMEMBER = 13;
const MIN_STILL_MS = 500;

/** True when only a pixel or two differ, which is compression noise. */
export function samePicture(a: Uint8Array, b: Uint8Array): boolean {
  let changed = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i]! - b[i]!; if ((d > 12 || d < -12) && ++changed > 1) return false; }
  return true;
}
/** Finds stretches that show nothing new. A picture seen in the last second isn't new. Feed it frames in order. */
export class StillFinder {
  readonly #seen: Uint8Array[] = [];
  readonly #spans: [number, number][] = [];
  #index = 0; #start = 0;
  push(frame: Uint8Array) {
    const known = this.#seen.findLastIndex((f) => samePicture(f, frame));
    if (known < 0) { this.#end(); this.#start = this.#index; }
    else this.#seen.splice(known, 1);
    this.#seen.push(Uint8Array.from(frame));
    if (this.#seen.length > REMEMBER) this.#seen.shift();
    this.#index++;
  }
  #end() {
    const from = (this.#start * 1000) / MOTION.fps, to = ((this.#index - 1) * 1000) / MOTION.fps;
    if (to - from >= MIN_STILL_MS) this.#spans.push([from, to]);
  }
  finish(durationMs: number): [number, number][] {
    this.#end();
    const last = this.#spans.at(-1);
    // The last sample stands for the rest of the footage.
    if (last && durationMs - last[1] < 2000 / MOTION.fps) last[1] = durationMs;
    return this.#spans.filter(([from, to]) => to <= durationMs && to > from);
  }
}
