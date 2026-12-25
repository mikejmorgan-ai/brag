import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlockedError, JobError, projectBrief, sceneSpec, type TimelineEvent } from "@brag/contracts";
import { recordingSeconds } from "@brag/contracts/rules";
import { openSession } from "@brag/browser";
import { saveArtifact, type JobContext } from "@brag/jobs";
import { createNetworkPolicy, DestinationError, fixtureOrigin, resolvePublic, type Resolver } from "@brag/security";
import { normalize, probe } from "@brag/worker-media/ingest-media";
import { signIn } from "./signin.ts";
import { performScene, SceneStopped, type Performed } from "./perform.ts";

type Ctx = JobContext<"capture_scene"> | JobContext<"rehearse_scene">;
interface Options { resolver?: Resolver }
const TOOLS = { ffmpeg: "ffmpeg", ffprobe: "ffprobe" };

/** Only the user's own saved settings and the approved script decide what the browser may do. */
async function load({ db, job }: Ctx) {
  if (!job.storyboard_version_id || !job.scene_key) throw new JobError("scene_missing", "This run isn't linked to a scene.");
  const own = { workspace_id: job.workspace_id, project_id: job.project_id };
  const [version, scene, brief, connection, login] = await Promise.all([
    db.from("storyboard_versions").select("status").eq("id", job.storyboard_version_id).match(own).maybeSingle(),
    db.from("scenes").select("spec,capture_hash").eq("storyboard_version_id", job.storyboard_version_id).eq("scene_key", job.scene_key).eq("workspace_id", job.workspace_id).maybeSingle(),
    db.from("project_briefs").select("authorized_origins,allowed_mutations").match(own).maybeSingle(),
    db.from("application_connections").select("dependency_origins").match(own).maybeSingle(),
    db.rpc("read_demo_login", { p_project_id: job.project_id }),
  ]);
  if (version.error || scene.error || brief.error || connection.error || login.error) throw new JobError("database", "This scene's settings couldn't be read.", true);
  if (version.data?.status !== "approved") throw new JobError("storyboard_not_approved", "The script changed after this was requested. Approve it and try again.");
  if (!scene.data || !brief.data) throw new JobError("scene_missing", "This scene is no longer in the script.");
  const spec = sceneSpec.safeParse(scene.data.spec);
  if (!spec.success || spec.data.mode !== "automated") throw new JobError("scene_not_automated", "This scene isn't set up for automatic recording.");
  return {
    spec: spec.data, captureHash: scene.data.capture_hash, versionId: job.storyboard_version_id, sceneKey: job.scene_key,
    origins: brief.data.authorized_origins, mutations: projectBrief.shape.allowedMutations.catch([]).parse(brief.data.allowed_mutations),
    dependencies: connection.data?.dependency_origins ?? [],
    login: login.data?.[0] ?? null,
  };
}

async function execute(ctx: Ctx, record: boolean, options: Options) {
  const { db, job, signal, log } = ctx;
  const s = await load(ctx);
  let policy;
  try {
    const start = new URL(s.spec.start.url);
    if (!s.origins.includes(start.origin)) throw new BlockedError("origin_not_authorized");
    if (s.login && !s.origins.includes(new URL(s.login.login_url).origin)) throw new BlockedError("origin_not_authorized");
    policy = createNetworkPolicy({ allowedOrigins: s.origins, dependencyOrigins: s.dependencies });
    for (const o of policy.allowedOrigins) if (o !== fixtureOrigin()) await resolvePublic(new URL(o).hostname, options.resolver);
  } catch (e) {
    if (e instanceof DestinationError) throw new BlockedError(e.code, e.message);
    throw e;
  }

  const network = { policy, ...(options.resolver ? { resolver: options.resolver } : {}) };
  const storageState = s.login ? await signIn(s.login, network, signal) : undefined;

  const dir = await mkdtemp(join(tmpdir(), "brag-capture-"));
  const writes = { open: false };
  const startedAt = new Date().toISOString();
  const session = await openSession({ ...network, allowWrites: () => writes.open, ...(record ? { recordVideoDir: dir } : {}), ...(storageState ? { storageState } : {}) })
    .catch(async (e) => { await rm(dir, { recursive: true, force: true }); throw /executable doesn't exist/i.test(String(e)) ? new BlockedError("browser_unavailable") : e; });
  // The page exists now, so this is where its recording starts.
  const began = Date.now();
  const close = () => void session.close();
  signal.addEventListener("abort", close, { once: true });

  const saveRun = async (over: { outcome: "passed" | "failed"; timeline?: TimelineEvent[]; video_artifact_id?: string; failure?: SceneStopped["failure"]; failure_artifact_id?: string }) => {
    signal.throwIfAborted();
    const { data, error } = await db.from("scene_runs").insert({
      workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, storyboard_version_id: s.versionId, scene_key: s.sceneKey,
      capture_hash: s.captureHash, mode: record ? "capture" : "rehearsal", started_at: startedAt, ...over,
    }).select("id").single();
    if (error) throw new JobError("scene_run_unsaved", "The run's result couldn't be saved.", true);
    return data.id;
  };

  try {
    let performed: Performed;
    try {
      performed = await performScene({ session, spec: s.spec, allowedOrigins: policy.allowedOrigins, allowedMutations: s.mutations, writes, startedAt: began, signal, log, ...(record ? { minMs: recordingSeconds(s.spec.estimatedSeconds, s.spec.narration) * 1000 } : {}) });
    } catch (e) {
      signal.throwIfAborted();
      if (!(e instanceof SceneStopped)) throw e;
      const shot = await session.page.screenshot({ type: "jpeg", quality: 80, timeout: 10_000 }).catch(() => null);
      const saved = shot && (await saveArtifact(db, job, { kind: "failure_screenshot", body: shot, mimeType: "image/jpeg" }));
      await saveRun({ outcome: "failed", failure: e.failure, ...(saved ? { failure_artifact_id: saved.id } : {}) });
      throw new JobError(e.failure.code, e.failure.message);
    }

    if (!record) return { sceneRunId: await saveRun({ outcome: "passed", timeline: performed.events }), artifactId: null };

    const video = session.page.video();
    await session.context.close();
    const raw = video && (await video.path());
    if (!raw) throw new JobError("recording_invalid", "The recording wasn't produced.");
    const base = { signal, cwd: dir };
    const made = await normalize(TOOLS, raw, await probe(TOOLS, raw, base), base);
    const artifact = await saveArtifact(db, job, {
      kind: "scene_video", body: await readFile(made.path), mimeType: "video/mp4", width: 1920, height: 1080, durationMs: made.durationMs,
      metadata: { mode: "capture", blankSpans: made.blank.map((b) => ({ ...b })), stills: made.stills },
    });
    const sceneRunId = await saveRun({ outcome: "passed", timeline: performed.events, video_artifact_id: artifact.id });
    // Skip the blank frames before the first page appeared. The user can change this like any other trim.
    const trim = await db.from("scene_framing").insert({ scene_run_id: sceneRunId, workspace_id: job.workspace_id, trim_start_ms: Math.max(0, Math.min(Math.round(performed.readyMs), made.durationMs - 1000)) });
    if (trim.error) await log("capture.untrimmed", "The blank start of this take couldn't be trimmed", {}, "warn");
    return { sceneRunId, artifactId: artifact.id };
  } catch (e) {
    signal.throwIfAborted();
    throw e;
  } finally {
    signal.removeEventListener("abort", close);
    await session.close();
    await rm(dir, { recursive: true, force: true });
  }
}

export const createCaptureHandler = (options: Options = {}) => async (ctx: JobContext<"capture_scene">) => {
  const r = await execute(ctx, true, options);
  return { sceneRunId: r.sceneRunId, artifactId: r.artifactId! };
};
export const createRehearseHandler = (options: Options = {}) => async (ctx: JobContext<"rehearse_scene">) =>
  ({ sceneRunId: (await execute(ctx, false, options)).sceneRunId });
