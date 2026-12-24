/**
 * Fits one recorded scene to its narration. Everything is in milliseconds; "src" is time in the recording,
 * "out" is time in the finished scene. Pure, so the web app can run the same check before a render starts.
 */
export const TIMING = {
  /** Narration starts just after the scene appears and leaves a breath at the end. */
  leadMs: 300, tailMs: 500,
  /** When footage outlasts the words, part of the difference goes before them, so viewers see before they're told. */
  lateStart: { share: 0.4, maxMs: 1200 },
  /**
   * Fastest playback. Typing and loading on screen are claims about the product. Two people doing the same steps
   * easily differ by a fifth, so 1.2x still looks like someone using the app; beyond it, load times are misstated.
   * Footage is never slowed down.
   */
  maxRate: 1.2,
  /** Longest still picture where it helps: taking in the first screen, and reading the result. */
  hold: { opening: 1500, ending: 3500 },
  /** Past this share a scene reads as a slideshow, not a recording. */
  maxHoldShare: 0.4,
  /** Unnarrated footage after the last word: comfortable without speeding up, and the most allowed. */
  quietMs: 1200, maxQuietMs: 3500,
  /** Stillness kept at each end when an untrimmed recording has more than the scene needs. */
  keepStill: { headMs: 500, tailMs: 1500 },
  minSceneMs: 1000,
} as const;

export interface Segment { outStart: number; outEnd: number; srcStart: number; srcEnd: number }
export interface SceneTiming { durationMs: number; narrationStartMs: number; segments: Segment[]; rate: number; holdMs: number; cutMs: number }
export interface Mismatch { byMs: number; kind: "narration_too_long" | "footage_too_long" | "footage_too_short" }
export interface SceneTimingInput {
  footageMs: number; trimStartMs: number; trimEndMs: number | null;
  /** null when the scene has no narration or the render is silent. */
  narrationMs: number | null;
  /** Shortest time that lets a viewer read the on-screen text. */
  readMs?: number;
  /** Measured stretches at the ends where nothing in the picture changes. Leave out when not measured. */
  still?: { headMs: number; tailMs: number };
}

export const readingMs = (text: string) => Math.max(1800, 800 + text.length * 60);

export function fitScene(input: SceneTimingInput): SceneTiming | Mismatch {
  const T = TIMING;
  let src = input.trimStartMs, end = Math.min(input.trimEndMs ?? input.footageMs, input.footageMs);
  if (end - src < T.minSceneMs) return { kind: "footage_too_short", byMs: Math.round(T.minSceneMs - (end - src)) };
  const narrated = input.narrationMs === null ? 0 : T.leadMs + input.narrationMs + T.tailMs;
  const wanted = Math.max(narrated, input.readMs ?? 0);

  // 1. Trim. The founder's own trims are final; an edge they left alone may lose stillness it doesn't need.
  let spare = Math.max(0, end - src - wanted), cutMs = 0;
  const cut = (ms: number) => { const x = Math.max(0, Math.min(ms, spare)); spare -= x; cutMs += x; return x; };
  if (input.still && input.trimStartMs === 0) src += cut(input.still.headMs - T.keepStill.headMs);
  if (input.still && input.trimEndMs === null) end -= cut(input.still.tailMs - T.keepStill.tailMs);
  const length = end - src;

  // 2. Speed up a little, only when the picture would otherwise run well past the words.
  const rate = input.narrationMs === null ? 1 : Math.min(T.maxRate, Math.max(1, length / (wanted + T.quietMs)));
  const quiet = length / rate - wanted;
  if (input.narrationMs !== null && quiet > T.maxQuietMs + 1) return { kind: "footage_too_long", byMs: Math.round((quiet - T.maxQuietMs) * rate) };

  // 3. Hold, first on the result, then on the opening screen.
  let short = Math.max(0, wanted - length / rate);
  const ending = Math.min(short, T.hold.ending); short -= ending;
  const opening = Math.min(short, T.hold.opening); short -= opening;
  const holdMs = opening + ending, durationMs = length / rate + holdMs;
  // Removing x ms of held picture shortens the scene by x too, hence the division.
  const byMs = short + Math.max(0, holdMs - T.maxHoldShare * durationMs) / (1 - T.maxHoldShare);
  if (byMs > 50) return { kind: input.narrationMs === null ? "footage_too_short" : "narration_too_long", byMs: Math.round(byMs) };

  const segments: Segment[] = [];
  let out = 0;
  if (opening > 0) segments.push({ outStart: 0, outEnd: (out = opening), srcStart: src, srcEnd: src });
  segments.push({ outStart: out, outEnd: (out += length / rate), srcStart: src, srcEnd: end });
  if (ending > 0) segments.push({ outStart: out, outEnd: (out += ending), srcStart: end, srcEnd: end });
  return { durationMs: Math.round(out), narrationStartMs: Math.round(T.leadMs + (input.narrationMs === null ? 0 : Math.min(T.lateStart.maxMs, Math.max(0, quiet) * T.lateStart.share))), segments, rate, holdMs, cutMs };
}
export const isMismatch = (t: SceneTiming | Mismatch): t is Mismatch => "byMs" in t;

/** Recording time shown at a moment of the finished scene. */
export function srcAt(t: SceneTiming, outMs: number): number {
  for (const s of t.segments) if (outMs < s.outEnd) return s.srcStart + (Math.max(0, outMs - s.outStart) / (s.outEnd - s.outStart)) * (s.srcEnd - s.srcStart);
  return t.segments.at(-1)?.srcEnd ?? 0;
}
/** Moment of the finished scene that shows a recording time. Trimmed moments map to the nearest end. */
export function outAt(t: SceneTiming, srcMs: number): number {
  const s = t.segments.find((x) => x.srcEnd > x.srcStart);
  if (!s) return 0;
  // The last recorded moment stays on screen through the ending hold.
  if (srcMs >= s.srcEnd) return t.durationMs;
  if (srcMs <= s.srcStart) return 0;
  return s.outStart + ((srcMs - s.srcStart) / (s.srcEnd - s.srcStart)) * (s.outEnd - s.outStart);
}

const secs = (ms: number) => { const s = (Math.ceil(ms / 100) / 10).toFixed(1); return `${s} second${s === "1.0" ? "" : "s"}`; };
/** What's wrong, by how much, and what to do about it. */
export function explainMismatch(scene: { number: number; title: string }, m: Mismatch): string {
  const where = `Scene ${scene.number}, “${scene.title}”`;
  if (m.kind === "narration_too_long") {
    const words = Math.max(1, Math.ceil(m.byMs / 400));
    return `${where}: the narration runs ${secs(m.byMs)} longer than the recording can cover. Shorten the script by about ${words} ${words === 1 ? "word" : "words"}, trim less, or record it again at a slower pace.`;
  }
  if (m.kind === "footage_too_long") return `${where}: the recording runs ${secs(m.byMs)} too long for its narration. Trim it, record it again more quickly, or add to the script.`;
  return `${where}: the recording is ${secs(m.byMs)} too short to use. Trim less, or record it again.`;
}
