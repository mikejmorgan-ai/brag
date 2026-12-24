"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { explorationLimits, storyboard } from "@brag/contracts";
import { DestinationError, parseApplicationUrl } from "@brag/security";
import { getProject } from "@/lib/projects";
import { dbError, fail, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext, type LiveContext } from "@/lib/session";
import { checkContext, loadEvidence, loadVersion, loadWorkflow, type ScriptVersion } from "./data";
import { blocksApproval, checkScript, scenesToConfirm, starterOutline, tidyScene, type Problem } from "./script";

const uuid = z.uuid();
const refresh = (projectId: string) => revalidatePath(`/projects/${projectId}`, "layout");

// Application Map ---------------------------------------------------------------------------

const look = z.object({ projectId: uuid, idempotencyKey: uuid, allowHosts: z.array(z.string().max(300)).max(20).default([]) });
/** Uses the address the founder saved. Extra hosts come only from the button that names them. */
export async function lookAtApp(input: z.input<typeof look>): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const r = look.safeParse(input);
  if (!r.success) return fail("That request wasn't understood. Reload the page and try again.");
  const { brief } = await getProject(ctx, r.data.projectId);
  let url: URL, extra: string[];
  try { url = parseApplicationUrl(brief.applicationUrl); extra = r.data.allowHosts.map((h) => parseApplicationUrl(h).origin); }
  catch (e) { return fail(e instanceof DestinationError ? e.message : "Add your app's web address first."); }
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const { data: old, error } = await ctx.db.from("application_connections").select("id,base_url,allowed_origins,dependency_origins").eq("project_id", r.data.projectId).maybeSingle();
  if (error) return dbError(error);
  const wanted = [...new Set([...(old?.base_url === url.href ? old.dependency_origins : []), ...extra])].slice(0, 20);
  let id = old && old.base_url === url.href && same(old.allowed_origins, brief.authorizedOrigins) ? old.id : null;
  if (id && old && !same(old.dependency_origins, wanted)) {
    const u = await ctx.db.from("application_connections").update({ dependency_origins: wanted }).eq("id", id);
    if (u.error) return dbError(u.error);
  }
  if (!id) {
    if (old) { const d = await ctx.db.from("application_connections").delete().eq("id", old.id); if (d.error) return dbError(d.error); }
    const c = await ctx.db.from("application_connections").insert({ workspace_id: ctx.workspaceId, project_id: r.data.projectId, base_url: url.href, allowed_origins: brief.authorizedOrigins, dependency_origins: wanted }).select("id").single();
    if (c.error) return dbError(c.error);
    id = c.data.id;
  }
  const q = await ctx.db.rpc("enqueue_job", { p_project_id: r.data.projectId, p_kind: "explore", p_idempotency_key: r.data.idempotencyKey, p_payload: { connectionId: id, limits: explorationLimits.parse({}) } });
  if (q.error) return dbError(q.error);
  refresh(r.data.projectId);
  return ok(null);
}

// Outline & Script ----------------------------------------------------------------------------

export type SaveResult = { ok: true; script: ScriptVersion } | { ok: false; error: string; newer?: { id: string; version: number } };
const FORBIDDEN = "You don't have permission to change this script.";

async function store(ctx: LiveContext, projectId: string, parentId: string | null, board: unknown): Promise<SaveResult> {
  const parsed = storyboard.safeParse(board);
  if (!parsed.success) return { ok: false, error: `This couldn't be saved: ${parsed.error.issues[0]?.message ?? "something in it isn't valid"}.` };
  const known = new Set((await loadEvidence(ctx, projectId, parsed.data.scenes.flatMap((s) => s.evidenceIds))).map((e) => e.id));
  // Looking at a new address removes old evidence. A dead link shouldn't stop someone from saving their words.
  const scenes = parsed.data.scenes.map((s) => tidyScene({ ...s, evidenceIds: s.evidenceIds.filter((id) => known.has(id)) }));
  const { data, error } = await ctx.db.rpc("save_storyboard_version", { p_project_id: projectId, p_parent_id: parentId as string, p_storyboard: { ...parsed.data, scenes } });
  if (error?.message === "stale_parent") {
    const newer = (await ctx.db.from("storyboard_versions").select("id,version").eq("project_id", projectId).order("version", { ascending: false }).limit(1).maybeSingle()).data;
    return { ok: false, error: "A newer version of this script was saved while you were editing.", ...(newer ? { newer } : {}) };
  }
  if (error) { const r = dbError(error); return { ok: false, error: error.message === "forbidden" ? FORBIDDEN : r.ok ? "" : r.error }; }
  const script = await loadVersion(ctx, projectId, data);
  if (!script) return { ok: false, error: "The script was saved but couldn't be read back. Reload the page." };
  refresh(projectId);
  return { ok: true, script };
}

const save = z.object({ projectId: uuid, parentId: uuid.nullable(), title: z.string(), conceptId: uuid.nullable(), scenes: z.array(z.unknown()).max(100) });
export async function saveScript(input: z.input<typeof save>): Promise<SaveResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return { ok: false, error: SAMPLE_READ_ONLY };
  const r = save.safeParse(input);
  if (!r.success) return { ok: false, error: "That request wasn't understood. Your edits are still on this page." };
  return store(ctx, r.data.projectId, r.data.parentId, { title: r.data.title.trim() || "Untitled script", conceptId: r.data.conceptId, scenes: r.data.scenes });
}

/** A first outline made by rules from the founder's brief, or from a workflow Brag noticed. No AI is involved. */
export async function startOutline(projectId: string, workflowId?: string): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const project = await getProject(ctx, projectId);
  if (!project.brief.applicationUrl) return fail("Add your app's web address first.");
  const seen = workflowId && uuid.safeParse(workflowId).success ? await loadWorkflow(ctx, projectId, workflowId) : null;
  if (workflowId && !seen) return fail("That workflow is no longer here. Reload the page.");
  const r = await store(ctx, projectId, null, starterOutline(project.brief, randomUUID, seen ?? undefined));
  return r.ok ? ok(null) : fail(r.newer ? "This project already has a script. Open Outline & Script to edit it." : r.error);
}

export async function restoreVersion(projectId: string, versionId: string, latestId: string): Promise<SaveResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return { ok: false, error: SAMPLE_READ_ONLY };
  if (![projectId, versionId, latestId].every((x) => uuid.safeParse(x).success)) return { ok: false, error: "That version doesn't exist." };
  const old = await loadVersion(ctx, projectId, versionId);
  if (!old) return { ok: false, error: "That version doesn't exist." };
  return store(ctx, projectId, latestId, { title: old.title, conceptId: old.conceptId, scenes: old.scenes });
}

export type ApproveResult = { ok: true } | { ok: false; error: string; problems?: Problem[]; confirm?: { sceneKey: string; title: string }[] };
/** Reads the saved version again and checks that, never what the browser says it contains. */
export async function approveScript(projectId: string, versionId: string, confirmed: string[]): Promise<ApproveResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return { ok: false, error: SAMPLE_READ_ONLY };
  if (![projectId, versionId].every((x) => uuid.safeParse(x).success)) return { ok: false, error: "That version doesn't exist." };
  const [project, script] = await Promise.all([getProject(ctx, projectId), loadVersion(ctx, projectId, versionId)]);
  if (!script) return { ok: false, error: "That version doesn't exist." };
  const evidence = await loadEvidence(ctx, projectId, script.scenes.flatMap((s) => s.evidenceIds));
  const problems = checkScript(script, checkContext(project, evidence));
  if (blocksApproval(problems)) return { ok: false, error: "A few things need your attention before you can approve.", problems };
  const claims = scenesToConfirm(script.scenes);
  if (claims.some((s) => !confirmed.includes(s.sceneKey))) return { ok: false, error: "Confirm what your recording will show.", confirm: claims.map((s) => ({ sceneKey: s.sceneKey, title: s.title })) };
  const { error } = await ctx.db.rpc("approve_storyboard_version", { p_version_id: versionId });
  if (error) return { ok: false, error: error.message === "not_latest_version" ? "A newer version of this script exists. Reload to see it, then approve that one." : error.message === "forbidden" ? FORBIDDEN : "The script couldn't be approved. Try again." };
  refresh(projectId);
  return { ok: true };
}

const pick = z.object({ projectId: uuid, conceptId: uuid, parentId: uuid.nullable(), idempotencyKey: uuid });
export async function writeFromIdea(input: z.input<typeof pick>): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const r = pick.safeParse(input);
  if (!r.success) return fail("That request wasn't understood. Reload the page and try again.");
  const s = await ctx.db.rpc("select_concept", { p_concept_id: r.data.conceptId });
  if (s.error) return dbError(s.error);
  const q = await ctx.db.rpc("enqueue_job", { p_project_id: r.data.projectId, p_kind: "draft_storyboard", p_idempotency_key: r.data.idempotencyKey, p_payload: { conceptId: r.data.conceptId, parentVersionId: r.data.parentId } });
  if (q.error) return dbError(q.error);
  refresh(r.data.projectId);
  return ok(null);
}
