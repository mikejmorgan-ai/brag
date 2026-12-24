import "server-only";
import { z } from "zod";
import { sceneSpec, videoConcept, type EvidenceStatus, type JobKind, type JobStatus, type SceneSpec, type VideoConcept } from "@brag/contracts";
import { authorizeAction } from "@brag/security";
import type { ProjectView, WorkerState } from "@/lib/projects";
import type { LiveContext } from "@/lib/session";
import type { CheckContext } from "./script";

const must = <T,>(r: { data: T; error: { message: string } | null }): NonNullable<T> => { if (r.error || r.data === null) throw new Error(r.error?.message ?? "missing data"); return r.data as NonNullable<T>; };
const ok = <T,>(r: { data: T; error: { message: string } | null }): T => { if (r.error) throw new Error(r.error.message); return r.data; };
export const isReady = (workers: WorkerState[], kind: JobKind) => workers.some((w) => w.kind === kind && w.online > 0);
const ACTIVE: JobStatus[] = ["queued", "running"];
export const isActive = (s: JobStatus) => ACTIVE.includes(s);

// Application Map -------------------------------------------------------------------------

export interface FindingView { id: string; claim: string; status: EvidenceStatus; confidence: string; limitations: string; observedAt: string }
export interface PageView { id: string; url: string; title: string; observedAt: string; screenshotId: string | null; findings: FindingView[] }
export interface WorkflowView { id: string; name: string; status: EvidenceStatus; steps: string[]; prerequisites: string[] }
export interface MapView {
  connection: { status: string; code: string | null; detail: string | null } | null;
  job: { id: string; status: JobStatus } | null;
  result: { finishedAt: string; stoppedBy: string | null; pages: PageView[]; workflows: WorkflowView[]; missingHosts: string[] } | null;
  hasScript: boolean;
}
const steps = z.array(z.object({ text: z.string(), url: z.string() })).catch([]);
const hosts = z.object({ hosts: z.array(z.string()) });

export async function loadMap({ db }: LiveContext, projectId: string): Promise<MapView> {
  const explore = () => db.from("jobs").select("id,status,finished_at,result").eq("project_id", projectId).eq("kind", "explore").order("created_at", { ascending: false }).limit(1);
  const [conn, last, done, script] = await Promise.all([
    db.from("application_connections").select("status,blocked_code,status_detail").eq("project_id", projectId).maybeSingle(),
    explore().maybeSingle(), explore().eq("status", "completed").maybeSingle(),
    db.from("storyboard_versions").select("id").eq("project_id", projectId).limit(1),
  ]);
  const c = ok(conn), job = ok(last), finished = ok(done);
  const view: MapView = { connection: c && { status: c.status, code: c.blocked_code, detail: c.status_detail }, job: job && { id: job.id, status: job.status }, result: null, hasScript: must(script).length > 0 };
  if (!finished) return view;
  const [pages, findings, workflows, missing] = await Promise.all([
    db.from("application_pages").select("id,url,title,observed_at,screenshot_artifact_id").eq("job_id", finished.id).order("observed_at"),
    db.from("application_findings").select("id,page_id,claim,evidence_status,confidence,limitations,observed_at").eq("job_id", finished.id),
    db.from("workflows").select("id,name,steps,prerequisites,evidence_status").eq("job_id", finished.id),
    db.from("job_events").select("data").eq("job_id", finished.id).eq("type", "explore.missing_files").limit(1).maybeSingle(),
  ]);
  const found = must(findings), read = must(pages);
  // Changing the app's address removes the earlier reading, and with it anything to show.
  if (!read.length) return view;
  view.result = {
    finishedAt: finished.finished_at ?? read.at(-1)!.observed_at, stoppedBy: z.object({ stoppedBy: z.string() }).safeParse(finished.result).data?.stoppedBy ?? null,
    pages: read.map((p) => ({ id: p.id, url: p.url, title: p.title, observedAt: p.observed_at, screenshotId: p.screenshot_artifact_id,
      findings: found.filter((f) => f.page_id === p.id).map((f) => ({ id: f.id, claim: f.claim, status: f.evidence_status, confidence: f.confidence, limitations: f.limitations, observedAt: f.observed_at })) })),
    workflows: must(workflows).map((w) => ({ id: w.id, name: w.name, status: w.evidence_status, steps: steps.parse(w.steps).map((s) => s.text), prerequisites: w.prerequisites })),
    missingHosts: hosts.safeParse(ok(missing)?.data).data?.hosts ?? [],
  };
  return view;
}
export async function loadWorkflow({ db }: LiveContext, projectId: string, id: string) {
  const w = ok(await db.from("workflows").select("name,steps,finding_ids").eq("id", id).eq("project_id", projectId).maybeSingle());
  return w && { name: w.name, steps: steps.parse(w.steps), findingIds: w.finding_ids };
}

// Outline & Script ------------------------------------------------------------------------

export interface ScriptVersion { id: string; version: number; title: string; status: "draft" | "approved" | "superseded"; byAi: boolean; createdAt: string; conceptId: string | null; scenes: SceneSpec[] }
export interface VersionLine { id: string; version: number; status: ScriptVersion["status"]; byAi: boolean; createdAt: string; wasApproved: boolean }
export interface IdeaView { id: string; idea: VideoConcept }
export interface EvidenceView { id: string; claim: string; status: EvidenceStatus; limitations: string; path: string | null }
export interface ScriptPageView { latest: ScriptVersion | null; viewing: ScriptVersion | null; history: VersionLine[]; ideas: IdeaView[]; job: { id: string; kind: JobKind; status: JobStatus } | null; evidence: EvidenceView[] }

export async function loadVersion({ db }: LiveContext, projectId: string, id: string): Promise<ScriptVersion | null> {
  const v = ok(await db.from("storyboard_versions").select("id,version,title,status,origin,created_at,concept_id,scenes(spec,position)").eq("id", id).eq("project_id", projectId).maybeSingle());
  return v && { id: v.id, version: v.version, title: v.title, status: v.status, byAi: v.origin === "ai", createdAt: v.created_at, conceptId: v.concept_id,
    scenes: [...v.scenes].sort((a, b) => a.position - b.position).map((s) => sceneSpec.parse(s.spec)) };
}
export async function loadEvidence({ db }: LiveContext, projectId: string, ids: readonly string[]): Promise<EvidenceView[]> {
  if (!ids.length) return [];
  const rows = must(await db.from("application_findings").select("id,claim,evidence_status,limitations,application_pages(url)").eq("project_id", projectId).in("id", [...new Set(ids)]));
  return rows.map((f) => ({ id: f.id, claim: f.claim, status: f.evidence_status, limitations: f.limitations, path: f.application_pages ? new URL(f.application_pages.url).pathname : null }));
}
export async function loadScriptPage(ctx: LiveContext, projectId: string, viewId?: string): Promise<ScriptPageView> {
  const { db } = ctx;
  const [versions, ideaRows, jobs] = await Promise.all([
    db.from("storyboard_versions").select("id,version,status,origin,created_at,approved_at").eq("project_id", projectId).order("version", { ascending: false }).limit(100),
    db.from("video_concepts").select("id,job_id,concept,created_at").eq("project_id", projectId).order("created_at", { ascending: false }).limit(3),
    db.from("jobs").select("id,kind,status,created_at").eq("project_id", projectId).in("kind", ["plan_concepts", "draft_storyboard", "regenerate_scene"]).order("created_at", { ascending: false }).limit(1),
  ]);
  const history: VersionLine[] = must(versions).map((v) => ({ id: v.id, version: v.version, status: v.status, byAi: v.origin === "ai", createdAt: v.created_at, wasApproved: !!v.approved_at }));
  const newest = history[0], other = viewId && viewId !== newest?.id && z.uuid().safeParse(viewId).success ? viewId : null;
  const [latest, viewing] = await Promise.all([newest ? loadVersion(ctx, projectId, newest.id) : null, other ? loadVersion(ctx, projectId, other) : null]);
  const ideas = must(ideaRows), last = must(jobs)[0];
  // A finished attempt is worth showing only until the script moves on.
  const job = last && (isActive(last.status) || (["failed", "blocked"].includes(last.status) && (!newest || last.created_at > newest.createdAt))) ? { id: last.id, kind: last.kind, status: last.status } : null;
  return { latest, viewing, history, job,
    ideas: ideas.filter((i) => i.job_id === ideas[0]!.job_id).flatMap((i) => { const c = videoConcept.safeParse(i.concept); return c.success ? [{ id: i.id, idea: c.data }] : []; }),
    evidence: await loadEvidence(ctx, projectId, [latest, viewing].flatMap((v) => v?.scenes ?? []).flatMap((s) => s.evidenceIds)) };
}

/** What a script is checked against. The same inputs on every check, always read fresh from the founder's saved settings. */
export const checkContext = (project: ProjectView, evidence: EvidenceView[]): CheckContext => ({
  targetSeconds: project.brief.durationSeconds, origins: project.brief.authorizedOrigins, leaveOut: project.brief.featuresExclude, evidence: new Map(evidence.map((e) => [e.id, e.status])),
  authorize: (action, at) => authorizeAction(action, { mode: "scene", allowedOrigins: project.brief.authorizedOrigins, allowedMutations: project.brief.allowedMutations }, at),
});
