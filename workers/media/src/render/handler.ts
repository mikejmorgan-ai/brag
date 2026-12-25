import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlockedError, JobError, sceneSpec, type JobResult } from "@brag/contracts";
import { loadArtifact, saveArtifact, type ArtifactInput, type Db, type JobContext } from "@brag/jobs";
import { toSrt, toVtt } from "../compose/captions.ts";
import { CanvasRenderer } from "../compose/canvas-renderer.ts";
import type { Composition, Renderer } from "../compose/types.ts";
import { hasMediaTools } from "../media/run.ts";
import { probe } from "../media/probe.ts";
import { cardFrames, framesToMs, TEMPLATE, ctaSceneIndex } from "@brag/contracts/rules";
import { loadInputs, type RenderInputs } from "./inputs.ts";
import { checkRender } from "./qa.ts";

const PREFIX = "brag-media-";
const MAX_OUTPUT_BYTES = 400 * 1024 * 1024;
export interface RenderDeps { renderer?: Renderer; tools?: () => Promise<boolean> }

export const renderVideoHandler = (deps: RenderDeps = {}) => async (ctx: JobContext<"render_video">): Promise<JobResult<"render_video">> => {
  const { db, job, signal, log, payload } = ctx;
  if (!(await (deps.tools ?? hasMediaTools)())) throw new BlockedError("ffmpeg_unavailable");
  // A retry after the row was saved must not make a second version.
  const done = await db.from("renders").select("id,video_artifact_id").eq("job_id", job.id).maybeSingle();
  if (done.data) return { renderId: done.data.id, artifactId: done.data.video_artifact_id };

  const inputs = await loadInputs(db, job, payload.silent);
  await log("render.planned", `${inputs.scenes.length} ${inputs.scenes.length === 1 ? "scene" : "scenes"}, ${(inputs.plannedMs / 1000).toFixed(1)} seconds${payload.silent ? ", without a voice" : ""}`);
  const dir = await mkdtemp(join(tmpdir(), `${PREFIX}render-`));
  const saved: { id: string; path: string }[] = [];
  let kept = false;
  try {
    const composition = await gather(ctx, inputs, dir);
    await log("render.gathered", "Recordings and narration checked");
    const report = await (deps.renderer ?? new CanvasRenderer()).render(composition, { signal, onScene: (i) => log("render.scene", `Drew scene ${i + 1} of ${inputs.scenes.length}`) });
    await log("render.encoded", `Encoded ${(framesToMs(report.frames) / 1000).toFixed(1)} seconds of video in ${report.seconds.toFixed(0)} seconds`, { frames: report.frames, seconds: report.seconds });
    if ((await stat(report.videoPath)).size > MAX_OUTPUT_BYTES) throw new JobError("video_too_large", "The finished video was too large to store. Make it shorter.");

    const cards = cardFrames(inputs.text);
    const qa = await checkRender({
      report, signal, silent: payload.silent || inputs.scenes.every((s) => !s.voice), music: payload.music, captionsExpected: inputs.scenes.some((s) => s.voice?.words?.length),
      expectedFrames: cards.opening + cards.ending + inputs.scenes.reduce((n, s) => n + s.fit.frames, 0),
      owned: await checkOwnership(db, ctx.job, inputs), current: await checkCurrent(ctx, inputs),
    });
    for (const c of qa.checks) if (!c.passed) await log("render.check_failed", `Check failed (${c.id}): ${c.detail}`, {}, "error");
    if (!qa.passed) throw new JobError("qa_failed", `The finished video failed Brag's own checks, so it wasn't saved. ${qa.checks.filter((c) => !c.passed).map((c) => c.detail).join(". ")}.`);
    await log("render.checked", `All ${qa.checks.length} checks passed`);

    const save = async (a: ArtifactInput) => { signal.throwIfAborted(); const r = await saveArtifact(db, job, a); saved.push(r); return r.id; };
    const text = (kind: string, mimeType: string, body: string) => save({ kind, mimeType, body: new TextEncoder().encode(body) });
    const ms = Math.round(framesToMs(report.frames));
    const untimed = inputs.scenes.filter((s) => s.voice && !s.voice.words?.length).map((s) => s.position + 1);
    const video = await save({ kind: "render_video", mimeType: "video/mp4", body: new Uint8Array(await readFile(report.videoPath)), width: 1920, height: 1080, durationMs: ms,
      // The manifest contract has no place for these yet. The app needs them to tell whether a render is current.
      metadata: { template: TEMPLATE, videoText: { ...inputs.text }, silent: payload.silent, music: payload.music, scenesWithoutCaptionTimings: untimed, sceneStartsMs: report.sceneStarts.map((f) => Math.round(framesToMs(f))) } });
    const poster = await save({ kind: "render_poster", mimeType: "image/jpeg", body: report.poster.jpeg, width: 1920, height: 1080, sceneKey: inputs.scenes[report.poster.scene]!.spec.sceneKey });
    const srt = report.cues.length ? await text("captions_srt", "application/x-subrip", toSrt(report.cues)) : null;
    const vtt = report.cues.length ? await text("captions_vtt", "text/vtt", toVtt(report.cues)) : null;
    const script = await text("script_text", "text/plain", scriptText(inputs));
    const board = await text("storyboard_json", "application/json", JSON.stringify(inputs.storyboard, null, 2));

    signal.throwIfAborted();
    for (let attempt = 0; attempt < 3; attempt++) {
      const last = await db.from("renders").select("version").eq("project_id", job.project_id).order("version", { ascending: false }).limit(1).maybeSingle();
      const row = await db.from("renders").insert({
        workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, storyboard_version_id: inputs.manifest.storyboardVersionId, version: (last.data?.version ?? 0) + 1,
        manifest: inputs.manifest, inputs_hash: inputs.inputsHash, qa, video_artifact_id: video, poster_artifact_id: poster, srt_artifact_id: srt, vtt_artifact_id: vtt, script_artifact_id: script, storyboard_artifact_id: board,
      }).select("id").single();
      if (!row.error) { kept = true; return { renderId: row.data.id, artifactId: video }; }
      // Another render of this project took the same version number.
      if (row.error.code !== "23505") break;
    }
    throw new JobError("render_record_failed", "The finished video couldn't be recorded.", true);
  } finally {
    await rm(dir, { recursive: true, force: true });
    if (!kept && saved.length) {
      await db.storage.from("artifacts").remove(saved.map((s) => s.path));
      await db.from("artifacts").delete().in("id", saved.map((s) => s.id));
    }
  }
};

/** Downloads by artifact ID, then checks each file against what its record says before anything is drawn. */
async function gather(ctx: JobContext<"render_video">, inputs: RenderInputs, dir: string): Promise<Composition> {
  const { db, job, signal } = ctx;
  const fetchTo = async (id: string, name: string) => {
    signal.throwIfAborted();
    const { row, body } = await loadArtifact(db, job, id);
    const file = join(dir, `${name}.${row.path.split(".").pop()!.replace(/[^a-z0-9]/g, "")}`);
    await writeFile(file, body);
    return { file, p: await probe(file, signal) };
  };
  const scenes: Composition["scenes"] = [];
  const asks = ctaSceneIndex(inputs.scenes.map((s) => s.spec));
  for (const [i, s] of inputs.scenes.entries()) {
    const v = await fetchTo(s.run.videoId, `scene-${i}`);
    if (v.p.video?.codec !== "h264" || v.p.video.width !== 1920 || v.p.video.height !== 1080 || v.p.durationMs + 150 < s.framing.trimStartMs + s.trimmedMs)
      throw new JobError("recording_invalid", `Scene ${s.position + 1}, "${s.spec.title}": its recording isn't in the expected format. Record it again.`);
    const a = s.voice && await fetchTo(s.voice.artifactId, `voice-${i}`);
    if (a && (!a.p.audio || Math.abs(a.p.durationMs - s.voice!.durationMs) > 150)) throw new JobError("narration_invalid", `Scene ${s.position + 1}, "${s.spec.title}": its narration file doesn't match its record. Generate it again.`);
    scenes.push({ title: s.spec.title, file: v.file, trimStartMs: s.framing.trimStartMs, footageMs: s.trimmedMs, pace: s.fit.pace, footageFrames: s.fit.footageFrames, holdFrames: s.fit.holdFrames, frames: s.fit.frames,
      focus: s.framing.focus, maxZoom: s.spec.camera.maxZoom, labels: s.spec.onScreenText, cta: i === asks, events: s.run.events,
      narration: a ? { file: a.file, atMs: s.fit.narrationAtMs, durationMs: s.voice!.durationMs } : null, words: s.voice?.words?.length ? s.voice.words : null });
  }
  let logoPath: string | null = null;
  if (inputs.brand?.logoPath) {
    if (!inputs.brand.logoPath.startsWith(`${job.workspace_id}/`)) throw new JobError("ownership", "A file this job needs doesn't belong to this workspace.");
    const logo = await db.storage.from("brand").download(inputs.brand.logoPath);
    if (logo.error) throw new JobError("logo_missing", "The brand kit's logo couldn't be read. Upload it again.");
    logoPath = join(dir, "logo");
    await writeFile(logoPath, new Uint8Array(await logo.data.arrayBuffer()));
  }
  const cards = cardFrames(inputs.text);
  return { text: inputs.text, brand: inputs.brand && { ...inputs.brand, logoPath }, openingFrames: cards.opening, endingFrames: cards.ending, scenes, music: ctx.payload.music, workDir: dir };
}

async function checkOwnership(db: Db, job: JobContext["job"], inputs: RenderInputs) {
  const ids = [...new Set(inputs.scenes.flatMap((s) => [s.run.videoId, ...(s.voice ? [s.voice.artifactId] : [])]))];
  const { data } = await db.from("artifacts").select("id").in("id", ids).eq("workspace_id", job.workspace_id).eq("project_id", job.project_id).not("verified_at", "is", null);
  return { passed: data?.length === ids.length, detail: `${data?.length ?? 0} of ${ids.length} source files belong to this project` };
}
/** Reads the inputs again after the long render: anything edited meanwhile makes this video out of date before it's saved. */
async function checkCurrent({ db, job, payload }: JobContext<"render_video">, inputs: RenderInputs) {
  const again = await loadInputs(db, job, payload.silent).catch((e: unknown) => { if (e instanceof BlockedError || e instanceof JobError) return null; throw e; });
  const passed = again?.inputsHash === inputs.inputsHash;
  return { passed, detail: passed ? "Matches the approved script and current inputs" : "Something was edited while this was rendering. Render again" };
}

export function scriptText(inputs: Pick<RenderInputs, "title" | "scenes" | "text">): string {
  const scenes = inputs.scenes.map((s) => { const x = sceneSpec.parse(s.spec); return [`${s.position + 1}. ${x.title}`, x.narration.trim() || "(No narration)", ...x.onScreenText.map((t) => `On screen: ${t}`)].join("\n"); });
  return [inputs.title, `Opening: ${inputs.text.opening}`, ...scenes, `Ending: ${[inputs.text.closing, inputs.text.callToAction, inputs.text.site].filter(Boolean).join(" / ")}`].join("\n\n") + "\n";
}

/** Removes work folders left by a worker that was killed outright. */
export async function sweepTemp(olderThanMs = 2 * 3_600_000) {
  for (const name of await readdir(tmpdir())) {
    if (!name.startsWith(PREFIX)) continue;
    const path = join(tmpdir(), name), info = await stat(path).catch(() => null);
    if (info && Date.now() - info.mtimeMs > olderThanMs) await rm(path, { recursive: true, force: true });
  }
}
