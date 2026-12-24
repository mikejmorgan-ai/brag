/** TEST HELPER: a project on the local database with an approved script and recordings, ready for voice and rendering. */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { sceneSpec, type JobKind, type SceneFraming, type SceneSpec } from "@brag/contracts";
import { Runner, saveArtifact } from "@brag/jobs";
import { admin, saveBoard, type Tenant } from "../../../tests/helpers.ts";
import { probe } from "../src/ffmpeg.ts";
import { mediaWorker } from "../src/index.ts";
import type { Speaker } from "../src/voice/handler.ts";

export const guided = (over: Partial<SceneSpec>): SceneSpec => sceneSpec.parse({ sceneKey: randomUUID(), mode: "guided", title: "Scene", goal: "Show it", steps: ["Do the step"], start: { url: "https://harbor.example/" }, estimatedSeconds: 10, ...over });

/** Runs jobs of one kind only, so tests never pick up someone else's work. */
export function worker(kinds: JobKind[], voice?: Speaker, env: Record<string, string | undefined> = {}) {
  const m = mediaWorker(env, voice);
  return new Runner({ db: admin, handlers: Object.fromEntries(kinds.map((k) => [k, m.handlers[k]])), unavailable: m.unavailable });
}
export async function enqueue(t: Tenant, kind: JobKind, payload: object, version?: string, sceneKey?: string) {
  const r = await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: kind, p_idempotency_key: randomUUID(), p_payload: payload as never, p_storyboard_version_id: version, p_scene_key: sceneKey });
  if (r.error) throw new Error(r.error.message);
  return r.data;
}
export const getJob = async (id: string) => (await admin.from("jobs").select().eq("id", id).single()).data!;
export async function runJob(t: Tenant, kind: JobKind, payload: object, version?: string, sceneKey?: string, voice?: Speaker, env?: Record<string, string | undefined>) {
  const id = await enqueue(t, kind, payload, version, sceneKey), w = worker([kind], voice, env);
  await w.hello();
  while ((await getJob(id)).status === "queued" && (await w.runOnce()));
  return getJob(id);
}
export async function approve(t: Tenant, scenes: SceneSpec[], parent: string | null = null, title?: string) {
  const v = await saveBoard(t, scenes, parent, title);
  if (v.error) throw new Error(v.error.message);
  const a = await t.db.rpc("approve_storyboard_version", { p_version_id: v.data });
  if (a.error) throw new Error(a.error.message);
  return v.data;
}
/** Files a checked recording for a scene, standing in for the recording check. */
export async function addRecording(t: Tenant, version: string, sceneKey: string, file: string, framing?: Partial<SceneFraming>) {
  const id = await enqueue(t, "process_recording", { uploadPath: `${t.workspaceId}/${t.projectId}/fixture.mp4` }, version, sceneKey);
  const body = new Uint8Array(await readFile(file)), p = (await probe(file, AbortSignal.timeout(20_000)))!;
  await new Runner({ db: admin, handlers: { process_recording: async ({ db, job }) => {
    const art = await saveArtifact(db, job, { kind: "scene_video", body, mimeType: "video/mp4", width: 1920, height: 1080, durationMs: p.durationMs });
    const scene = await db.from("scenes").select("capture_hash").eq("storyboard_version_id", version).eq("scene_key", sceneKey).single();
    const run = await db.from("scene_runs").insert({ workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, storyboard_version_id: version, scene_key: sceneKey, capture_hash: scene.data!.capture_hash, mode: "guided", outcome: "passed", video_artifact_id: art.id, started_at: new Date().toISOString() }).select("id").single();
    if (run.error) throw new Error(run.error.message);
    return { sceneRunId: run.data.id, artifactId: art.id };
  } } }).runOnce();
  const done = await getJob(id);
  if (done.status !== "completed") throw new Error(`recording not filed: ${JSON.stringify(done.error)}`);
  const runId = (done.result as { sceneRunId: string }).sceneRunId;
  if (framing) { const r = await t.db.from("scene_framing").insert({ scene_run_id: runId, workspace_id: t.workspaceId, trim_start_ms: framing.trimStartMs ?? 0, trim_end_ms: framing.trimEndMs ?? null, focus: framing.focus ?? [] }); if (r.error) throw new Error(r.error.message); }
  return runId;
}
