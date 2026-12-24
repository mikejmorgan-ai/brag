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
