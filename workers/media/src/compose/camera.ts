import type { FocusRegion } from "@brag/contracts";
import { FPS, outAt } from "@brag/contracts/rules";
import { CONTENT, type CompositionScene, type Rect } from "./types.ts";

/** x and y are the visible area's top left corner as fractions of the footage; it is 1/zoom wide and tall. */
export interface View { zoom: number; x: number; y: number }
export const WIDE: View = { zoom: 1, x: 0, y: 0 };
export interface Shot { from: number; to: number; view: View; region: FocusRegion }
/** Frames a zoom takes to arrive and to pull back, and how far ahead of the user's mark it sets off. */
const ARRIVE = 20, LEAVE = 16, AHEAD = 6, FADE = 6;
/** A spring with just enough give to feel alive: quick off the mark, about 1% past the target, then still. */
const spring = (t: number) => (t >= 1 ? 1 : 1 - Math.exp(-6.4 * t) * (Math.cos(4.4 * t) + (6.4 / 4.4) * Math.sin(4.4 * t)));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function viewFor(r: Rect, maxZoom: number): View {
  const zoom = clamp(Math.min(0.9 / r.width, 0.9 / r.height), 1, Math.min(2.5, maxZoom));
  if (zoom < 1.08) return WIDE; // Too small a move to help anyone.
  const size = 1 / zoom;
  return { zoom, x: clamp(r.x + r.width / 2 - size / 2, 0, 1 - size), y: clamp(r.y + r.height / 2 - size / 2, 0, 1 - size) };
}

/** Turns the user's focus areas, timed against their recording, into shots timed in output frames. */
export function planShots(s: CompositionScene): Shot[] {
  const frame = (ms: number) => Math.round((outAt(s.pace, ms - s.trimStartMs) / 1000) * FPS);
  const end = s.trimStartMs + s.footageMs;
  const shots = s.focus.filter((f) => f.endMs > s.trimStartMs && f.startMs < end).sort((a, b) => a.startMs - b.startMs)
    .map((f) => ({ from: Math.max(0, frame(f.startMs) - AHEAD), to: f.endMs >= end - 150 ? s.frames : Math.min(s.frames, frame(f.endMs)), view: viewFor(f, s.maxZoom), region: f }));
  shots.forEach((x, i) => { const next = shots[i + 1]; if (next) x.to = Math.min(x.to, next.from); });
  // Any shorter and there is no time to arrive and look.
  return shots.filter((x) => x.to - x.from >= FPS * 0.6);
}
const between = (a: View, b: View, t: number): View => {
  // The spring may pass its target. The picture's edge may not come into view.
  const size = Math.min(1, 1 / a.zoom + (1 / b.zoom - 1 / a.zoom) * t);
  return { zoom: 1 / size, x: clamp(a.x + (b.x - a.x) * t, 0, 1 - size), y: clamp(a.y + (b.y - a.y) * t, 0, 1 - size) };
};

export function cameraAt(shots: Shot[], f: number): View {
  let view = WIDE, until = 0;
  for (const [i, s] of shots.entries()) {
    if (f < s.from) break;
    // Close shots pan straight across instead of pulling out and back in.
    const start = i > 0 && s.from - until < 36 ? shots[i - 1]!.view : WIDE;
    view = between(start, s.view, spring(clamp((f - s.from) / ARRIVE, 0, 1)));
    until = s.to;
    const next = shots[i + 1];
    if (f >= s.to && !(next && next.from - s.to < 36)) view = between(s.view, WIDE, spring(clamp((f - s.to) / LEAVE, 0, 1)));
  }
  return view;
}
export const project = (r: Rect, v: View): Rect => ({ x: CONTENT.x + (r.x - v.x) * v.zoom * CONTENT.width, y: CONTENT.y + (r.y - v.y) * v.zoom * CONTENT.height, width: r.width * v.zoom * CONTENT.width, height: r.height * v.zoom * CONTENT.height });
export const overlaps = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Areas that text must stay clear of between two frames. */
export function focusRects(shots: Shot[], from: number, to: number): Rect[] {
  const out: Rect[] = [];
  for (const s of shots) for (let f = Math.max(from, s.from); f < Math.min(to, s.to); f += 6) out.push(project(s.region, cameraAt(shots, f)));
  return out;
}
export function highlightAt(shots: Shot[], f: number): { region: Rect; alpha: number } | null {
  const s = shots.find((x) => x.region.highlight && f >= x.from && f < x.to);
  if (!s) return null;
  const a = Math.min((f - s.from - ARRIVE / 2) / FADE, (s.to - f) / FADE);
  return a <= 0 ? null : { region: s.region, alpha: Math.min(1, a) };
}
