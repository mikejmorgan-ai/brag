import type { JobStatus } from "@brag/contracts";

export type SceneState = "none" | "processing" | "current" | "stale" | "failed";
export interface RunRow { id: string; job_id: string; capture_hash: string; outcome: string; finished_at: string; video_artifact_id: string | null }
export interface JobRow { id: string; status: JobStatus; created_at: string }
export const STATE_LABEL: Record<SceneState, string> = { none: "Not recorded", processing: "Processing", current: "Recorded", stale: "Out of date", failed: "Didn't pass" };

const usable = (r: RunRow) => r.outcome === "passed" && !!r.video_artifact_id;
/** The newest checked take that matches what the script asks for now. Staleness is computed, never stored. */
export const currentRun = <R extends RunRow>(hash: string, runs: R[]): R | null =>
  runs.filter((r) => usable(r) && r.capture_hash === hash).sort((a, b) => b.finished_at.localeCompare(a.finished_at))[0] ?? null;

export function sceneState(hash: string, runs: RunRow[], jobs: JobRow[]): SceneState {
  if (jobs.some((j) => j.status === "queued" || j.status === "running")) return "processing";
  if (currentRun(hash, runs)) return "current";
  const latest = [...jobs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (latest && (latest.status === "failed" || latest.status === "blocked")) return "failed";
  return runs.some(usable) ? "stale" : "none";
}
