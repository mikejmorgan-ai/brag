import { createHash } from "node:crypto";
import { z } from "zod";
import { alignment, BlockedError, DURATION_LIMITS, JobError, projectBrief, readVideoPlan, renderManifest, sceneFraming, sceneSpec, timeline, type RenderManifest, type SceneSpec } from "@brag/contracts";
import type { Db, Job } from "@brag/jobs";
import { cardFrames, explainMisfit, fitScene, seconds, stillsIn, TEMPLATE, totalMs, videoText, voiceProblem, type SceneFit, type VideoText } from "@brag/contracts/rules";
import type { Word } from "../compose/types.ts";

export interface RenderScene {
  position: number; spec: SceneSpec; captureHash: string; narrationHash: string;
  run: { id: string; videoId: string; footageMs: number; events: z.infer<typeof timeline> };
  framing: RenderManifest["scenes"][number]["framing"];
  voice: { id: string; artifactId: string; durationMs: number; words: Word[] | null } | null;
  fit: SceneFit; trimmedMs: number;
}
export interface RenderInputs {
  scenes: RenderScene[]; text: VideoText; title: string; storyboard: unknown;
  brand: { id: string; revision: number; primaryColor: string; backgroundColor: string; textColor: string; logoPath: string | null } | null;
  manifest: RenderManifest; inputsHash: string; plannedMs: number;
}
const MAX_SOURCE_BYTES = 500 * 1024 * 1024;
const list = (names: string[]) => names.join("; ");
const fail = () => new JobError("inputs_unreadable", "Brag couldn't read this project's saved work. Try again.", true);

/** Reads exactly what this render will use, scoped to the job's own project, and stops with every reason it can't run. */
export async function loadInputs(db: Db, job: Job, silent: boolean): Promise<RenderInputs> {
  const own = { workspace_id: job.workspace_id, project_id: job.project_id };
  const [version, project, briefRow, runs, segments] = await Promise.all([
    db.from("storyboard_versions").select("id,title,status,concept_id,scenes(scene_key,position,title,narration,spec,capture_hash,narration_hash)").eq("id", job.storyboard_version_id ?? "").match(own).maybeSingle(),
    db.from("projects").select("name,brand_kits(id,workspace_id,revision,primary_color,background_color,text_color,opening_line,closing_line,logo_path)").eq("id", job.project_id).eq("workspace_id", job.workspace_id).maybeSingle(),
    db.from("project_briefs").select("voice_id,pronunciations,call_to_action,cta_kind,cta_url,application_url,video_plan").match(own).maybeSingle(),
    db.from("scene_runs").select("id,scene_key,capture_hash,timeline,video_artifact_id,mode").match(own).eq("outcome", "passed").in("mode", ["guided", "capture"]).not("video_artifact_id", "is", null).order("finished_at", { ascending: false }),
    db.from("voiceover_segments").select("id,scene_key,narration_hash,input_text,voice_id,provider,artifact_id,duration_ms,alignment").match(own).order("created_at", { ascending: false }),
  ]);
  if (version.error || project.error || briefRow.error || runs.error || segments.error) throw fail();
  const v = version.data, p = project.data, b = briefRow.data;
  if (!v || !p || !b) throw new JobError("project_missing", "This project or its script no longer exists.");
  if (v.status !== "approved") throw new JobError("storyboard_not_approved", "The script changed after this was requested. Approve it and render again.");
  const rows = [...v.scenes].sort((x, y) => x.position - y.position);
  if (!rows.length) throw new JobError("no_scenes", "This script has no scenes.");
  const name = (r: { position: number; title: string }) => `Scene ${r.position + 1}, "${r.title}"`;

  // Contract rule 5: the newest recording whose capture hash equals the scene's.
  const found = rows.map((r) => ({ r, run: runs.data.find((x) => x.scene_key === r.scene_key && x.capture_hash === r.capture_hash) }));
  const unrecorded = found.filter((x) => !x.run);
  if (unrecorded.length) throw new BlockedError("missing_captures", `These scenes need a recording: ${list(unrecorded.map((x) => name(x.r)))}.`);

  const plan = readVideoPlan(b.video_plan);
  const brief = { voiceId: b.voice_id, customerVoiceId: plan.customerVoiceId, sceneVoices: plan.sceneVoices, pronunciations: projectBrief.shape.pronunciations.catch([]).parse(b.pronunciations) };
  const usable = segments.data.filter((s) => s.provider !== "fixture" || process.env.NODE_ENV !== "production");
  const voices = rows.map((r) => (silent || !r.narration.trim() ? null : usable.find((s) => s.scene_key === r.scene_key && voiceProblem(r, s, brief) === null)));
  if (!silent) {
    const unvoiced = rows.filter((_, i) => voices[i] === undefined);
    if (unvoiced.length && !brief.voiceId) throw new BlockedError("voice_not_selected");
    if (unvoiced.length) throw new BlockedError("missing_narration", `These scenes need current narration: ${list(unvoiced.map(name))}.`);
  }

  const artifactIds = [...found.map((x) => x.run!.video_artifact_id!), ...voices.flatMap((x) => (x ? [x.artifact_id] : []))];
  const [artifacts, framings] = await Promise.all([
    db.from("artifacts").select("id,kind,bytes,duration_ms,width,height,metadata").match(own).not("verified_at", "is", null).in("id", artifactIds),
    db.from("scene_framing").select("scene_run_id,trim_start_ms,trim_end_ms,focus").eq("workspace_id", job.workspace_id).in("scene_run_id", found.map((x) => x.run!.id)),
  ]);
  if (artifacts.error || framings.error) throw fail();
  if (artifacts.data.reduce((n, a) => n + a.bytes, 0) > MAX_SOURCE_BYTES * 2 || artifacts.data.some((a) => a.bytes > MAX_SOURCE_BYTES)) throw new JobError("media_too_large", "The recordings are too large to render together. Record shorter scenes.");

  const misfits: string[] = [];
  const scenes = found.flatMap(({ r, run }, i): RenderScene[] => {
    const video = artifacts.data.find((a) => a.id === run!.video_artifact_id && a.kind === "scene_video"), seg = voices[i] ?? null;
    if (!video?.duration_ms) throw new BlockedError("missing_captures", `${name(r)}: its recording is no longer available. Record it again.`);
    if (seg && !artifacts.data.some((a) => a.id === seg.artifact_id && a.kind === "voice_audio")) throw new BlockedError("missing_narration", `${name(r)}: its narration is no longer available. Generate it again.`);
    const row = framings.data.find((f) => f.scene_run_id === run!.id);
    const framing = sceneFraming.safeParse(row ? { trimStartMs: row.trim_start_ms, trimEndMs: row.trim_end_ms, focus: row.focus } : {});
    if (!framing.success) throw new JobError("framing_invalid", `${name(r)}: its trim or focus settings are invalid. Set them again on the Record page.`);
    const trimmedMs = Math.min(framing.data.trimEndMs ?? video.duration_ms, video.duration_ms) - framing.data.trimStartMs;
    const fit = fitScene(trimmedMs, seg ? seg.duration_ms : null, stillsIn(video.metadata, framing.data.trimStartMs, trimmedMs));
    if (!fit.ok) { misfits.push(explainMisfit(r.position, r.title, fit)); return []; }
    return [{
      position: r.position, spec: sceneSpec.parse(r.spec), captureHash: r.capture_hash, narrationHash: r.narration_hash, framing: framing.data, fit, trimmedMs,
      run: { id: run!.id, videoId: video.id, footageMs: video.duration_ms, events: run!.mode === "guided" ? [] : timeline.catch([]).parse(run!.timeline) },
      voice: seg && { id: seg.id, artifactId: seg.artifact_id, durationMs: seg.duration_ms, words: seg.alignment ? alignment.parse(seg.alignment).words : null },
    }];
  });
  if (misfits.length) throw new BlockedError("timing_mismatch", misfits.join(" "));

  const kit = p.brand_kits;
  if (kit && kit.workspace_id !== job.workspace_id) throw new JobError("ownership", "A file this job needs doesn't belong to this workspace.");
  const noCta = plan.scenes.cta === "never";
  const text = videoText({ title: v.title, openingLine: kit?.opening_line, closingLine: kit?.closing_line, callToAction: noCta ? "" : b.call_to_action, ctaKind: noCta ? "" : projectBrief.shape.ctaKind.catch("").parse(b.cta_kind), ctaUrl: noCta ? "" : b.cta_url, applicationUrl: b.application_url, narrations: rows.map((r) => r.narration) });
  const plannedMs = totalMs(scenes.map((s) => s.fit.frames), text);
  if (plannedMs > DURATION_LIMITS.max * 1000) throw new JobError("video_too_long", `The finished video would run ${seconds(plannedMs)}. The limit is ${DURATION_LIMITS.max} seconds, so shorten the narration or trim footage.`);
  if (plannedMs < DURATION_LIMITS.min * 1000) throw new JobError("video_too_short", `The finished video would run ${seconds(plannedMs)}. It needs at least ${DURATION_LIMITS.min} seconds.`);

  const manifest = renderManifest.parse({
    storyboardVersionId: v.id, silent, brandKitId: kit?.id ?? null, brandRevision: kit?.revision ?? null,
    brand: kit ? { primaryColor: kit.primary_color, backgroundColor: kit.background_color, textColor: kit.text_color, logoPath: kit.logo_path } : null,
    scenes: scenes.map((s) => ({ sceneKey: s.spec.sceneKey, sceneRunId: s.run.id, videoArtifactId: s.run.videoId, framing: s.framing, captureHash: s.captureHash, narrationHash: s.narrationHash, voiceSegmentId: s.voice?.id ?? null })),
  });
  return {
    scenes, text, title: v.title, manifest, plannedMs, storyboard: { title: v.title, conceptId: v.concept_id, scenes: scenes.map((s) => s.spec) },
    brand: kit && { id: kit.id, revision: kit.revision, primaryColor: kit.primary_color, backgroundColor: kit.background_color, textColor: kit.text_color, logoPath: kit.logo_path },
    inputsHash: createHash("sha256").update(JSON.stringify({ manifest, text, template: TEMPLATE, cards: cardFrames(text) })).digest("hex"),
  };
}
