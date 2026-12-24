import type { Box, FocusRegion } from "@brag/contracts";
import { clamp, ease } from "./layout.ts";
import { outAt, type SceneTiming } from "./timing.ts";

/** Views and regions are fractions of the recording, so a view with equal width and height is 16:9. */
export const FULL: Box = { x: 0, y: 0, width: 1, height: 1 };
/** Closest view. Past 2x, a 1920-pixel recording starts to look soft. */
export const MAX_ZOOM = 2;
const REST_MS = 1800, GAP_MS = 2400, MIN_SHOW_MS = 700;

export interface Move { startMs: number; endMs: number; to: Box }
export interface Highlight { startMs: number; endMs: number; box: Box }
export interface Camera { moves: Move[]; highlights: Highlight[]; /** When each focus area matters, for keeping text off it. */ focus: Highlight[] }

/** The closest view that shows the whole focus area with a little room around it, never past the edge. */
export function viewFor(r: Pick<Box, "x" | "y" | "width" | "height">): Box {
  const size = clamp(Math.max(r.width, r.height) + 0.05, 1 / MAX_ZOOM, 1);
  return { width: size, height: size, x: clamp(r.x + r.width / 2 - size / 2, 0, 1 - size), y: clamp(r.y + r.height / 2 - size / 2, 0, 1 - size) };
}
const moveMs = (a: Box, b: Box) => clamp(650 + Math.abs(Math.log2(b.width / a.width)) * 450 + Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2) * 600, 700, 1300);
const near = (a: Box, b: Box) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.width - b.width) < 0.03;

/** Every move comes from an area the founder set. With none, the shot stays wide and still. */
export function planCamera(regions: readonly FocusRegion[], timing: SceneTiming): Camera {
  const first = timing.segments[0]!.srcStart, last = timing.segments.at(-1)!.srcEnd;
  const list = [...regions].sort((a, b) => a.startMs - b.startMs)
    .filter((r) => r.endMs > first && r.startMs < last)
    .map((r) => ({ r, from: outAt(timing, r.startMs), to: outAt(timing, r.endMs) }));
  // Where two areas overlap in time, the later one takes over.
  list.forEach((f, i) => { const next = list[i + 1]; if (next) f.to = Math.min(f.to, next.from); });
  const shown = list.filter((f) => f.to - f.from >= MIN_SHOW_MS);

  const cam: Camera = { moves: [], highlights: [], focus: [] };
  let view = FULL, free = 250;
  const go = (at: number, to: Box) => {
    if (near(view, to)) return at;
    const startMs = Math.max(at, free), endMs = startMs + moveMs(view, to);
    cam.moves.push({ startMs, endMs, to }); view = to; free = endMs + 200;
    return endMs;
  };
  for (const [i, { r, from, to }] of shown.entries()) {
    const box = { x: r.x, y: r.y, width: r.width, height: r.height }, target = viewFor(r);
    // Already moving as the moment arrives, settled just after it.
    const settled = go(from - moveMs(view, target) * 0.6, target);
    cam.focus.push({ startMs: Math.max(0, from), endMs: to, box });
    if (r.highlight) { const startMs = Math.max(from, settled - 150), endMs = Math.min(to, timing.durationMs); if (endMs - startMs >= MIN_SHOW_MS) cam.highlights.push({ startMs, endMs, box }); }
    // Step back only if the wide view will be on screen long enough to be worth it.
    const next = shown[i + 1];
    if (to < timing.durationMs - REST_MS && (!next || next.from - to > GAP_MS)) go(to, FULL);
  }
  return cam;
}

export function viewAt(moves: readonly Move[], ms: number): Box {
  let view = FULL;
  for (const m of moves) {
    if (ms <= m.startMs) break;
    const k = ease((ms - m.startMs) / (m.endMs - m.startMs));
    if (k >= 1) { view = m.to; continue; }
    // Size changes geometrically so the zoom feels even; position follows it, which keeps the target from swinging.
    const size = view.width * (m.to.width / view.width) ** k;
    const share = Math.abs(m.to.width - view.width) < 1e-3 ? k : (size - view.width) / (m.to.width - view.width);
    view = { width: size, height: size, x: clamp(view.x + (m.to.x - view.x) * share, 0, 1 - size), y: clamp(view.y + (m.to.y - view.y) * share, 0, 1 - size) };
  }
  return view;
}
