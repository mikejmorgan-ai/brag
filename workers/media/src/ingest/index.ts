import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { BlockedError, JobError, type JobResult, type SceneFailure } from "@brag/contracts";
import { saveArtifact, type Db, type Job, type JobContext } from "@brag/jobs";
import { OUTPUT, RECORDING } from "./limits.ts";
import { normalize, probe, RejectedRecording, type Tools } from "./media.ts";
import { run } from "./run.ts";

export { RECORDING, OUTPUT } from "./limits.ts";
type Result = JobResult<"process_recording">;
const TOOLS: Tools = { ffmpeg: "ffmpeg", ffprobe: "ffprobe" };

/** Exactly <workspace>/<project>/<name>.webm|mp4 for this job's own project. No other shape is ever requested. */
export function ownUploadPath(job: Pick<Job, "workspace_id" | "project_id">, path: string): string {
  const [ws, project, name, ...rest] = path.split("/");
  if (ws !== job.workspace_id || project !== job.project_id || rest.length || !/^[A-Za-z0-9_-]{1,100}\.(webm|mp4)$/.test(name ?? ""))
    throw new JobError("invalid_upload", "This upload doesn't belong to this project.");
  return path;
}

/** For the media worker's `unavailable` report: null when FFmpeg can do this work. */
export async function recordingUnavailable(tools = TOOLS): Promise<"ffmpeg_unavailable" | null> {
  const o = { signal: AbortSignal.timeout(10_000), timeoutMs: 10_000, cwd: tmpdir() };
  try {
    await run(tools.ffprobe, ["-version"], o);
    return /\blibx264\b/.test(await run(tools.ffmpeg, ["-hide_banner", "-encoders"], o)) ? null : "ffmpeg_unavailable";
  } catch { return "ffmpeg_unavailable"; }
}

async function download(db: Db, path: string, to: string, signal: AbortSignal): Promise<number> {
  const { data, error } = await db.storage.from("recordings").download(path, {}, { signal }).asStream();
  if (error) {
    signal.throwIfAborted();
    const status = Number((error as { status?: number; statusCode?: string }).status ?? 0), gone = status === 404 || status === 400;
    throw new JobError(gone ? "recording_missing" : "recording_unreadable", gone ? "The uploaded recording is no longer there. Record or upload this scene again." : "The uploaded recording couldn't be read. Try again.", !gone);
  }
  let bytes = 0;
  const cap = new Transform({ transform(chunk: Buffer, _, done) {
    bytes += chunk.length;
    done(bytes > RECORDING.maxBytes ? new RejectedRecording("This recording is over 500 MB. Record a shorter take or share a single tab.") : null, chunk);
  } });
  try { await pipeline(Readable.fromWeb(data as ReadableStream), cap, createWriteStream(to, { mode: 0o600 }), { signal }); }
  catch (e) {
    signal.throwIfAborted();
    throw e instanceof JobError ? e : new JobError("recording_unreadable", "The uploaded recording couldn't be read. Try again.", true);
  }
  return bytes;
}

export function createProcessRecordingHandler(tools: Tools = TOOLS) {
  return async (ctx: JobContext<"process_recording">): Promise<Result> => {
    const { db, job, signal, log } = ctx;
    const startedAt = new Date().toISOString();
    const path = ownUploadPath(job, ctx.payload.uploadPath);
    const uploads = db.storage.from("recordings");
    const discardUpload = async () => {
      const { error } = await uploads.remove([path]);
      if (error) await log("recording.upload_kept", "The original upload couldn't be deleted yet", {}, "warn");
    };
    if (!job.storyboard_version_id || !job.scene_key) throw new JobError("scene_missing", "This recording isn't linked to a scene.");
    const { storyboard_version_id: versionId, scene_key: sceneKey } = job;

    // An earlier attempt may have saved everything and died before reporting it.
    const { data: done } = await db.from("scene_runs").select("id,video_artifact_id").eq("job_id", job.id).eq("outcome", "passed").not("video_artifact_id", "is", null).limit(1).maybeSingle();
    if (done?.video_artifact_id) { await discardUpload(); return { sceneRunId: done.id, artifactId: done.video_artifact_id }; }

    const { data: scene, error: sceneError } = await db.from("scenes").select("capture_hash").eq("storyboard_version_id", versionId).eq("scene_key", sceneKey).eq("workspace_id", job.workspace_id).maybeSingle();
    if (sceneError) throw new JobError("scene_unreadable", "The scene couldn't be loaded. Try again.", true);
    if (!scene) throw new JobError("scene_missing", "This scene is no longer in the script.");

    const saveRun = async (over: { outcome: "passed"; video_artifact_id: string } | { outcome: "failed"; failure: SceneFailure }) => {
      signal.throwIfAborted();
      const { data, error } = await db.from("scene_runs").insert({
        workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, storyboard_version_id: versionId, scene_key: sceneKey,
        // Brag didn't watch the app, so there are no events to report.
        capture_hash: scene.capture_hash, mode: "guided", timeline: [], started_at: startedAt, ...over,
      }).select("id").single();
      if (error) throw new JobError("scene_run_unsaved", "The recording's result couldn't be saved. Try again.", true);
      return data.id;
    };

    const dir = await mkdtemp(join(tmpdir(), "brag-ingest-"));
    try {
      const raw = join(dir, "upload");
      const bytes = await download(db, path, raw, signal);
      await log("recording.downloaded", "Opened your recording", { bytes });
      const base = { signal, cwd: dir };
      const source = await probe(tools, raw, base);
      await log("recording.probed", `Found ${source.width} × ${source.height} video, ${(source.durationMs / 1000).toFixed(1)} seconds long`, { ...source });
      const video = await normalize(tools, raw, source, base);
      if (video.blankShare >= 0.95) throw new RejectedRecording("The recording is blank. The window you shared may have been minimized, covered or protected. Record the scene again.", "recording_blank");
      if (video.blank.length) await log("recording.blank_parts", "Part of this recording is blank. Watch it before you use it.", { spans: video.blank.map((b) => ({ ...b })) }, "warn");
      await log("recording.normalized", `Converted to ${OUTPUT.width} × ${OUTPUT.height} at ${OUTPUT.fps} frames per second, without sound`, { durationMs: video.durationMs, bytes: (await stat(video.path)).size });

      signal.throwIfAborted();
      const artifact = await saveArtifact(db, job, {
        kind: "scene_video", body: await readFile(video.path), mimeType: "video/mp4", width: OUTPUT.width, height: OUTPUT.height, durationMs: video.durationMs,
        metadata: { mode: "guided", source: { ...source, bytes }, blankSpans: video.blank.map((b) => ({ ...b })), stills: video.stills },
      });
      let sceneRunId: string;
      try { sceneRunId = await saveRun({ outcome: "passed", video_artifact_id: artifact.id }); }
      catch (e) {
        // No run points at this file, so nothing could ever show or delete it.
        await db.from("artifacts").delete().eq("id", artifact.id);
        await db.storage.from("artifacts").remove([artifact.path]);
        throw e;
      }
      await discardUpload();
      return { sceneRunId, artifactId: artifact.id };
    } catch (e) {
      if (e instanceof RejectedRecording && !signal.aborted) {
        await saveRun({ outcome: "failed", failure: { code: "recording_invalid", message: e.message, actionIndex: null } });
        // The verdict is final and founders can't remove uploads themselves, so don't keep their screen on file.
        await discardUpload();
      }
      if (e instanceof BlockedError) await log("recording.upload_kept", "Your upload is kept, so you can check it again later");
      throw e;
    } finally { await rm(dir, { recursive: true, force: true }); }
  };
}
/** Handler for `process_recording`. Register it in the media worker. */
export const processRecordingHandler = createProcessRecordingHandler();
