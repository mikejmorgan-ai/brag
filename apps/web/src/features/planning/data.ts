import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { pageObservation, sceneSpec, videoConcept, BLOCKED_REASONS, WORKER_KINDS, type BlockedCode, type EvidenceStatus, type JobKind, type JobStatus, type PageObservation, type Storyboard, type VideoConcept } from "@brag/contracts";
import { getWorkers, type WorkerState } from "@/lib/projects";
import { toLinks, type ReferenceLink } from "./links";
import type { AppContext, LiveContext } from "@/lib/session";

export interface JobView { id: string; kind: JobKind; status: JobStatus; blockedCode: string | null; createdAt: string; finishedAt: string | null }
export interface FindingView { id: string; claim: string; status: EvidenceStatus; confidence: string; limitations: string; page: string | null }
/** Whether work of this kind can run now, from worker heartbeats. */
export interface Readiness { online: boolean; blocked: BlockedCode | null }

const JOB = "id,kind,status,blocked_code,created_at,finished_at" as const;
type JobRow = { id: string; kind: JobKind; status: JobStatus; blocked_code: string | null; created_at: string; finished_at: string | null };
const toJob = (r: JobRow): JobView => ({ id: r.id, kind: r.kind, status: r.status, blockedCode: r.blocked_code, createdAt: r.created_at, finishedAt: r.finished_at });
const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => { if (r.error || r.data === null) throw new Error(r.error?.message ?? "Nothing returned"); return r.data as NonNullable<T>; };
const readiness = (workers: WorkerState[], kind: JobKind): Readiness => {
  const w = workers.find((x) => x.kind === kind);
  return { online: !!w?.online, blocked: w && !w.online && w.unavailable && w.unavailable in BLOCKED_REASONS ? (w.unavailable as BlockedCode) : null };
};

export interface PageView { id: string; url: string; path: string; title: string; screenshotId: string | null; observation: PageObservation | null; findings: FindingView[] }
export interface Assessment { finishedAt: string; stoppedBy: string; pages: PageView[]; workflows: { id: string; name: string; steps: string[]; prerequisites: string[]; status: EvidenceStatus }[] }
export interface MapData {
  connection: { baseUrl: string; dependencyOrigins: string[]; status: string; detail: string | null; blockedCode: string | null } | null;
  job: JobView | null; result: Assessment | null; worker: Readiness; hasOutline: boolean; links: ReferenceLink[];
  /** One per rendered form, so a repeated submit returns the same job. */
  requestKey: string;
}

export async function loadMap(ctx: AppContext, projectId: string): Promise<MapData> {
  const requestKey = randomUUID();
  if (ctx.mode === "sample") return { connection: null, job: null, result: null, worker: { online: false, blocked: null }, hasOutline: false, links: [], requestKey };
  const { db } = ctx, explore = () => db.from("jobs").select(`${JOB},result`).eq("project_id", projectId).eq("kind", "explore").order("created_at", { ascending: false }).limit(1);
  const [connection, latest, done, workers, outline, brief] = await Promise.all([
    db.from("application_connections").select("base_url,dependency_origins,status,status_detail,blocked_code").eq("project_id", projectId).maybeSingle(),
    explore().maybeSingle(), explore().eq("status", "completed").maybeSingle(), getWorkers(ctx),
    db.from("storyboard_versions").select("id", { count: "exact", head: true }).eq("project_id", projectId),
    ctx.db.from("project_briefs").select("reference_links").eq("project_id", projectId).maybeSingle(),
  ]);
  for (const r of [connection, latest, done, outline]) if (r.error) throw new Error(r.error.message);
  const c = connection.data;
  return {
    requestKey, links: toLinks(brief.data?.reference_links), worker: readiness(workers, "explore"), hasOutline: !!outline.count, job: latest.data ? toJob(latest.data) : null, result: done.data ? await loadResult(ctx, done.data) : null,
    connection: c && { baseUrl: c.base_url, dependencyOrigins: c.dependency_origins, status: c.status, detail: c.status_detail, blockedCode: c.blocked_code },
  };
}
async function loadResult({ db }: LiveContext, job: JobRow & { result: unknown }): Promise<Assessment | null> {
  const [p, f, w] = await Promise.all([
    db.from("application_pages").select("id,url,title,observation,screenshot_artifact_id").eq("job_id", job.id).order("observed_at"),
    db.from("application_findings").select("id,page_id,claim,evidence_status,confidence,limitations").eq("job_id", job.id).order("evidence_status").order("observed_at").order("id"),
    db.from("workflows").select("id,name,steps,prerequisites,evidence_status").eq("job_id", job.id).order("created_at"),
  ]);
  const pages = must(p), findings = must(f);
  // Changing the app's address removes what was read from the old one.
  if (!pages.length) return null;
  return {
    finishedAt: job.finished_at ?? job.created_at, stoppedBy: z.object({ stoppedBy: z.string() }).catch({ stoppedBy: "done" }).parse(job.result).stoppedBy,
    pages: pages.map((x) => ({
      id: x.id, url: x.url, path: pathOf(x.url), title: x.title, screenshotId: x.screenshot_artifact_id, observation: pageObservation.safeParse(x.observation).data ?? null,
      findings: findings.filter((y) => y.page_id === x.id).map((y) => ({ id: y.id, claim: y.claim, status: y.evidence_status, confidence: y.confidence, limitations: y.limitations, page: pathOf(x.url) })),
    })),
    workflows: must(w).map((x) => ({ id: x.id, name: x.name, steps: z.array(z.string()).catch([]).parse(x.steps), prerequisites: x.prerequisites, status: x.evidence_status })),
  };
}
const pathOf = (url: string) => { const u = new URL(url); return `${u.pathname}${u.search}`; };

export interface VersionMeta { id: string; version: number; title: string; status: "draft" | "approved" | "superseded"; origin: string; createdAt: string; approvedAt: string | null }
export interface OutlineVersion extends VersionMeta { board: Storyboard }
export interface ConceptView { id: string; concept: VideoConcept; provider: string; model: string; selected: boolean; evidence: FindingView[] }
export interface PlanData {
  versions: VersionMeta[]; latest: OutlineVersion | null; viewing: OutlineVersion | null; concepts: ConceptView[]; job: JobView | null;
  /** Keyed by scene, plus "outline" for the whole thing. */
  flags: Record<string, string[]>; findings: Record<string, FindingView>;
  hasEvidence: boolean; ai: Record<(typeof WORKER_KINDS.ai)[number], Readiness>;
}

export async function loadVersion({ db }: LiveContext, projectId: string, id: string): Promise<(OutlineVersion & { hashes: Record<string, string> }) | null> {
  const { data: v, error } = await db.from("storyboard_versions").select("id,version,title,status,origin,created_at,approved_at,concept_id,scenes(position,scene_key,narration_hash,spec)").eq("id", id).eq("project_id", projectId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!v) return null;
  const scenes = [...v.scenes].sort((a, b) => a.position - b.position);
  return { ...toMeta(v), hashes: Object.fromEntries(scenes.map((s) => [s.scene_key, s.narration_hash])), board: { title: v.title, conceptId: v.concept_id, scenes: scenes.map((s) => sceneSpec.parse(s.spec)) } };
}
const toMeta = (v: { id: string; version: number; title: string; status: VersionMeta["status"]; origin: string; created_at: string; approved_at: string | null }): VersionMeta =>
  ({ id: v.id, version: v.version, title: v.title, status: v.status, origin: v.origin, createdAt: v.created_at, approvedAt: v.approved_at });

export async function loadPlan(ctx: AppContext, projectId: string, versionId?: string): Promise<PlanData> {
  if (ctx.mode === "sample") { const off = { online: false, blocked: null }; return { versions: [], latest: null, viewing: null, concepts: [], job: null, flags: {}, findings: {}, hasEvidence: false, ai: { plan_concepts: off, draft_storyboard: off, regenerate_scene: off } }; }
  const { db } = ctx, { ai } = WORKER_KINDS;
  const [v, c, j, workers, observed] = await Promise.all([
    db.from("storyboard_versions").select("id,version,title,status,origin,created_at,approved_at").eq("project_id", projectId).order("version", { ascending: false }).limit(50),
    db.from("video_concepts").select("id,job_id,concept,provider,model,selected_at").eq("project_id", projectId).order("created_at", { ascending: false }).limit(12),
    db.from("jobs").select(`${JOB},result`).eq("project_id", projectId).in("kind", [...ai]).order("created_at", { ascending: false }).limit(20),
    getWorkers(ctx),
    db.from("application_findings").select("id", { count: "exact", head: true }).eq("project_id", projectId).eq("evidence_status", "observed"),
  ]);
  const versions = must(v).map(toMeta), jobs = must(j), concepts = must(c);
  const newest = versions[0], latest = newest ? await loadVersion(ctx, projectId, newest.id) : null;
  const viewing = versionId && z.uuid().safeParse(versionId).success && versionId !== newest?.id ? await loadVersion(ctx, projectId, versionId) : null;

  // Only the newest batch of concepts, plus the chosen one if it's older.
  const shown = concepts.filter((x) => x.job_id === concepts[0]?.job_id || x.selected_at).flatMap((x) => { const concept = videoConcept.safeParse(x.concept); return concept.success ? [{ ...x, concept: concept.data }] : []; });
  const ids = [...new Set([...shown.flatMap((x) => x.concept.evidenceIds), ...[latest, viewing].flatMap((x) => x?.board.scenes.flatMap((s) => s.evidenceIds) ?? [])])];
  const rows = ids.length ? must(await db.from("application_findings").select("id,claim,evidence_status,confidence,limitations,application_pages(url)").eq("project_id", projectId).in("id", ids)) : [];
  const findings = Object.fromEntries(rows.map((f): [string, FindingView] => [f.id, { id: f.id, claim: f.claim, status: f.evidence_status, confidence: f.confidence, limitations: f.limitations, page: f.application_pages ? pathOf(f.application_pages.url) : null }]));

  const first = jobs[0], active = first && (first.status === "queued" || first.status === "running");
  return {
    versions, latest, viewing, findings, hasEvidence: !!observed.count, flags: latest ? await loadFlags(ctx, projectId, jobs, latest) : {},
    // A finished job shows as its result. A failed one stays until something newer is saved.
    job: first && first.status !== "completed" && (active || !newest || first.created_at > newest.createdAt) ? toJob(first) : null,
    concepts: shown.map((x) => ({ id: x.id, concept: x.concept, provider: x.provider, model: x.model, selected: !!x.selected_at, evidence: x.concept.evidenceIds.flatMap((id) => findings[id] ?? []) })),
    ai: { plan_concepts: readiness(workers, "plan_concepts"), draft_storyboard: readiness(workers, "draft_storyboard"), regenerate_scene: readiness(workers, "regenerate_scene") },
  };
}

/** Notes the AI worker left about a scene. They apply until the narration they were about changes. */
async function loadFlags({ db }: LiveContext, projectId: string, jobs: { id: string; status: JobStatus; result: unknown }[], latest: { id: string; hashes: Record<string, string> }): Promise<Record<string, string[]>> {
  const made = new Map(jobs.flatMap((j) => { const r = z.object({ storyboardVersionId: z.uuid() }).safeParse(j.result); return j.status === "completed" && r.success ? [[j.id, r.data.storyboardVersionId] as const] : []; }));
  if (!made.size) return {};
  const [e, s] = await Promise.all([
    db.from("job_events").select("job_id,message,data").in("job_id", [...made.keys()]).eq("type", "outline.flag").order("id"),
    db.from("scenes").select("storyboard_version_id,scene_key,narration_hash,storyboard_versions!inner(project_id)").eq("storyboard_versions.project_id", projectId).in("storyboard_version_id", [...new Set(made.values())]),
  ]);
  const scenes = must(s), order = [...made.keys()], out: Record<string, string[]> = {}, from: Record<string, string> = {};
  // Newest job first, so a rewritten scene shows only the notes about its latest wording.
  for (const x of [...must(e)].sort((a, b) => order.indexOf(a.job_id) - order.indexOf(b.job_id))) {
    const version = made.get(x.job_id)!, key = z.object({ sceneKey: z.string().nullable() }).catch({ sceneKey: null }).parse(x.data).sceneKey;
    const current = key ? latest.hashes[key] && scenes.some((r) => r.storyboard_version_id === version && r.scene_key === key && r.narration_hash === latest.hashes[key]) : version === latest.id;
    const slot = key ?? "outline";
    if (current && (from[slot] ??= x.job_id) === x.job_id) (out[slot] ??= []).push(x.message);
  }
  return out;
}
