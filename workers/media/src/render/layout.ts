import type { Box } from "@brag/contracts";

export const VIDEO = { width: 1920, height: 1080, fps: 30 } as const;
/**
 * Where the recording sits, always 16:9 so footage is never stretched. Narrated videos keep a band under it for
 * captions, so a caption can't cover anything in the recording. Silent ones have no captions and use the space.
 */
export const FRAME = { narrated: { x: 144, y: 32, width: 1632, height: 918 }, silent: { x: 96, y: 54, width: 1728, height: 972 } } as const satisfies Record<string, Box>;
/** Text stays inside this area. */
export const SAFE: Box = { x: 76, y: 32, width: 1768, height: 1008 };
export const CAPTION = { font: 36, weight: 600, y: 966, height: 62, padX: 24, maxChars: 62, maxWidth: 1580 } as const;
export const LABEL = { font: 34, weight: 650, height: 68, padX: 26, bar: 6, inset: 28 } as const;

export const inside = (a: Box, b: Box, slack = 0) => a.x >= b.x - slack && a.y >= b.y - slack && a.x + a.width <= b.x + b.width + slack && a.y + a.height <= b.y + b.height + slack;
export const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Eases both ends with zero speed and acceleration, so moves start and stop softly. */
export const ease = (t: number) => { const x = clamp(t, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };

/** Recording coordinates (fractions of the recording) to finished-frame pixels, for the part in view. */
export const toScreen = (b: Box, view: Box, frame: Box): Box => { const k = frame.width / view.width, l = frame.height / view.height; return { x: frame.x + (b.x - view.x) * k, y: frame.y + (b.y - view.y) * l, width: b.width * k, height: b.height * l }; };
