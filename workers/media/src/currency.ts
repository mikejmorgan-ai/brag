import type { FocusRegion, RenderManifest, SceneFraming } from "@brag/contracts";
import { speak, type Pronunciation } from "./pronounce.ts";

/**
 * The one place that decides whether an output still matches its inputs (rule 5 in docs/contracts.md).
 * Pure and free of Node APIs: the media worker uses it to choose inputs and the web app to explain them.
 */
export interface SceneInput { sceneKey: string; title: string; narration: string; captureHash: string; narrationHash: string; onScreenText: readonly string[] }
export interface RunInput { id: string; sceneKey: string; captureHash: string; finishedAt: string; videoArtifactId: string | null; framing: SceneFraming }
export interface SegmentInput { id: string; sceneKey: string; narrationHash: string; inputText: string; voiceId: string; createdAt: string }
export interface VoiceSettings { voiceId: string; pronunciations: readonly Pronunciation[] }
export interface BrandInput { id: string; revision: number }

const newest = <T>(list: T[], at: (t: T) => string) => [...list].sort((a, b) => Date.parse(at(b)) - Date.parse(at(a)))[0] ?? null;

/** Pass only recordings that passed their file check. */
export const currentRun = <T extends RunInput>(scene: SceneInput, runs: readonly T[]): T | null =>
  newest(runs.filter((r) => r.sceneKey === scene.sceneKey && r.captureHash === scene.captureHash && r.videoArtifactId), (r) => r.finishedAt);

export const currentSegment = <T extends SegmentInput>(scene: SceneInput, segments: readonly T[], voice: VoiceSettings): T | null => {
  const text = speak(scene.narration, voice.pronunciations).text;
  return newest(segments.filter((s) => s.sceneKey === scene.sceneKey && s.narrationHash === scene.narrationHash && s.inputText === text && s.voiceId === voice.voiceId), (s) => s.createdAt);
};

export type NarrationState<T> = { state: "none" | "missing" } | { state: "current"; segment: T } | { state: "stale"; segment: T; reason: string };
export function narrationState<T extends SegmentInput>(scene: SceneInput, segments: readonly T[], voice: VoiceSettings): NarrationState<T> {
  if (!scene.narration.trim()) return { state: "none" };
  const now = currentSegment(scene, segments, voice);
  if (now) return { state: "current", segment: now };
  const last = newest(segments.filter((s) => s.sceneKey === scene.sceneKey), (s) => s.createdAt);
  if (!last) return { state: "missing" };
  const reason = last.narrationHash !== scene.narrationHash ? "The script changed after this was generated."
    : last.voiceId !== voice.voiceId ? "A different voice is selected now." : "A pronunciation changed after this was generated.";
  return { state: "stale", segment: last, reason };
}

export type RecordingState<T> = { state: "missing" } | { state: "current" | "stale"; run: T };
export function recordingState<T extends RunInput>(scene: SceneInput, runs: readonly T[]): RecordingState<T> {
  const now = currentRun(scene, runs);
  if (now) return { state: "current", run: now };
  const last = newest(runs.filter((r) => r.sceneKey === scene.sceneKey && r.videoArtifactId), (r) => r.finishedAt);
  return last ? { state: "stale", run: last } : { state: "missing" };
}

/** Text drawn from the brief, kept with the finished file because the manifest has no field for it. */
export interface EndCard { callToAction: string; address: string }
export const endCard = (b: { callToAction: string; applicationUrl: string }): EndCard => {
  let address = ""; try { address = new URL(b.applicationUrl).host.replace(/^www\./, ""); } catch { /* no address saved */ }
  return { callToAction: b.callToAction.trim(), address };
};

export interface RenderInputs {
  storyboardVersionId: string; title: string; scenes: readonly SceneInput[]; runs: readonly RunInput[]; segments: readonly SegmentInput[];
  voice: VoiceSettings; brand: BrandInput | null; endCard: EndCard;
}
export interface RenderedWith { manifest: RenderManifest; endCard: EndCard | null; /** Title and scenes of the version it was made from. */ title: string; scenes: readonly SceneInput[] }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const area = (f: FocusRegion) => [f.startMs, f.endMs, f.x, f.y, f.width, f.height, f.highlight];
const sameFraming = (a: SceneFraming, b: SceneFraming) => a.trimStartMs === b.trimStartMs && a.trimEndMs === b.trimEndMs && same(a.focus.map(area), b.focus.map(area));

/** Everything that changed since a video was made, in plain words. Empty means it's current. */
export function renderChanges(render: RenderedWith, now: RenderInputs): string[] {
  const { manifest: m } = render, out: string[] = [];
  const before = new Map(m.scenes.map((s) => [s.sceneKey, s]));
  if (render.title !== now.title) out.push("The title changed.");
  for (const [i, s] of now.scenes.entries()) {
    const was = before.get(s.sceneKey), name = `Scene ${i + 1}, “${s.title}”`;
    if (!was) { out.push(`${name}, was added.`); continue; }
    before.delete(s.sceneKey);
    const run = currentRun(s, now.runs);
    if (was.captureHash !== s.captureHash) out.push(`${name}: its steps changed, so it needs a new recording.`);
    else if (run?.id !== was.sceneRunId) out.push(`${name}: there's a newer recording.`);
    else if (!sameFraming(was.framing, run.framing)) out.push(`${name}: its trim or focus areas changed.`);
    if (!m.silent) {
      if (was.narrationHash !== s.narrationHash) out.push(`${name}: the script changed.`);
      else if ((s.narration.trim() ? currentSegment(s, now.segments, now.voice)?.id ?? null : null) !== was.voiceSegmentId) out.push(`${name}: the narration or its voice changed.`);
    }
    const old = render.scenes.find((x) => x.sceneKey === s.sceneKey);
    if (old && !same(old.onScreenText, s.onScreenText)) out.push(`${name}: the on-screen text changed.`);
  }
  if (before.size) out.push(before.size === 1 ? "A scene was removed." : `${before.size} scenes were removed.`);
  const old = m.scenes.map((s) => s.sceneKey), kept = now.scenes.map((s) => s.sceneKey).filter((k) => old.includes(k));
  if (!same(kept, old.filter((k) => kept.includes(k)))) out.push("The scene order changed.");
  if ((now.brand?.id ?? null) !== m.brandKitId) out.push("A different brand kit is selected.");
  else if ((now.brand?.revision ?? null) !== m.brandRevision) out.push("The brand kit changed.");
  if (render.endCard && !same(render.endCard, now.endCard)) out.push("The call to action or web address changed.");
  // Anything else in a script edit, such as a silent video's narration, doesn't show in the file.
  return out;
}
