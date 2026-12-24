/** Works out what is really true of each scene from saved rows. No status is stored or guessed. */
export interface SceneRow { scene_key: string; capture_hash: string }
export interface RunRow { job_id: string; scene_key: string; capture_hash: string; video_artifact_id: string | null; finished_at: string }
export interface JobRow { id: string; scene_key: string | null; status: string; blocked_code: string | null; error: unknown; created_at: string; capture_hash: string | null }
export interface Problem {
  message: string; blockedCode: string | null;
  /** The file itself was the problem, so sending the same take again can't help. */
  badTake: boolean;
}
export type SceneStatus = "new" | "checking" | "ready" | "stale" | "failed";
export interface SceneState {
  status: SceneStatus;
  /** Current, checked footage. Also set while a newer take is being checked. */
  video: { artifactId: string; jobId: string } | null;
  jobId: string | null;
  problem: Problem | null;
}

const ACTIVE = ["queued", "running"];
const newest = <T,>(rows: T[], at: (r: T) => string) => rows.reduce<T | null>((a, b) => (a && Date.parse(at(a)) >= Date.parse(at(b)) ? a : b), null);

export function sceneState(scene: SceneRow, runs: RunRow[], jobs: JobRow[]): SceneState {
  const mine = runs.filter((r) => r.scene_key === scene.scene_key && r.video_artifact_id);
  const run = newest(mine.filter((r) => r.capture_hash === scene.capture_hash), (r) => r.finished_at);
  // Work on an older version of the steps says nothing about this one.
  const job = newest(jobs.filter((j) => j.scene_key === scene.scene_key && j.capture_hash === scene.capture_hash), (j) => j.created_at);
  const video = run ? { artifactId: run.video_artifact_id!, jobId: run.job_id } : null;
  if (job && ACTIVE.includes(job.status)) return { status: "checking", video, jobId: job.id, problem: null };
  const problem = job && (job.status === "failed" || job.status === "blocked") ? { message: text(job.error, "message") || "The recording couldn't be checked.", blockedCode: job.blocked_code, badTake: /^recording_(unreadable|no_video|too_|blank|frozen)/.test(text(job.error, "code")) } : null;
  if (video) return { status: "ready", video, jobId: null, problem };
  if (problem) return { status: "failed", video: null, jobId: job!.id, problem };
  return { status: mine.length ? "stale" : "new", video: null, jobId: null, problem: null };
}
function text(error: unknown, key: "message" | "code"): string {
  const v = error && typeof error === "object" ? (error as Record<string, unknown>)[key] : null;
  return typeof v === "string" ? v : "";
}

export interface ScriptLine { text: string; startSeconds: number }
/** Splits narration into sentences and spaces them at a normal speaking pace. A guide only: the real voice sets the timing. */
export function scriptLines(narration: string, wordsPerMinute: number): ScriptLine[] {
  let words = 0;
  return narration.trim().split(/(?<=[.!?])\s+/).filter(Boolean).map((text) => {
    const startSeconds = (words / wordsPerMinute) * 60;
    words += text.split(/\s+/).length;
    return { text, startSeconds };
  });
}
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
