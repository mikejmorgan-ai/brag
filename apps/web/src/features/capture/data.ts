import "server-only";
import { sceneSpec } from "@brag/contracts";
import type { AppContext } from "@/lib/session";
import { sceneState, type SceneState } from "./status";

export interface RecordScene extends SceneState {
  key: string; captureHash: string; title: string; goal: string; startUrl: string; startState: string; steps: string[]; narration: string; seconds: number;
}
export type RecordData = { kind: "none" } | { kind: "draft" } | { kind: "approved"; versionId: string; scenes: RecordScene[] };

export async function loadRecord(ctx: AppContext, projectId: string): Promise<RecordData> {
  if (ctx.mode === "sample") return { kind: "none" };
  const { db } = ctx;
  const latest = await db.from("storyboard_versions").select("id,status,scenes(scene_key,capture_hash,position,title,narration,estimated_seconds,spec)").eq("project_id", projectId).order("version", { ascending: false }).limit(1).maybeSingle();
  if (latest.error) throw new Error(latest.error.message);
  if (!latest.data) return { kind: "none" };
  if (latest.data.status !== "approved") return { kind: "draft" };
  const [runs, jobs] = await Promise.all([
    db.from("scene_runs").select("job_id,scene_key,capture_hash,video_artifact_id,finished_at").eq("project_id", projectId).eq("outcome", "passed").in("mode", ["guided", "capture"]).order("finished_at", { ascending: false }).limit(500),
    db.from("jobs").select("id,scene_key,status,blocked_code,error,created_at,storyboard_version_id").eq("project_id", projectId).eq("kind", "process_recording").order("created_at", { ascending: false }).limit(200),
  ]);
  if (runs.error) throw new Error(runs.error.message);
  if (jobs.error) throw new Error(jobs.error.message);
  const versions = [...new Set(jobs.data.map((j) => j.storyboard_version_id).filter((v) => v !== null))];
  const old = versions.length ? await db.from("scenes").select("storyboard_version_id,scene_key,capture_hash").in("storyboard_version_id", versions) : { data: [], error: null };
  if (old.error) throw new Error(old.error.message);
  const hashes = new Map(old.data.map((s) => [`${s.storyboard_version_id}/${s.scene_key}`, s.capture_hash]));
  const jobRows = jobs.data.map((j) => ({ ...j, capture_hash: hashes.get(`${j.storyboard_version_id}/${j.scene_key}`) ?? null }));
  return { kind: "approved", versionId: latest.data.id, scenes: latest.data.scenes.sort((a, b) => a.position - b.position).map((s) => {
    const spec = sceneSpec.parse(s.spec);
    return { key: s.scene_key, captureHash: s.capture_hash, title: s.title, goal: spec.goal, startUrl: spec.start.url, startState: spec.start.state, steps: spec.steps.length ? spec.steps : [spec.goal],
      narration: s.narration, seconds: s.estimated_seconds, ...sceneState(s, runs.data, jobRows) };
  }) };
}
