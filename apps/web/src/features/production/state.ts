import type { RenderManifest, SceneFraming } from "@brag/contracts";
import { DURATION_LIMITS } from "@brag/contracts";
import { spokenScript } from "@brag/contracts";
import { explainMisfit, fitScene, seconds, speak, stillsIn, TEMPLATE, totalMs, voiceProblem, type SceneFit, type Span, type VideoText, type VoiceProblem } from "@brag/contracts/rules";

export interface SceneRow { key: string; position: number; title: string; narration: string; captureHash: string; narrationHash: string; onScreenText: string[] }
export interface RunRow { id: string; sceneKey: string; captureHash: string; videoId: string; durationMs: number | null; framing: SceneFraming; metadata?: unknown }
export interface SegmentRow { id: string; sceneKey: string; narrationHash: string; inputText: string; voiceId: string; provider: string; artifactId: string; durationMs: number; hasTimings: boolean; characters: number; costUsd: number | null }
export interface Brief { voiceId: string; customerVoiceId?: string; sceneVoices?: Record<string, string>; pronunciations: { from: string; to: string }[] }
export type NarrationState = "none" | "current" | VoiceProblem;
export interface SceneState extends SceneRow {
  run: RunRow | null; trimmedMs: number | null;
  /** Stretches of the trimmed footage where nothing changes. The render cuts them short. */
  stills: Span[];
  /** What will be spoken when a pronunciation changes it; null when it's the written words. */
  spoken: string | null;
  narrationState: NarrationState;
  /** The current segment, or the newest old one, so earlier audio can still be heard. */
  segment: SegmentRow | null;
  voicedFit: SceneFit | null; silentFit: SceneFit | null;
  /** Why this scene's footage and narration don't fit, with the numbers. */
  misfit: string | null;
}

/** Newest first in, one state per scene out. Nothing here is stored: contract rule 5 says staleness is computed. */
export function sceneStates(scenes: SceneRow[], runs: RunRow[], segments: SegmentRow[], brief: Brief): SceneState[] {
  return scenes.map((s) => {
    const run = runs.find((r) => r.sceneKey === s.key && r.captureHash === s.captureHash) ?? null;
    const trimmedMs = run?.durationMs ? Math.min(run.framing.trimEndMs ?? run.durationMs, run.durationMs) - run.framing.trimStartMs : null;
    const stills = run && trimmedMs !== null ? stillsIn(run.metadata, run.framing.trimStartMs, trimmedMs) : [];
    const mine = segments.filter((x) => x.sceneKey === s.key);
    const problem = (x: SegmentRow | undefined) => voiceProblem({ narration: s.narration, narration_hash: s.narrationHash },
      x && { scene_key: x.sceneKey, narration_hash: x.narrationHash, input_text: x.inputText, voice_id: x.voiceId }, brief);
    const current = mine.find((x) => problem(x) === null);
    const silentScene = !s.narration.trim();
    const narrationState: NarrationState = silentScene ? "none" : current ? "current" : problem(mine[0])!;
    const voiced = trimmedMs !== null && (silentScene || current) ? fitScene(trimmedMs, current && !silentScene ? current.durationMs : null, stills) : null;
    const silent = trimmedMs !== null ? fitScene(trimmedMs, null, stills) : null;
    const spoken = speak(spokenScript(s.narration), brief.pronunciations).text;
    return { ...s, run, trimmedMs, stills, spoken: spoken === s.narration.trim() ? null : spoken, narrationState, segment: silentScene ? null : current ?? mine[0] ?? null,
      voicedFit: voiced?.ok ? voiced : null, silentFit: silent?.ok ? silent : null, misfit: voiced && !voiced.ok ? explainMisfit(s.position, s.title, voiced) : null };
  });
}

export type FixAt = "capture" | "voiceover" | "storyboard" | "project";
export interface Missing { text: string; fix: { at: FixAt; label: string }[] }
export interface Readiness { missing: Missing[]; plannedMs: number | null }
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const names = (s: SceneState[]) => s.map((x) => `scene ${x.position + 1}, "${x.title}"`).join("; ");

/** Everything that would stop a render, in the order a founder would fix it. */
export function readiness(scenes: SceneState[], brief: Brief, text: VideoText, silent: boolean): Readiness {
  const missing: Missing[] = [];
  const unrecorded = scenes.filter((s) => !s.run || s.trimmedMs === null);
  if (unrecorded.length) missing.push({ text: `${plural(unrecorded.length, "scene")} ${unrecorded.length === 1 ? "needs" : "need"} a recording: ${names(unrecorded)}.`, fix: [{ at: "capture", label: "Record" }] });
  const unvoiced = silent ? [] : scenes.filter((s) => s.narrationState !== "none" && s.narrationState !== "current");
  if (unvoiced.length) missing.push(brief.voiceId
    ? { text: `${plural(unvoiced.length, "scene")} ${unvoiced.length === 1 ? "needs" : "need"} current narration: ${names(unvoiced)}.`, fix: [{ at: "voiceover", label: "Generate narration" }] }
    : { text: "No voice has been chosen yet.", fix: [{ at: "voiceover", label: "Choose a voice" }] });
  const fits = scenes.map((s) => (silent ? s.silentFit : s.voicedFit));
  for (const [i, s] of scenes.entries()) {
    if (silent && s.trimmedMs !== null && !fits[i]) { const f = fitScene(s.trimmedMs, null, s.stills); if (!f.ok) missing.push({ text: explainMisfit(s.position, s.title, f), fix: [{ at: "capture", label: "Trim or record again" }] }); }
    if (!silent && s.misfit) missing.push({ text: s.misfit, fix: [{ at: "storyboard", label: "Edit the narration" }, { at: "capture", label: "Trim or record again" }] });
  }
  if (!scenes.length || fits.some((f) => !f)) return { missing, plannedMs: null };
  const plannedMs = totalMs(fits.map((f) => f!.frames), text);
  const fix: Missing["fix"] = [{ at: "storyboard", label: "Edit the script" }, { at: "capture", label: "Trim or record again" }];
  if (plannedMs > DURATION_LIMITS.max * 1000) missing.push({ text: `The video would run ${seconds(plannedMs)}. The limit is ${DURATION_LIMITS.max} seconds.`, fix });
  if (plannedMs < DURATION_LIMITS.min * 1000) missing.push({ text: `The video would run ${seconds(plannedMs)}. It needs at least ${DURATION_LIMITS.min} seconds.`, fix });
  return { missing, plannedMs };
}

export interface RenderFacts { manifest: RenderManifest; contentHash: string | null; template: string | null; text: VideoText | null }
export interface Current { contentHash: string | null; approved: boolean; scenes: SceneState[]; brand: { id: string; revision: number } | null; text: VideoText }
/** Why a finished video no longer matches the project. Empty means it's current. */
export function renderChanges(r: RenderFacts, now: Current): string[] {
  const out: string[] = [], { manifest: m } = r;
  if (r.contentHash !== now.contentHash) out.push("The script or on-screen text changed");
  else if (!now.approved) out.push("The script isn't approved any more");
  const pairs = now.scenes.flatMap((s) => { const used = m.scenes.find((x) => x.sceneKey === s.key); return used ? [{ s, used }] : []; });
  if (pairs.some(({ s, used }) => !s.run || s.run.id !== used.sceneRunId)) out.push("A scene was recorded again or needs a new recording");
  else if (pairs.some(({ s, used }) => JSON.stringify(s.run!.framing) !== JSON.stringify(used.framing))) out.push("A trim or focus area changed");
  if (!m.silent && pairs.some(({ s, used }) => (s.narrationState === "current" ? s.segment!.id : null) !== used.voiceSegmentId)) out.push("The narration, voice or a pronunciation changed");
  if (m.brandKitId !== (now.brand?.id ?? null) || m.brandRevision !== (now.brand?.revision ?? null)) out.push("The brand kit changed");
  else if (r.text && (r.text.callToAction !== now.text.callToAction || r.text.site !== now.text.site || r.text.link !== now.text.link)) out.push("The call to action or app address changed");
  if (r.template !== null && r.template !== TEMPLATE) out.push("Brag's video style was updated");
  return out;
}

export interface Cue { startMs: number; endMs: number; text: string }
export function parseVtt(vtt: string): Cue[] {
  const ms = (t: string) => { const p = t.split(":").map(Number); return Math.round(p.reduce((a, b) => a * 60 + b, 0) * 1000); };
  const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return vtt.replaceAll("\r", "").split("\n\n").flatMap((block) => {
    const rows = block.split("\n"), at = rows.findIndex((x) => x.includes("-->"));
    if (at < 0) return [];
    const [a, b] = rows[at]!.split("-->").map((x) => x.trim().split(/\s/)[0]!);
    return [{ startMs: ms(a!), endMs: ms(b!), text: decode(rows.slice(at + 1).join(" ").trim()) }];
  });
}
export const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** Says only what the provider reported. */
export function costLine(segments: { characters: number; costUsd: number | null }[]): string {
  const known = segments.filter((s) => s.costUsd !== null), chars = segments.reduce((n, s) => n + s.characters, 0).toLocaleString("en-US");
  const total = known.reduce((n, s) => n + s.costUsd!, 0);
  const usd = `about $${total.toFixed(total < 1 ? 3 : 2)}`;
  if (!known.length) return `${chars} characters, cost not known`;
  return known.length === segments.length ? `${chars} characters, ${usd}` : `${chars} characters, ${usd} for ${known.length} of ${segments.length}, the rest not known`;
}
