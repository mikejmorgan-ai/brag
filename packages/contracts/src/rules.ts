/**
 * Pure rules shared by the media worker and the web app, so "current", "stale" and "does it fit" can never
 * mean different things on each side. No Node APIs: the browser bundle uses this file.
 */
import type { ProjectBrief, CtaKind } from "./domain.ts";
import { customerVoice, DISCLOSURE, isDialogue, spokenScript } from "./video.ts";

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
/** Which voices a scene's audio is made with. A conversation uses two, so changing either makes it out of date. */
export const voiceKey = (narration: string, voiceId: string, customerVoiceId = "") =>
  isDialogue(narration) ? `${voiceId}+${customerVoice(customerVoiceId, voiceId)}` : voiceId;
/** Contract rule 5: current when the narration hash, exact spoken text and voices all match. */
export function voiceProblem(scene: { narration: string; narration_hash: string }, segment: SegmentFacts | undefined, brief: Pick<ProjectBrief, "voiceId" | "pronunciations"> & { customerVoiceId?: string; sceneVoices?: Record<string, string> }): VoiceProblem | null {
  if (!segment) return "missing";
  if (segment.narration_hash !== scene.narration_hash) return "script_changed";
  if (segment.voice_id !== voiceKey(scene.narration, brief.sceneVoices?.[segment.scene_key] || brief.voiceId, brief.customerVoiceId)) return "voice_changed";
  return segment.input_text === speak(spokenScript(scene.narration), brief.pronunciations).text ? null : "pronunciation_changed";
}

// Timing ------------------------------------------------------------------------------------

export const FPS = 30;
export const TIMING = {
  /** Room before the first word and after the last one. Just enough not to clip a word. */
  leadMs: 200, tailMs: 250,
  /** Footage is never slowed down. Past 2x, viewers can't follow a pointer or read what's typed. */
  maxSpeed: 2,
  /** The pace for the busy parts when there are still parts to give the time back to. */
  paceSpeed: 1.5,
  /** What stays of a stretch where nothing on screen changes: long enough to register, too short to feel like waiting. */
  stillMs: 280,
  /** With no voice to fill it, a still stretch gets time to be read instead, the last one most of all. */
  silentSpeed: 1.25, silentStillMs: 900, silentLastMs: 1600,
  /** Longest freeze on a scene's last frame. */
  maxHoldMs: 2000,
  /** Most quiet footage allowed after the last word. */
  maxQuietMs: 3000,
  minSceneMs: 1000,
} as const;

const toFrames = (ms: number) => Math.round((ms / 1000) * FPS);
export const framesToMs = (f: number) => (f * 1000) / FPS;

/** A stretch of a recording, in milliseconds. */
export type Span = [from: number, to: number];
/** One stretch of trimmed footage and how long it lasts in the video. In order, and covering all of the footage. */
export interface Pace { fromMs: number; toMs: number; outMs: number }

/** The still stretches ingest measured, cut to the trimmed footage and timed from its start. Older recordings have none. */
export function stillsIn(metadata: unknown, trimStartMs: number, trimmedMs: number): Span[] {
  const raw = (metadata as { stills?: unknown } | null)?.stills;
  if (!Array.isArray(raw)) return [];
  const out: Span[] = [];
  let at = 0;
  for (const x of raw as unknown[]) {
    if (!Array.isArray(x) || !Number.isFinite(x[0]) || !Number.isFinite(x[1])) return [];
    const from = Math.max(at, (x[0] as number) - trimStartMs), to = Math.min(trimmedMs, (x[1] as number) - trimStartMs);
    if (to - from > TIMING.stillMs) { out.push([from, to]); at = to; }
  }
  return out;
}
/** Where a moment of the trimmed footage lands in the scene. */
export function outAt(pace: Pace[], ms: number): number {
  let out = 0;
  for (const p of pace) {
    if (ms < p.toMs) return out + (Math.max(0, ms - p.fromMs) / (p.toMs - p.fromMs)) * p.outMs;
    out += p.outMs;
  }
  return out;
}
/** The moment of the trimmed footage on screen at a time in the scene. */
export function sourceAt(pace: Pace[], ms: number): number {
  let out = 0;
  for (const p of pace) {
    if (ms < out + p.outMs) return p.fromMs + (Math.max(0, ms - out) / p.outMs) * (p.toMs - p.fromMs);
    out += p.outMs;
  }
  return pace.at(-1)?.toMs ?? 0;
}

export interface SceneFit { ok: true; pace: Pace[]; footageFrames: number; holdFrames: number; frames: number; narrationAtMs: number }
export interface SceneMisfit { ok: false; reason: "footage_short" | "footage_long" | "footage_empty"; footageMs: number; narrationMs: number; offByMs: number }

/**
 * Decides one scene's length from its real footage and real narration. Time comes out of the stretches where nothing
 * happens first, then the busy ones are sped up. Spare time goes back to the last still stretch, usually the result.
 */
export function fitScene(footageMs: number, narrationMs: number | null, stills: Span[] = []): SceneFit | SceneMisfit {
  const miss = (reason: SceneMisfit["reason"], offByMs: number): SceneMisfit => ({ ok: false, reason, footageMs, narrationMs: narrationMs ?? 0, offByMs: Math.ceil(offByMs) });
  if (footageMs < TIMING.minSceneMs) return miss("footage_empty", TIMING.minSceneMs - footageMs);
  const parts: { from: number; to: number; still: boolean; keep: number }[] = [];
  let at = 0;
  const add = (to: number, still: boolean) => { if (to > at) { parts.push({ from: at, to, still, keep: 0 }); at = to; } };
  for (const [from, to] of stills) { add(from, false); add(to, true); }
  add(footageMs, false);
  const still = parts.filter((p) => p.still), length = (p: { from: number; to: number }) => p.to - p.from;
  const busy = footageMs - still.reduce((n, p) => n + length(p), 0);
  for (const p of still) p.keep = Math.min(length(p), narrationMs !== null ? TIMING.stillMs : p === still.at(-1) ? TIMING.silentLastMs : TIMING.silentStillMs);
  const kept = still.reduce((n, p) => n + p.keep, 0);
  let speed: number = still.length ? TIMING.silentSpeed : 1, need = 0;
  if (narrationMs !== null) {
    need = TIMING.leadMs + narrationMs + TIMING.tailMs;
    speed = still.length ? TIMING.paceSpeed : 1;
    let spare = need - kept - busy / speed;
    if (spare < 0) {
      speed = need > kept ? Math.min(TIMING.maxSpeed, busy / (need - kept)) : TIMING.maxSpeed;
      const quiet = kept + busy / speed - need;
      if (quiet > TIMING.maxQuietMs) return miss("footage_long", Math.min(footageMs - TIMING.minSceneMs, (quiet - TIMING.maxQuietMs) * TIMING.maxSpeed));
    } else {
      for (const p of still.toReversed()) { const more = Math.min(spare, length(p) - p.keep); p.keep += more; spare -= more; }
      const slower = Math.min(spare, busy - busy / speed);
      if (busy > 0) speed = busy / (busy / speed + slower);
      if (spare - slower > TIMING.maxHoldMs) return miss("footage_short", spare - slower - TIMING.maxHoldMs);
    }
  }
  const pace = parts.map((p): Pace => ({ fromMs: p.from, toMs: p.to, outMs: p.still ? p.keep : length(p) / speed }));
  const footageFrames = Math.floor((pace.reduce((n, p) => n + p.outMs, 0) / 1000) * FPS + 1e-6);
  const frames = Math.max(footageFrames, Math.ceil((need / 1000) * FPS));
  return { ok: true, pace, footageFrames, holdFrames: frames - footageFrames, frames, narrationAtMs: TIMING.leadMs };
}

/**
 * How long to record for. The real voice comes later and may be slower than the estimate. Still parts of
 * extra footage are cut and the rest is sped up, but a take that's too short has to be recorded again, so this leans long.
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

/** Long enough to read once at an easy pace. */
export const readingMs = (text: string, min = 2500, max = 5000) =>
  Math.min(max, Math.max(min, 600 + text.trim().split(/\s+/).filter(Boolean).length * 300));

/** Bump when the template changes how the same inputs look. */
export const TEMPLATE = "walkthrough-3";
export interface VideoText { opening: string; closing: string; callToAction: string; site: string; /** Where to act, without the scheme. "" means the site. */ link: string; /** Shown when the script has a simulated customer. */ disclosure?: string }
/** Used only when the founder picked what viewers should do and wrote no words of their own. */
export const CTA_WORDING: Record<CtaKind, string> = { "": "", demo: "Book a demo", register: "Register today", free: "Sign up for a free account", paid: "Start your paid plan", contact: "Talk to us" };
export const ctaWording = (o: { callToAction: string; ctaKind?: CtaKind }) => o.callToAction.trim() || CTA_WORDING[o.ctaKind ?? ""];
const shortLink = (url: string) => {
  try { const u = new URL(url); return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`; } catch { return ""; }
};
/**
 * The scene that gets the early call to action: the last one before the close that shows a result, since that's
 * when a viewer has a reason to act. With no result claimed, the scene before the close. None for very short videos.
 */
export function ctaSceneIndex(scenes: readonly { claimsOutcome: boolean }[]): number | null {
  if (scenes.length < 3) return null;
  const before = scenes.slice(0, -1), shown = before.map((s) => s.claimsOutcome).lastIndexOf(true);
  return shown >= 0 ? shown : before.length - 1;
}
export function videoText(o: { title: string; openingLine?: string; closingLine?: string; callToAction: string; ctaKind?: CtaKind; ctaUrl?: string; applicationUrl: string; narrations?: string[] }): VideoText {
  let site = "";
  try { site = new URL(o.applicationUrl).hostname.replace(/^www\./, ""); } catch { /* No address was given. */ }
  const disclosure = o.narrations?.some(isDialogue) ? { disclosure: DISCLOSURE } : {};
  return { opening: o.openingLine?.trim() || o.title.trim(), closing: o.closingLine?.trim() || o.title.trim(), callToAction: ctaWording(o), site, link: shortLink(o.ctaUrl ?? ""), ...disclosure };
}
export function cardFrames(t: VideoText) {
  return { opening: toFrames(readingMs(t.opening, 1900, 2800)), ending: toFrames(readingMs(`${t.closing} ${t.callToAction} ${t.link || t.site}`, 2800, 3800)) };
}
export const totalMs = (sceneFrames: number[], t: VideoText) => {
  const c = cardFrames(t);
  return framesToMs(c.opening + c.ending + sceneFrames.reduce((a, b) => a + b, 0));
};
