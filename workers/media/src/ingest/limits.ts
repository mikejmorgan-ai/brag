/** What Brag accepts as one scene's recording. The web app mirrors the first four in features/capture/limits.ts. */
export const RECORDING = {
  maxBytes: 524_288_000, // Same as the recordings bucket.
  minMs: 1_000,
  /** The recorder stops at 300 s. The extra covers a late stop, not longer footage. */
  maxMs: 310_000,
  stopMs: 300_000,
  minSide: 160,
  maxSide: 7_680,
  maxPixels: 7_680 * 4_320,
} as const;
export const OUTPUT = { width: 1920, height: 1080, fps: 30 } as const;
