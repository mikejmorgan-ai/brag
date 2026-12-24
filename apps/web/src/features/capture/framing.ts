import { sceneFraming, type FocusRegion, type SceneFraming } from "@brag/contracts";

export const MAX_FOCUS = 12, MIN_SIZE = 0.2, MIN_TRIMMED_MS = 1000, MIN_FOCUS_MS = 500;
type Rect = Pick<FocusRegion, "x" | "y" | "width" | "height">;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.round(v * 1000) / 1000;
/** Fits inside the frame, and never smaller than the contract allows. Position gives way before size. */
export function fit(r: Rect): Rect {
  const width = round(clamp(r.width, MIN_SIZE, 1)), height = round(clamp(r.height, MIN_SIZE, 1));
  return { width, height, x: round(clamp(r.x, 0, 1 - width)), y: round(clamp(r.y, 0, 1 - height)) };
}
export interface Point { x: number; y: number }
/** The rectangle between two corners. A drag smaller than the minimum grows around its own center. */
export function fromDrag(a: Point, b: Point): Rect {
  const width = Math.max(MIN_SIZE, Math.abs(a.x - b.x)), height = Math.max(MIN_SIZE, Math.abs(a.y - b.y));
  return fit({ width, height, x: (a.x + b.x) / 2 - width / 2, y: (a.y + b.y) / 2 - height / 2 });
}
export const trimEnd = (f: SceneFraming, durationMs: number) => f.trimEndMs ?? durationMs;

/** A free stretch at or after `at` for a new focus area, or null when that moment is already taken. */
export function freeSpan(f: SceneFraming, at: number, durationMs: number, want = 3000): { startMs: number; endMs: number } | null {
  const startMs = Math.round(clamp(at, f.trimStartMs, durationMs)), end = trimEnd(f, durationMs);
  if (f.focus.some((r) => startMs >= r.startMs && startMs < r.endMs)) return null;
  const next = Math.min(end, ...f.focus.filter((r) => r.startMs >= startMs).map((r) => r.startMs));
  const endMs = Math.round(Math.min(startMs + want, next));
  return endMs - startMs >= MIN_FOCUS_MS ? { startMs, endMs } : null;
}

/** Problems in plain words. `area` points at the focus area to fix; null is about the trim. */
export function checkFraming(f: SceneFraming, durationMs: number): { area: number | null; message: string }[] {
  const out: { area: number | null; message: string }[] = [], end = trimEnd(f, durationMs);
  if (!Number.isFinite(f.trimStartMs) || !Number.isFinite(end) || f.trimStartMs < 0 || end > durationMs) out.push({ area: null, message: `Keep the start and end between 0 and ${(durationMs / 1000).toFixed(1)} seconds.` });
  else if (end - f.trimStartMs < MIN_TRIMMED_MS) out.push({ area: null, message: "Keep at least one second of the take." });
  if (f.focus.length > MAX_FOCUS) out.push({ area: null, message: `Use up to ${MAX_FOCUS} focus areas.` });
  f.focus.forEach((r, i) => {
    if (!(r.endMs - r.startMs >= MIN_FOCUS_MS)) out.push({ area: i, message: "Make this area last at least half a second." });
    else if (r.startMs < 0 || r.endMs > durationMs) out.push({ area: i, message: "This area runs past the end of the take." });
    else if (f.focus.some((o, j) => j !== i && r.startMs < o.endMs && o.startMs < r.endMs)) out.push({ area: i, message: "This area overlaps another one in time. Show one at a time." });
    if (!sceneFraming.shape.focus.safeParse([r]).success) out.push({ area: i, message: "Keep this area inside the picture and at least 20% wide and tall." });
  });
  return out;
}

export const focusAt = (f: SceneFraming, ms: number) => f.focus.find((r) => ms >= r.startMs && ms < r.endMs) ?? null;
/** The part of the frame to show: the whole area, as large as fits, without leaving the picture. */
export function view(r: Rect | null): { scale: number; x: number; y: number } {
  if (!r) return { scale: 1, x: 0, y: 0 };
  const scale = Math.min(1 / r.width, 1 / r.height), size = 1 / scale;
  return { scale, x: clamp(r.x + r.width / 2 - size / 2, 0, 1 - size), y: clamp(r.y + r.height / 2 - size / 2, 0, 1 - size) };
}
