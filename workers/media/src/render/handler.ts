import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { alignment, BlockedError, JobError, renderManifest, sceneFraming, sceneSpec, type Json, type RenderManifest } from "@brag/contracts";
import { loadArtifact, saveArtifact, type Db, type Job, type JobContext } from "@brag/jobs";
import { currentRun, currentSegment, endCard, type SceneInput } from "../currency.ts";
import { grayFrames, must, probe, SAFE_INPUT, stillEnds, withTemp } from "../ffmpeg.ts";
import { readBrief } from "../inputs.ts";
import { planCamera } from "./camera.ts";
import { buildCues, toSrt, toVtt } from "./captions.ts";
import { checkVideo } from "./qa.ts";
import { LIMITS, type Look, type PlannedScene, type Renderer } from "./renderer.ts";
import { explainMismatch, fitScene, isMismatch, readingMs } from "./timing.ts";

const DEFAULT_LOOK: Look = { name: "", background: "#0F1216", text: "#F4F6FA", accent: "#4C7DFF", openingLine: "", closingLine: "", logo: null };
const list = (names: string[]) => names.join("; ");

/** Reads the project's current inputs. Every query is limited to the job's own workspace and project. */
async function gather(db: Db, job: Job, silent: boolean, production: boolean) {
  const own = <T extends { eq(c: string, v: string): T }>(q: T) => q.eq("workspace_id", job.workspace_id).eq("project_id", job.project_id);
  const need = <R extends { data: unknown; error: unknown }>(r: R): NonNullable<R["data"]> => { if (r.error || r.data == null) throw new JobError("inputs_unavailable", "The project's details couldn't be read.", true); return r.data as NonNullable<R["data"]>; };
  const version = need(await own(db.from("storyboard_versions").select("id,title,concept_id,status").eq("id", job.storyboard_version_id ?? "")).single());
  if (version.status !== "approved") throw new JobError("script_not_approved", "The script changed after this video was started. Approve it, then try again.");
  const rows = need(await db.from("scenes").select("*").eq("workspace_id", job.workspace_id).eq("storyboard_version_id", version.id).order("position"));
  const scenes = rows.map((r) => {
    const spec = sceneSpec.safeParse(r.spec);
    if (!spec.success) throw new JobError("invalid_scene", `Scene ${r.position + 1} has settings Brag can't use. Save the script again.`);
    return { spec: spec.data, input: { sceneKey: r.scene_key, title: r.title, narration: r.narration, captureHash: r.capture_hash, narrationHash: r.narration_hash, onScreenText: spec.data.onScreenText } satisfies SceneInput };
  });
  const [runRows, segmentRows, brief, project] = await Promise.all([
    own(db.from("scene_runs").select("id,scene_key,capture_hash,finished_at,video_artifact_id,scene_framing(trim_start_ms,trim_end_ms,focus)")).in("mode", ["guided", "capture"]).eq("outcome", "passed").order("finished_at", { ascending: false }).then(need),
    own(db.from("voiceover_segments").select("*")).order("created_at", { ascending: false }).then(need),
    readBrief(db, job),
    db.from("projects").select("brand_kit_id").eq("id", job.project_id).eq("workspace_id", job.workspace_id).single().then(need),
  ]);
  const runs = runRows.map((r) => {
    const saved = Array.isArray(r.scene_framing) ? r.scene_framing[0] : r.scene_framing;
    const framing = sceneFraming.safeParse(saved ? { trimStartMs: saved.trim_start_ms, trimEndMs: saved.trim_end_ms, focus: saved.focus } : {});
    return { id: r.id, sceneKey: r.scene_key, captureHash: r.capture_hash, finishedAt: r.finished_at, videoArtifactId: r.video_artifact_id, framing: framing.success ? framing.data : null };
  });
  const usable = runs.flatMap((r) => (r.framing ? [{ ...r, framing: r.framing }] : []));
  // Test voices never reach a real customer's video.
  const segments = segmentRows.filter((s) => !(production && s.provider === "fixture"))
    .map((s) => ({ id: s.id, sceneKey: s.scene_key, narrationHash: s.narration_hash, inputText: s.input_text, voiceId: s.voice_id, createdAt: s.created_at, artifactId: s.artifact_id, provider: s.provider, alignment: s.alignment }));
  const brand = project.brand_kit_id ? need(await db.from("brand_kits").select("*").eq("id", project.brand_kit_id).eq("workspace_id", job.workspace_id).single()) : null;

  const chosen = scenes.map(({ spec, input }, i) => ({ spec, input, number: i + 1, run: currentRun(input, usable), segment: silent || !input.narration.trim() ? null : currentSegment(input, segments, brief) }));
  const missing = chosen.filter((c) => !c.run).map((c) => `scene ${c.number}, “${c.input.title}”`);
  if (missing.length) throw new BlockedError("missing_captures", `Record these first: ${list(missing)}.`);
  if (!silent) {
    const unvoiced = chosen.filter((c) => c.input.narration.trim() && !c.segment).map((c) => `scene ${c.number}, “${c.input.title}”`);
    if (unvoiced.length) throw new BlockedError("missing_narration", `Generate narration for these first: ${list(unvoiced)}.`);
    if (chosen.every((c) => !c.segment)) throw new BlockedError("missing_narration", "No scene has a script to narrate. Add one, or make the silent version.");
  }
  return { version, brief, brand, chosen: chosen.map((c) => ({ ...c, run: c.run! })) };
}

async function loadLogo(db: Db, job: Job, path: string | null): Promise<Uint8Array | null> {
  if (!path) return null;
  if (!path.startsWith(`${job.workspace_id}/`) || path.includes("..")) throw new JobError("logo_missing", "The brand kit's logo couldn't be read. Upload it again.");
  const { data, error } = await db.storage.from("brand").download(path);
  if (error) throw new JobError("logo_missing", "The brand kit's logo couldn't be read. Upload it again.", true);
  if (data.size > 2 * 1024 * 1024) throw new JobError("logo_too_large", "The brand kit's logo is larger than 2 MB.");
  return new Uint8Array(await data.arrayBuffer());
}

export const renderHandler = (renderer: Renderer, options: { production: boolean }) => (ctx: JobContext<"render_video">) => withTemp(async (dir) => {
  const { db, job, signal, log, payload: { silent } } = ctx;
  const { version, brief, brand, chosen } = await gather(db, job, silent, options.production);
  await log("render.inputs", silent ? "Making a silent version: no narration, no captions" : "Checking recordings and narration");

  const scenes: PlannedScene[] = [], problems: string[] = [];
  for (const c of chosen) {
    signal.throwIfAborted();
    const video = await loadArtifact(db, job, c.run.videoArtifactId!);
    if (video.row.kind !== "scene_video" || video.body.byteLength > LIMITS.inputBytes) throw new JobError("recording_invalid", `The recording for scene ${c.number} can't be used. Record it again.`);
    const footage = join(dir, `scene-${c.number}.mp4`);
    await writeFile(footage, video.body);
    const p = await probe(footage, signal);
    if (!p?.video || p.video.width !== 1920 || p.video.height !== 1080 || Math.abs(p.video.fps - 30) > 0.01 || p.durationMs > LIMITS.footageMs) throw new JobError("recording_invalid", `The recording for scene ${c.number} can't be used. Record it again.`);

    let narration: string | null = null, narrationMs: number | null = null, words: ReturnType<typeof alignment.parse>["words"] = [];
    if (c.segment) {
      const audio = await loadArtifact(db, job, c.segment.artifactId);
      narration = join(dir, `voice-${c.number}`);
      await writeFile(narration, audio.body);
      const a = await probe(narration, signal), timed = alignment.safeParse(c.segment.alignment);
      if (audio.row.kind !== "voice_audio" || !a?.audio || a.durationMs <= 0) throw new JobError("narration_invalid", `The narration for scene ${c.number} can't be used. Generate it again.`);
      if (!timed.success || !timed.data.words.length) throw new JobError("timings_missing", `The narration for scene ${c.number} has no word timings, so captions can't be made. Generate it again.`);
      narrationMs = a.durationMs; words = timed.data.words;
    }
    const labels = c.spec.onScreenText;
    const timing = fitScene({ footageMs: p.durationMs, ...c.run.framing, narrationMs, readMs: labels.length ? labels.reduce((t, l) => t + readingMs(l) + 650, 0) : 0, still: stillEnds(await grayFrames(footage, 10, signal), 10, p.durationMs) });
    if (isMismatch(timing)) { problems.push(explainMismatch({ number: c.number, title: c.input.title }, timing)); continue; }
    scenes.push({ footage, narration, timing, camera: planCamera(c.run.framing.focus, timing), onScreenText: labels, cues: buildCues(words, timing.narrationStartMs, timing.durationMs) });
  }
  if (problems.length) throw new BlockedError("timing_mismatch", problems.join(" "));
  const contentMs = scenes.reduce((t, s) => t + s.timing.durationMs, 0);
  if (contentMs > LIMITS.contentMs) throw new JobError("too_long", `The scenes add up to ${Math.ceil(contentMs / 1000)} seconds. The limit is ${LIMITS.contentMs / 1000}. Trim or remove a scene.`);

  const manifest: RenderManifest = renderManifest.parse({
    storyboardVersionId: version.id, brandKitId: brand?.id ?? null, brandRevision: brand?.revision ?? null, silent,
    scenes: chosen.map((c) => ({ sceneKey: c.input.sceneKey, sceneRunId: c.run.id, videoArtifactId: c.run.videoArtifactId!, framing: c.run.framing, captureHash: c.input.captureHash, narrationHash: c.input.narrationHash, voiceSegmentId: c.segment?.id ?? null })),
  });
  const ending = endCard(brief), fixture = chosen.some((c) => c.segment?.provider === "fixture");
  const look: Look = brand ? { name: brand.name, background: brand.background_color, text: brand.text_color, accent: brand.primary_color, openingLine: brand.opening_line, closingLine: brand.closing_line, logo: await loadLogo(db, job, brand.logo_path) } : DEFAULT_LOOK;

  const made = await renderer.render({ title: version.title, look, ...ending, scenes, silent, stamp: fixture ? "Fixture voice, test only" : null }, { dir, signal, onStage: (m) => log("render.stage", m) });
  await log("render.check", "Checking the finished file");
  const qa = await checkVideo(made.file, { durationMs: made.durationMs, frames: made.frames, sceneStartsMs: made.sceneStartsMs, contentEndMs: made.sceneStartsMs.at(-1)! + scenes.at(-1)!.timing.durationMs, silent, narrated: scenes.some((s) => s.narration), captionProblems: made.captionProblems, captions: made.cues.length }, signal);
  if (!qa.passed) {
    const why = qa.checks.filter((c) => !c.passed);
    await log("render.check_failed", why.map((c) => c.detail).join(" "), { checks: why } as Json, "error");
    throw new JobError("quality_check_failed", `The finished video didn't pass its check. ${why.map((c) => c.detail).join(" ")}`);
  }

  await log("render.save", "Saving the video");
  const poster = join(dir, "poster.png");
  await must("ffmpeg", ["-v", "error", ...SAFE_INPUT, "-ss", (made.posterMs / 1000).toFixed(3), "-i", made.file, "-frames:v", "1", "-y", poster], signal, "poster_failed", "The cover image couldn't be made.");
  const text = (s: string) => new TextEncoder().encode(s), label = { silent, fixtureVoice: fixture };
  const save = async (kind: string, body: Uint8Array, mimeType: string, more: object = {}) => { signal.throwIfAborted(); return (await saveArtifact(db, job, { kind, body, mimeType, metadata: label, ...more })).id; };
  const videoId = await save("render_video", await readFile(made.file), "video/mp4", { width: 1920, height: 1080, durationMs: made.durationMs, metadata: { ...label, renderer: renderer.id, endCard: ending, sceneStartsMs: made.sceneStartsMs, holds: scenes.map((s) => s.timing.holdMs), rates: scenes.map((s) => s.timing.rate) } });
  const posterId = await save("render_poster", await readFile(poster), "image/png", { width: 1920, height: 1080 });
  const captions = made.cues.length > 0;
  const srtId = captions ? await save("captions_srt", text(toSrt(made.cues)), "application/x-subrip") : null;
  const vttId = captions ? await save("captions_vtt", text(toVtt(made.cues)), "text/vtt", { metadata: { ...label, cues: made.cues } }) : null;
  const scriptId = await save("script_text", text(`${version.title}\n\n${chosen.map((c) => `${c.number}. ${c.input.title}\n${c.input.narration.trim() || "(no narration)"}\n`).join("\n")}`), "text/plain");
  const boardId = await save("storyboard_json", text(JSON.stringify({ title: version.title, conceptId: version.concept_id, scenes: chosen.map((c) => c.spec) }, null, 2)), "application/json");

  const hash = createHash("sha256").update(JSON.stringify([renderer.id, manifest, ending])).digest("hex");
  for (let i = 0; i < 5; i++) {
    const { data: last } = await db.from("renders").select("version").eq("project_id", job.project_id).order("version", { ascending: false }).limit(1).maybeSingle();
    const { data, error } = await db.from("renders").insert({ workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, storyboard_version_id: version.id, version: (last?.version ?? 0) + 1,
      manifest, inputs_hash: hash, video_artifact_id: videoId, poster_artifact_id: posterId, srt_artifact_id: srtId, vtt_artifact_id: vttId, script_artifact_id: scriptId, storyboard_artifact_id: boardId, qa }).select("id").single();
    if (data) return { renderId: data.id, artifactId: videoId };
    if (error.code !== "23505") break;
    // An earlier attempt of this same job may already have finished saving; otherwise another video took the number.
    const { data: mine } = await db.from("renders").select("id,video_artifact_id").eq("job_id", job.id).maybeSingle();
    if (mine) return { renderId: mine.id, artifactId: mine.video_artifact_id };
  }
  throw new JobError("render_not_saved", "The finished video couldn't be recorded.", true);
});
