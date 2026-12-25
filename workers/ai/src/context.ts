import { allowedMutation, projectBrief, readVideoPlan, videoConcept, BlockedError, JobError, type EvidenceStatus, type ProjectBrief, type VideoConcept, type VideoPlan } from "@brag/contracts";
import type { Db, Job } from "@brag/jobs";
import { ctaWording } from "@brag/contracts/rules";
import { z } from "zod";

export interface Evidence { alias: string; id: string; claim: string; status: EvidenceStatus; confidence: string; limitations: string; page: string | null }
export interface PageFacts { url: string; title: string; headings: string[]; navigation: string[]; controls: string[]; inputs: string[]; text: string[] }
export interface PlanContext {
  brief: ProjectBrief; projectName: string;
  video?: VideoPlan;
  /** From the founder's brief only. Nothing read from a page can add to it. */
  origins: string[];
  evidence: Evidence[]; pages: PageFacts[];
  workflows: { name: string; steps: string[]; evidence: string[] }[];
  /** Public pages the founder linked, such as their marketing site. */
  references?: { url: string; title: string; text: string }[];
}

const MAX_FINDINGS = 150, MAX_PAGES = 20;
const facts = z.object({
  headings: z.array(z.string()).catch([]), navigation: z.array(z.object({ label: z.string() })).catch([]),
  controls: z.array(z.object({ role: z.string(), name: z.string() })).catch([]), inputs: z.array(z.object({ label: z.string() })).catch([]),
  outputs: z.array(z.string()).catch([]), emptyStates: z.array(z.string()).catch([]),
}).catch({ headings: [], navigation: [], controls: [], inputs: [], outputs: [], emptyStates: [] });
const links = z.array(z.object({ url: z.string(), title: z.string(), text: z.string() })).catch([]);
const readFailed = () => new JobError("read_failed", "The project couldn't be read.", true);

export async function loadContext(db: Db, job: Job, need: "evidence" | "anything", readFrom = job.project_id): Promise<PlanContext> {
  const [project, row, last] = await Promise.all([
    db.from("projects").select("name").eq("id", job.project_id).eq("workspace_id", job.workspace_id).maybeSingle(),
    db.from("project_briefs").select().eq("project_id", job.project_id).maybeSingle(),
    db.from("jobs").select("id").eq("project_id", readFrom).eq("workspace_id", job.workspace_id).eq("kind", "explore").eq("status", "completed").order("finished_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (project.error || row.error || last.error) throw readFailed();
  if (!project.data || !row.data) throw new JobError("project_missing", "This project no longer exists.");
  const b = row.data;
  const brief: ProjectBrief = {
    applicationUrl: b.application_url, audience: b.audience, objective: b.objective, primaryWorkflow: b.primary_workflow, featuresEmphasize: b.features_emphasize,
    featuresExclude: b.features_exclude, durationSeconds: b.duration_seconds, aspectRatio: "16:9", tone: projectBrief.shape.tone.catch("clear").parse(b.tone), voiceId: b.voice_id,
    callToAction: ctaWording({ callToAction: b.call_to_action, ctaKind: projectBrief.shape.ctaKind.catch("").parse(b.cta_kind) }), ctaKind: projectBrief.shape.ctaKind.catch("").parse(b.cta_kind), ctaUrl: "", authorizedOrigins: b.authorized_origins, allowedMutations: z.array(allowedMutation).catch([]).parse(b.allowed_mutations), pronunciations: [],
    vision: b.vision, surpriseMe: b.surprise_me, sourceBrief: b.source_brief,
  };
  const references = links.parse(b.reference_links).filter((l) => l.text).slice(0, 8);
  const base = { brief, video: readVideoPlan(b.video_plan), references, projectName: project.data.name, origins: b.authorized_origins };
  if (!last.data) { if (need === "evidence") throw new BlockedError("no_evidence"); return { ...base, evidence: [], pages: [], workflows: [] }; }

  // Only the newest assessment counts: older pages may no longer look like this.
  const jobId = last.data.id;
  const [pages, findings, workflows] = await Promise.all([
    db.from("application_pages").select("id,url,title,observation").eq("job_id", jobId).order("observed_at").limit(MAX_PAGES),
    db.from("application_findings").select("id,page_id,claim,evidence_status,confidence,limitations").eq("job_id", jobId).order("evidence_status").order("observed_at").order("id").limit(MAX_FINDINGS),
    db.from("workflows").select("name,steps,finding_ids").eq("job_id", jobId).order("created_at").limit(12),
  ]);
  if (pages.error || findings.error || workflows.error) throw readFailed();
  if (need === "evidence" && !findings.data.some((f) => f.evidence_status === "observed" || f.evidence_status === "tested")) throw new BlockedError("no_evidence");
  const url = new Map(pages.data.map((p) => [p.id, p.url]));
  const evidence = findings.data.map((f, i): Evidence => ({ alias: `F${i + 1}`, id: f.id, claim: f.claim, status: f.evidence_status, confidence: f.confidence, limitations: f.limitations, page: f.page_id ? url.get(f.page_id) ?? null : null }));
  const alias = new Map(evidence.map((e) => [e.id, e.alias]));
  return {
    ...base, evidence,
    pages: pages.data.map((p) => {
      const o = facts.parse(p.observation);
      return { url: p.url, title: p.title, headings: o.headings.slice(0, 15), navigation: o.navigation.slice(0, 20).map((n) => n.label), controls: o.controls.slice(0, 25).filter((c) => c.name).map((c) => `${c.role}: ${c.name}`), inputs: o.inputs.slice(0, 15).map((i) => i.label), text: [...o.outputs, ...o.emptyStates].slice(0, 10) };
    }),
    workflows: workflows.data.map((w) => ({ name: w.name, steps: z.array(z.string()).catch([]).parse(w.steps), evidence: w.finding_ids.flatMap((id) => alias.get(id) ?? []) })),
  };
}

export async function loadConcept(db: Db, job: Job, id: string): Promise<VideoConcept> {
  const { data, error } = await db.from("video_concepts").select("concept").eq("id", id).eq("project_id", job.project_id).eq("workspace_id", job.workspace_id).maybeSingle();
  if (error) throw readFailed();
  const concept = videoConcept.safeParse(data?.concept);
  if (!concept.success) throw new JobError("concept_missing", "That concept isn't in this project any more. Pick another one.");
  return concept.data;
}
