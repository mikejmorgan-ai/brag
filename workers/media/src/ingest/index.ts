import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { JobError, type JobResult } from "@brag/contracts";
import { saveArtifact, type Db, type JobContext } from "@brag/jobs";
import { inspect, LIMITS, normalize, pictureBox, verify } from "./video.ts";

const BUCKET = "recordings";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
type Ctx = JobContext<"process_recording">;

/** Exactly <workspace>/<project>/<uuid>.<ext> for this job's own workspace and project. No other shape is opened or deleted. */
function ownPath({ job, payload }: Ctx): string {
  const [ws, project, name, ...rest] = payload.uploadPath.split("/");
  if (rest.length || ws !== job.workspace_id || project !== job.project_id || !new RegExp(`^${UUID}\\.(webm|mp4|mov)$`).test(name ?? ""))
    throw new JobError("recording_not_yours", "That recording doesn't belong to this project.");
  return payload.uploadPath;
}

/** Checked at the start and again just before saving, because the script can change while a recording is processed. */
async function approvedScene({ db, job }: Ctx) {
  const outdated = () => new JobError("script_changed", "The script changed after this recording was made. Approve the script, then record the scene again.");
  if (!job.storyboard_version_id || !job.scene_key) throw outdated();
  const version = await db.from("storyboard_versions").select("status").eq("id", job.storyboard_version_id).eq("project_id", job.project_id).maybeSingle();
  if (version.error) throw new JobError("database_unavailable", "Brag couldn't read the script.", true);
  if (version.data?.status !== "approved") throw outdated();
  const scene = await db.from("scenes").select("scene_key,capture_hash").eq("storyboard_version_id", job.storyboard_version_id).eq("scene_key", job.scene_key).maybeSingle();
  if (scene.error) throw new JobError("database_unavailable", "Brag couldn't read the script.", true);
  if (!scene.data) throw outdated();
  return scene.data;
}

async function download({ db, signal }: Ctx, path: string, file: string) {
  const tooBig = () => new JobError("recording_too_large", "This recording is larger than 500 MB. Record a shorter take.");
  const info = await db.storage.from(BUCKET).info(path);
  if (info.error) {
    const gone = [400, 404].includes(Number((info.error as { status?: number }).status));
    throw new JobError("recording_missing", gone ? "The uploaded recording is no longer there. Upload it again." : "The uploaded recording couldn't be read.", !gone);
  }
  if ((info.data.size ?? 0) > LIMITS.bytes) throw tooBig();
  const { data, error } = await db.storage.from(BUCKET).download(path, {}, { signal }).asStream();
  if (error) throw new JobError("recording_missing", "The uploaded recording couldn't be read.", true);
  let bytes = 0;
  const cap = new Transform({ transform(chunk: Buffer, _, done) { bytes += chunk.length; if (bytes > LIMITS.bytes) done(tooBig()); else done(null, chunk); } });
  try { await pipeline(Readable.fromWeb(data as Parameters<typeof Readable.fromWeb>[0]), cap, createWriteStream(file, { mode: 0o600 }), { signal }); }
  catch (e) { signal.throwIfAborted(); throw e instanceof JobError ? e : new JobError("recording_missing", "The uploaded recording couldn't be read.", true); }
}

/**
 * Checks a founder's own recording and saves a clean, constant-rate copy. Brag verifies the file, not what the app did,
 * so the run carries no timeline. Only a passing file creates a run.
 */
export async function processRecordingHandler(ctx: Ctx): Promise<JobResult<"process_recording">> {
  const { db, job, signal, log } = ctx;
  const upload = ownPath(ctx);
  const dir = await mkdtemp(join(tmpdir(), "brag-ingest-"));
  let keepUpload = false;
  try {
    // A previous attempt can have saved everything and then lost its connection.
    const done = await db.from("scene_runs").select("id,video_artifact_id").eq("job_id", job.id).eq("outcome", "passed").maybeSingle();
    if (done.data?.video_artifact_id) return { sceneRunId: done.data.id, artifactId: done.data.video_artifact_id };

    await approvedScene(ctx);
    const raw = join(dir, "raw"), output = join(dir, "scene.mp4");
    await download(ctx, upload, raw);
    await log("recording.received", "Recording received. Checking it now");
    const source = await inspect(raw, signal);
    await log("recording.preparing", "Making a clean 1920 × 1080 copy");
    await normalize(raw, output, source, signal);
    await rm(raw, { force: true });
    const picture = pictureBox(source);
    const checked = await verify(output, (await stat(output)).size, picture, signal);

    const scene = await approvedScene(ctx);
    signal.throwIfAborted();
    const artifact = await saveArtifact(db, job, { kind: "scene_video", body: await readFile(output), mimeType: "video/mp4", width: checked.width, height: checked.height, durationMs: checked.durationMs,
      metadata: { fps: 30, frames: checked.frames, picture: { ...picture }, source: { codec: source.codec, width: source.width, height: source.height, audioRemoved: source.hadAudio } } });
    const discard = async () => { await db.storage.from("artifacts").remove([artifact.path]); await db.from("artifacts").delete().eq("id", artifact.id); };
    if (signal.aborted) { await discard(); signal.throwIfAborted(); }
    const run = await db.from("scene_runs").insert({ workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, storyboard_version_id: job.storyboard_version_id!, scene_key: scene.scene_key,
      capture_hash: scene.capture_hash, mode: "guided", outcome: "passed", timeline: [], video_artifact_id: artifact.id, started_at: job.started_at ?? new Date().toISOString() }).select("id").single();
    if (run.error) { await discard(); throw new JobError("recording_not_saved", "The recording couldn't be saved.", true); }
    if (signal.aborted) { await db.from("scene_runs").delete().eq("id", run.data.id); await discard(); signal.throwIfAborted(); }
    await log("recording.ready", `Ready: ${(checked.durationMs / 1000).toFixed(1)} seconds`);
    return { sceneRunId: run.data.id, artifactId: artifact.id };
  } catch (e) {
    keepUpload = willRunAgain(ctx, e);
    throw e;
  } finally {
    await rm(dir, { recursive: true, force: true });
    if (!keepUpload) await db.storage.from(BUCKET).remove([upload]);
  }
}

/** The raw file is needed only if the queue will hand this job out again. Mirrors how Runner classifies errors. */
function willRunAgain({ job, signal }: Ctx, error: unknown): boolean {
  const reason: unknown = signal.aborted ? signal.reason : error;
  if (reason instanceof Error && reason.message === "canceled") return false;
  if (reason instanceof Error && reason.message === "lease lost") return true; // Another worker may own it now.
  if (reason instanceof Error && reason.name === "BlockedError") return true; // Our setup is at fault, not the file.
  return (reason instanceof JobError ? reason.retryable : true) && job.attempt < job.max_attempts;
}

/**
 * Deletes raw uploads nobody processed: closed tabs, jobs canceled while queued, blocked workers. Run it hourly from
 * one place. Anything an active job still needs is left alone. Returns how many files were removed.
 */
export async function removeAbandonedUploads(db: Db, olderThanMs = 24 * 60 * 60 * 1000, now = Date.now()): Promise<number> {
  const bucket = db.storage.from(BUCKET);
  const list = async (prefix: string) => {
    const all: { name: string; id: string | null; created_at: string | null }[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await bucket.list(prefix, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error(`recordings list failed: ${error.message}`);
      all.push(...data);
      if (data.length < 1000) return all;
    }
  };
  let removed = 0;
  for (const ws of (await list("")).filter((x) => !x.id)) for (const project of (await list(ws.name)).filter((x) => !x.id)) {
    const prefix = `${ws.name}/${project.name}`;
    const old = (await list(prefix)).filter((f) => f.id && f.created_at && Date.parse(f.created_at) < now - olderThanMs).map((f) => `${prefix}/${f.name}`);
    if (!old.length) continue;
    const { data: jobs, error } = await db.from("jobs").select("payload").eq("kind", "process_recording").in("status", ["queued", "running"]).eq("project_id", project.name);
    if (error) throw new Error(`recordings cleanup failed: ${error.message}`);
    const needed = new Set(jobs.map((j) => (j.payload as { uploadPath?: string } | null)?.uploadPath));
    const paths = old.filter((p) => !needed.has(p));
    for (let i = 0; i < paths.length; i += 100) {
      const r = await bucket.remove(paths.slice(i, i + 100));
      if (r.error) throw new Error(`recordings cleanup failed: ${r.error.message}`);
      removed += r.data.length;
    }
  }
  return removed;
}
