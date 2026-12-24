/**
 * Pure rules shared by the media worker and the web app, so "current", "stale" and "does it fit" can never
 * mean different things on each side. No Node APIs: the browser bundle uses this file.
 */
import type { ProjectBrief } from "./domain.ts";

// Pronunciation -----------------------------------------------------------------------------

export interface TextSpan { written: [number, number]; spoken: [number, number]; replaced: boolean }
type Pronunciations = ProjectBrief["pronunciations"];
const WORD = /[\p{L}\p{N}]/u;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replaces whole words in one pass, longest first, so one substitution never feeds another. */
export function speak(narration: string, pronunciations: Pronunciations): { text: string; spans: TextSpan[] } {
  const written = narration.trim();
  const rules = pronunciations.filter((p) => p.from.trim() && p.to.trim()).sort((a, b) => b.from.length - a.from.length);
  const spans: TextSpan[] = [];
  let text = "", at = 0;
  const copy = (end: number) => {
    if (end <= at) return;
    spans.push({ written: [at, end], spoken: [text.length, text.length + end - at], replaced: false });
    text += written.slice(at, end); at = end;
  };
  if (rules.length) {
    // Word boundaries apply only at an end that is itself a letter or number, so "C++" still matches.
    const one = (s: string) => `${WORD.test(s[0]!) ? "(?<![\\p{L}\\p{N}])" : ""}${escape(s)}${WORD.test(s.at(-1)!) ? "(?![\\p{L}\\p{N}])" : ""}`;
    for (const m of written.matchAll(new RegExp(rules.map((r) => one(r.from.trim())).join("|"), "giu"))) {
      const rule = rules.find((r) => r.from.trim() === m[0]) ?? rules.find((r) => r.from.trim().toLowerCase() === m[0].toLowerCase());
      if (!rule) continue;
      copy(m.index);
      const to = rule.to.trim();
      spans.push({ written: [at, at + m[0].length], spoken: [text.length, text.length + to.length], replaced: true });
      text += to; at += m[0].length;
    }
  }
  copy(written.length);
  return { text, spans };
}

export interface SegmentFacts { scene_key: string; narration_hash: string; input_text: string; voice_id: string }
export type VoiceProblem = "missing" | "script_changed" | "voice_changed" | "pronunciation_changed";
/** Contract rule 5: current when the narration hash, exact spoken text and voice all match. */
export function voiceProblem(scene: { narration: string; narration_hash: string }, segment: SegmentFacts | undefined, brief: Pick<ProjectBrief, "voiceId" | "pronunciations">): VoiceProblem | null {
  if (!segment) return "missing";
  if (segment.narration_hash !== scene.narration_hash) return "script_changed";
  if (segment.voice_id !== brief.voiceId) return "voice_changed";
  return segment.input_text === speak(scene.narration, brief.pronunciations).text ? null : "pronunciation_changed";
}

// Timing ------------------------------------------------------------------------------------

export const FPS = 30;
export const TIMING = {
  /** Room before the first word and after the last one. */
  leadMs: 300, tailMs: 400,
  /** Footage is never slowed down. Above about 1.25x, pointer movement and typing stop looking natural. */
  maxSpeed: 1.25,
  /** Longest freeze on a scene's last frame. */
  maxHoldMs: 2000,
  /** Quiet footage after the last word: fine up to `comfort`, too much past `max`. */
  comfortQuietMs: 1500, maxQuietMs: 5000,
  minSceneMs: 1000,
} as const;

const toFrames = (ms: number) => Math.round((ms / 1000) * FPS);
export const framesToMs = (f: number) => (f * 1000) / FPS;
export interface SceneFit { ok: true; speed: number; footageFrames: number; holdFrames: number; frames: number; narrationAtMs: number }
export interface SceneMisfit { ok: false; reason: "footage_short" | "footage_long" | "footage_empty"; footageMs: number; narrationMs: number; offByMs: number }

/** Decides one scene's length from its real footage and real narration. */
export function fitScene(footageMs: number, narrationMs: number | null): SceneFit | SceneMisfit {
  const miss = (reason: SceneMisfit["reason"], offByMs: number): SceneMisfit => ({ ok: false, reason, footageMs, narrationMs: narrationMs ?? 0, offByMs: Math.ceil(offByMs) });
  if (footageMs < TIMING.minSceneMs) return miss("footage_empty", TIMING.minSceneMs - footageMs);
  const need = narrationMs === null ? 0 : TIMING.leadMs + narrationMs + TIMING.tailMs;
  let speed = 1;
  if (narrationMs !== null) {
    if (need - footageMs > TIMING.maxHoldMs) return miss("footage_short", need - footageMs - TIMING.maxHoldMs);
    speed = Math.min(TIMING.maxSpeed, Math.max(1, footageMs / (need + TIMING.comfortQuietMs)));
    const quiet = footageMs / speed - need;
    if (quiet > TIMING.maxQuietMs) return miss("footage_long", footageMs - (need + TIMING.maxQuietMs) * TIMING.maxSpeed);
  }
  const footageFrames = Math.floor((footageMs / 1000 / speed) * FPS);
  const frames = Math.max(footageFrames, Math.ceil((need / 1000) * FPS));
  return { ok: true, speed, footageFrames, holdFrames: frames - footageFrames, frames, narrationAtMs: TIMING.leadMs };
}

/**
 * How long to record for. The real voice comes later and may be slower than the estimate. Extra footage can be
 * trimmed or gently sped up, but a take that's too short has to be recorded again, so this leans long.
 */
export const recordingSeconds = (estimatedSeconds: number, narration: string) =>
  Math.ceil(narration.trim() ? estimatedSeconds * 1.2 + 2 : estimatedSeconds);

export const seconds = (ms: number) => `${(Math.round(ms / 100) / 10).toFixed(1)} seconds`;
/** Names the scene and the numbers, then what would fix it. */
export function explainMisfit(position: number, title: string, m: SceneMisfit): string {
  const name = `Scene ${position + 1}, "${title}"`;
  if (m.reason === "footage_empty") return `${name}: only ${seconds(m.footageMs)} of footage is left after trimming. Keep at least ${seconds(TIMING.minSceneMs)}.`;
  const has = `${name}: the narration runs ${seconds(m.narrationMs)} and the footage runs ${seconds(m.footageMs)}.`;
  return m.reason === "footage_short" ? `${has} Shorten the narration or record at least ${seconds(m.offByMs)} more.`
    : `${has} Trim at least ${seconds(m.offByMs)} or say more.`;
}

/** Long enough to read twice at an easy pace. */
export const readingMs = (text: string, min = 2500, max = 5000) =>
  Math.min(max, Math.max(min, 900 + text.trim().split(/\s+/).filter(Boolean).length * 380));

/** Bump when the template changes how the same inputs look. */
export const TEMPLATE = "walkthrough-1";
export interface VideoText { opening: string; closing: string; callToAction: string; site: string }
export function videoText(o: { title: string; openingLine?: string; closingLine?: string; callToAction: string; applicationUrl: string }): VideoText {
  let site = "";
  try { site = new URL(o.applicationUrl).hostname.replace(/^www\./, ""); } catch { /* No address was given. */ }
  return { opening: o.openingLine?.trim() || o.title.trim(), closing: o.closingLine?.trim() || o.title.trim(), callToAction: o.callToAction.trim(), site };
}
export function cardFrames(t: VideoText) {
  return { opening: toFrames(readingMs(t.opening, 2600, 4200)), ending: toFrames(readingMs(`${t.closing} ${t.callToAction} ${t.site}`, 3600, 5500)) };
}
export const totalMs = (sceneFrames: number[], t: VideoText) => {
  const c = cardFrames(t);
  return framesToMs(c.opening + c.ending + sceneFrames.reduce((a, b) => a + b, 0));
};
