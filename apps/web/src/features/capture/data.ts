import "server-only";
import { projectBrief, sceneFraming, sceneSpec, type SceneFraming } from "@brag/contracts";
import { recordingSeconds } from "@brag/contracts/rules";
import { getWorkers } from "@/lib/projects";
import type { LiveContext } from "@/lib/session";
import { formatRecipe } from "./recipe.ts";
import { currentRun, sceneState, type JobRow, type SceneState } from "./scene-state.ts";

export interface TakeView {
  /** Brag performed and recorded this one itself. */
  auto: boolean;
  runId: string; number: number; finishedAt: string; outcome: "passed" | "failed"; problem: string | null;
  /** Null when Brag kept no video. */
  artifactId: string | null; durationMs: number; current: boolean; matchesScript: boolean; blankSpans: { startMs: number; endMs: number }[];
  source: { width: number; height: number; hadAudio: boolean } | null;
}
export interface SceneView {
  sceneKey: string; number: number; title: string; goal: string; startUrl: string | null; startState: string; steps: string[]; narration: string; targetSeconds: number;
  state: SceneState; takes: TakeView[];
  /** Newest check worth showing: running, or ended without a result. */
  job: { id: string; status: JobRow["status"] } | null;
  /** An upload Brag still holds from a check that didn't finish. It can be checked again without recording. */
  keptUpload: string | null;
  framing: SceneFraming | null;
  /** Brag has approved steps for this scene. */
  automated: boolean; recipe: string; changes: string[];
  /** The latest thing Brag ran for this scene was a test, and it passed. */
  tested: boolean;
}
export interface AutoView { allowed: boolean; login: { loginUrl: string; username: string; updatedAt: string } | null; workerOnline: boolean }
export type Studio =
  | { status: "no_script" } | { status: "not_approved"; version: number }
  | { status: "ready"; versionId: string; workspaceId: string; canEdit: boolean; workerOnline: boolean; workerBlocked: string | null; auto: AutoView; scenes: SceneView[] };

/** A script can hold any URL the validator accepts. Only web addresses become links. */
const webUrl = (u: string) => { try { return /^https?:$/.test(new URL(u).protocol) ? u : null; } catch { return null; } };
const rows = <T>(r: { data: T[] | null; error: { message: string } | null }): T[] => { if (r.error) throw new Error(r.error.message); return r.data ?? []; };
interface Meta { source?: { width: number; height: number; hadAudio: boolean }; blankSpans?: { startMs: number; endMs: number }[] }

export async function loadStudio(ctx: LiveContext, projectId: string): Promise<Studio> {
  const { db } = ctx;
  const latest = await db.from("storyboard_versions").select("id,version,status,workspace_id").eq("project_id", projectId).order("version", { ascending: false }).limit(1).maybeSingle();
  if (latest.error) throw new Error(latest.error.message);
  if (!latest.data) return { status: "no_script" };
  const { id: versionId, workspace_id: workspaceId, status, version } = latest.data;
  if (status !== "approved") return { status: "not_approved", version };

  const [scenes, runs, videos, jobs, framings, workers, member, uploads, brief, login, team] = await Promise.all([
    db.from("scenes").select("scene_key,position,title,narration,spec,capture_hash,estimated_seconds").eq("storyboard_version_id", versionId).order("position"),
    db.from("scene_runs").select("id,job_id,scene_key,capture_hash,outcome,failure,finished_at,video_artifact_id,mode").eq("project_id", projectId).in("mode", ["guided", "capture"]).order("finished_at", { ascending: false }),
    db.from("artifacts").select("id,duration_ms,metadata").eq("project_id", projectId).eq("kind", "scene_video").not("verified_at", "is", null).order("created_at", { ascending: false }),
    db.from("jobs").select("id,kind,status,scene_key,payload,created_at,storyboard_version_id").eq("project_id", projectId).in("kind", ["process_recording", "rehearse_scene", "capture_scene"]).order("created_at", { ascending: false }),
    db.from("scene_framing").select("scene_run_id,trim_start_ms,trim_end_ms,focus").eq("workspace_id", workspaceId),
    getWorkers(ctx),
    db.from("workspace_members").select("role").eq("workspace_id", workspaceId).eq("user_id", ctx.userId).maybeSingle(),
    db.storage.from("recordings").list(`${workspaceId}/${projectId}`, { limit: 1000 }),
    db.from("project_briefs").select("allowed_mutations").eq("project_id", projectId).maybeSingle(),
    db.rpc("demo_login_info", { p_project_id: projectId }),
    db.rpc("am_team"),
  ]);
  const mutations = projectBrief.shape.allowedMutations.catch([]).parse(brief.data?.allowed_mutations), saved_login = rows(login)[0];
  const recorder = workers.find((w) => w.kind === "capture_scene");
  const video = new Map(rows(videos).map((a) => [a.id, a]));
  const framing = new Map(rows(framings).map((f) => [f.scene_run_id, f]));
  const kept = new Set((uploads.data ?? []).map((f) => `${workspaceId}/${projectId}/${f.name}`));
  const allRuns = rows(runs), allJobs = rows(jobs), worker = workers.find((w) => w.kind === "process_recording");

  return {
    status: "ready", versionId, workspaceId, canEdit: member.data?.role === "owner" || member.data?.role === "editor",
    workerOnline: !!worker?.online, workerBlocked: worker && !worker.online ? worker.unavailable : null,
    auto: { allowed: !!team.data, login: saved_login ? { loginUrl: saved_login.login_url, username: saved_login.username, updatedAt: saved_login.updated_at } : null, workerOnline: !!recorder?.online },
    scenes: rows(scenes).map((s) => {
      const spec = sceneSpec.parse(s.spec);
      const own = allRuns.filter((r) => r.scene_key === s.scene_key && (!r.video_artifact_id || video.has(r.video_artifact_id)));
      const ownJobs = allJobs.filter((j) => j.scene_key === s.scene_key);
      const current = currentRun(s.capture_hash, own), last = ownJobs[0], saved = current && framing.get(current.id);
      const open = last && last.status !== "completed" ? last : null;
      const start = webUrl(spec.start.url), origin = start ? new URL(start).origin : "";
      const path = (open?.payload as { uploadPath?: string } | undefined)?.uploadPath;
      return {
        automated: spec.mode === "automated", recipe: formatRecipe(spec), changes: mutations.filter((m) => m.origin === origin).map((m) => m.label),
        tested: last?.kind === "rehearse_scene" && last.status === "completed" && last.storyboard_version_id === versionId,
        sceneKey: s.scene_key, number: s.position + 1, title: s.title, goal: spec.goal, startUrl: webUrl(spec.start.url), startState: spec.start.state, steps: spec.steps, narration: s.narration,
        targetSeconds: recordingSeconds(Number(s.estimated_seconds), s.narration), state: sceneState(s.capture_hash, own, ownJobs), job: open && { id: open.id, status: open.status },
        keptUpload: open && ["failed", "blocked", "canceled"].includes(open.status) && path && kept.has(path) ? path : null,
        framing: saved ? sceneFraming.catch({ trimStartMs: 0, trimEndMs: null, focus: [] }).parse({ trimStartMs: saved.trim_start_ms, trimEndMs: saved.trim_end_ms, focus: saved.focus }) : null,
        takes: own.map((r, i) => {
          const a = r.video_artifact_id ? video.get(r.video_artifact_id) : undefined, meta = (a?.metadata ?? {}) as Meta;
          return { auto: r.mode === "capture", runId: r.id, number: own.length - i, finishedAt: r.finished_at, outcome: r.outcome === "passed" ? "passed" : "failed", problem: (r.failure as { message?: string } | null)?.message ?? null,
            artifactId: a?.id ?? null, durationMs: a?.duration_ms ?? 0, current: r.id === current?.id, matchesScript: r.capture_hash === s.capture_hash, blankSpans: meta.blankSpans ?? [], source: meta.source ?? null } satisfies TakeView;
        }),
      } satisfies SceneView;
    }),
  };
}
