import { sceneFraming, type FocusRegion, type SceneFraming } from "@brag/contracts";

export const MIN_AREA = 0.2, MIN_KEEP_MS = 1000, MIN_FOCUS_MS = 700;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.round(v * 1000) / 1000;

/** Keeps an area inside the picture and large enough to be useful. */
export function fitArea<T extends Pick<FocusRegion, "x" | "y" | "width" | "height">>(a: T): T {
  const width = round(clamp(Number.isFinite(a.width) ? a.width : MIN_AREA, MIN_AREA, 1)), height = round(clamp(Number.isFinite(a.height) ? a.height : MIN_AREA, MIN_AREA, 1));
  return { ...a, width, height, x: round(clamp(Number.isFinite(a.x) ? a.x : 0, 0, 1 - width)), y: round(clamp(Number.isFinite(a.y) ? a.y : 0, 0, 1 - height)) };
}
/** The box between two points of a drag, grown to the smallest allowed size from where the drag began. */
export function dragArea(from: { x: number; y: number }, to: { x: number; y: number }) {
  const size = (a: number, b: number) => Math.max(MIN_AREA, Math.abs(b - a));
  const width = size(from.x, to.x), height = size(from.y, to.y);
  return fitArea({ width, height, x: to.x < from.x ? from.x - width : from.x, y: to.y < from.y ? from.y - height : from.y });
}

/** Checks saved framing against the real recording. The database can't see how long the footage is. */
export function checkFraming(input: unknown, durationMs: number): { ok: true; framing: SceneFraming } | { ok: false; error: string } {
  const r = sceneFraming.safeParse(input);
  if (!r.success) return { ok: false, error: "A focus area doesn't fit inside the picture. Adjust it and save again." };
  const f = r.data, end = f.trimEndMs ?? durationMs;
  if (f.trimEndMs !== null && f.trimEndMs > durationMs + 50) return { ok: false, error: "The end is after the recording finishes." };
  if (end - f.trimStartMs < MIN_KEEP_MS) return { ok: false, error: "Keep at least one second of the recording." };
  if (f.focus.some((a) => a.endMs - a.startMs < MIN_FOCUS_MS)) return { ok: false, error: "Each focus area needs to last at least 0.7 seconds." };
  if (f.focus.some((a) => a.startMs >= durationMs || a.endMs > durationMs + 50)) return { ok: false, error: "A focus area ends after the recording finishes." };
  return { ok: true, framing: { ...f, trimEndMs: f.trimEndMs === null || f.trimEndMs >= durationMs ? null : f.trimEndMs, focus: [...f.focus].sort((a, b) => a.startMs - b.startMs) } };
}
export const clock = (ms: number) => { const s = Math.max(0, ms) / 1000; return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`; };
