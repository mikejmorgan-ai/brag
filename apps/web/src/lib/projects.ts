import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { allowedMutation, DURATION_LIMITS, projectBrief, readVideoPlan, type Database, type JobKind, type ProjectBrief, type VideoPlan } from "@brag/contracts";
import type { AppContext } from "./session";
import { sampleBrand, sampleProjects } from "./sample";

export interface ProjectView { id: string; name: string; brandKitId: string | null; updatedAt: string; archived: boolean; brief: ProjectBrief; videoPlan: VideoPlan }
type BriefRow = Database["public"]["Tables"]["project_briefs"]["Row"];

const pairs = projectBrief.shape.pronunciations;
export const toBrief = (r: BriefRow): ProjectBrief => ({
  applicationUrl: r.application_url, audience: r.audience, objective: r.objective, primaryWorkflow: r.primary_workflow,
  featuresEmphasize: r.features_emphasize, featuresExclude: r.features_exclude, durationSeconds: r.duration_seconds, aspectRatio: "16:9",
  tone: projectBrief.shape.tone.catch("clear").parse(r.tone), voiceId: r.voice_id, callToAction: r.call_to_action, ctaKind: projectBrief.shape.ctaKind.catch("").parse(r.cta_kind), ctaUrl: projectBrief.shape.ctaUrl.catch("").parse(r.cta_url), authorizedOrigins: r.authorized_origins,
  allowedMutations: z.array(allowedMutation).catch([]).parse(r.allowed_mutations), pronunciations: pairs.catch([]).parse(r.pronunciations),
  vision: r.vision, surpriseMe: r.surprise_me, sourceBrief: r.source_brief,
});
export const fromBrief = (b: ProjectBrief) => ({
  application_url: b.applicationUrl, audience: b.audience, objective: b.objective, primary_workflow: b.primaryWorkflow,
  features_emphasize: b.featuresEmphasize, features_exclude: b.featuresExclude, duration_seconds: b.durationSeconds, aspect_ratio: b.aspectRatio,
  tone: b.tone, voice_id: b.voiceId, call_to_action: b.callToAction, cta_kind: b.ctaKind, cta_url: b.ctaUrl, authorized_origins: b.authorizedOrigins, allowed_mutations: b.allowedMutations, pronunciations: b.pronunciations,
  vision: b.vision, surprise_me: b.surpriseMe, source_brief: b.sourceBrief,
});

const SELECT = "id,name,brand_kit_id,updated_at,archived_at,project_briefs(*)" as const;
type Row = { id: string; name: string; brand_kit_id: string | null; updated_at: string; archived_at: string | null; project_briefs: BriefRow[] };
const toView = (r: Row): ProjectView => ({ videoPlan: readVideoPlan(r.project_briefs[0]?.video_plan), id: r.id, name: r.name, brandKitId: r.brand_kit_id, updatedAt: r.updated_at, archived: !!r.archived_at,
  brief: r.project_briefs[0] ? toBrief(r.project_briefs[0]) : projectBrief.parse({ applicationUrl: "", audience: "", objective: "", primaryWorkflow: "", featuresEmphasize: [], featuresExclude: [], durationSeconds: DURATION_LIMITS.default, aspectRatio: "16:9", tone: "clear", voiceId: "", callToAction: "", authorizedOrigins: [], allowedMutations: [], pronunciations: [] }) });

export async function listProjects(ctx: AppContext): Promise<ProjectView[]> {
  if (ctx.mode === "sample") return sampleProjects;
  const { data, error } = await ctx.db.from("projects").select(SELECT).eq("workspace_id", ctx.workspaceId).order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data.map(toView);
}
export async function getProject(ctx: AppContext, id: string): Promise<ProjectView> {
  if (!z.uuid().safeParse(id).success) notFound();
  if (ctx.mode === "sample") return sampleProjects.find((p) => p.id === id) ?? notFound();
  const { data, error } = await ctx.db.from("projects").select(SELECT).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toView(data) : notFound();
}

export interface BrandView { id: string; name: string; website: string; primaryColor: string; backgroundColor: string; textColor: string; openingLine: string; closingLine: string; revision: number; logoPath: string | null }
export async function listBrandKits(ctx: AppContext): Promise<BrandView[]> {
  if (ctx.mode === "sample") { const { logo_path, ...b } = sampleBrand; return [{ ...b, logoPath: logo_path }]; }
  const { data, error } = await ctx.db.from("brand_kits").select("*").eq("workspace_id", ctx.workspaceId).order("created_at");
  if (error) throw new Error(error.message);
  return data.map((r) => ({ id: r.id, name: r.name, website: r.website, primaryColor: r.primary_color, backgroundColor: r.background_color, textColor: r.text_color, openingLine: r.opening_line, closingLine: r.closing_line, revision: r.revision, logoPath: r.logo_path }));
}

export interface WorkerState { kind: JobKind; online: number; unavailable: string | null }
export async function getWorkers(ctx: AppContext): Promise<WorkerState[]> {
  if (ctx.mode === "sample") return [];
  const { data, error } = await ctx.db.rpc("worker_status");
  if (error) throw new Error(error.message);
  return data.map((r) => ({ kind: r.kind, online: r.online, unavailable: r.unavailable_reason }));
}
