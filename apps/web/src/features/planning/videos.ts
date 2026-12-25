"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { videoConcept, type VideoConcept } from "@brag/contracts";
import { startJob } from "@/app/actions";
import { getProject } from "@/lib/projects";
import { dbError, fail, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext, type LiveContext } from "@/lib/session";

const clip = (s: string, max: number) => s.length <= max ? s : s.slice(0, max);

/** Each chosen idea becomes its own video with its own script. The first stays in this project; the others get a project each. */
export async function makeVideos(projectId: string, conceptIds: string[]): Promise<ActionResult<{ made: string[]; note: string }>> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  // How many ideas a customer may take is decided here, when that becomes a paid feature.
  const ids = z.array(z.uuid()).min(1).max(3).safeParse([...new Set(conceptIds)]);
  if (!ids.success) return fail("Choose up to three ideas.");
  const project = await getProject(ctx, projectId);
  const [rows, latest] = await Promise.all([
    ctx.db.from("video_concepts").select("id,concept").eq("project_id", project.id).in("id", ids.data),
    ctx.db.from("storyboard_versions").select("id").eq("project_id", project.id).order("version", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (rows.error) return dbError(rows.error);
  if (latest.error) return dbError(latest.error);
  const picked = ids.data.flatMap((id) => {
    const c = videoConcept.safeParse(rows.data.find((r) => r.id === id)?.concept);
    return c.success ? [{ id, concept: c.data }] : [];
  });
  if (picked.length !== ids.data.length) return fail("One of those ideas isn't in this project any more. Reload the page.");

  const [first, ...others] = picked;
  const started = await startJob({ projectId: project.id, kind: "draft_storyboard", idempotencyKey: randomUUID(), payload: { conceptId: first!.id, parentVersionId: latest.data?.id ?? null } });
  if (!started.ok) return fail(started.error);
  await ctx.db.rpc("select_concept", { p_concept_id: first!.id });

  const made: string[] = [];
  let note = "";
  for (const { concept } of others) {
    const next = await copyProject(ctx, project.id, concept);
    if (!next.ok) { note = next.error; break; }
    made.push(next.data);
  }
  revalidatePath("/projects");
  revalidatePath(`/projects/${project.id}`, "layout");
  return ok({ made, note });
}

/** A new project with the same app, brand and links, aimed at one idea, with its script already started. */
async function copyProject(ctx: LiveContext, from: string, k: VideoConcept): Promise<ActionResult<string>> {
  const [project, brief] = await Promise.all([
    ctx.db.from("projects").select("name,brand_kit_id").eq("id", from).single(),
    ctx.db.from("project_briefs").select().eq("project_id", from).single(),
  ]);
  if (project.error) return dbError(project.error);
  if (brief.error) return dbError(brief.error);
  const id = randomUUID(), copy = { ...brief.data, updated_at: undefined };
  const made = await ctx.db.from("projects").insert({ id, workspace_id: ctx.workspaceId, name: clip(`${project.data.name}: ${k.title}`, 120), brand_kit_id: project.data.brand_kit_id });
  if (made.error) return dbError(made.error);
  const saved = await ctx.db.from("project_briefs").insert({ ...copy, project_id: id,
    audience: clip(k.viewer, 500), objective: clip(`${k.problem} The video ends on: ${k.payoff}`, 1000), primary_workflow: clip(k.primaryWorkflow, 1000),
    call_to_action: clip(copy.call_to_action || k.cta, 120), vision: clip(`Make this video: "${k.title}". Open on: "${k.hook}"\n${copy.vision}`.trim(), 5000) });
  const job = saved.error ? dbError(saved.error)
    : await startJob({ projectId: id, kind: "draft_storyboard", idempotencyKey: randomUUID(), payload: { conceptId: null, parentVersionId: null, fromProjectId: from } });
  if (!job.ok) {
    // An empty project helps nobody. A refused job took no video slot, so nothing is lost.
    await ctx.db.from("projects").delete().eq("id", id);
    return fail(job.error);
  }
  return ok(id);
}
