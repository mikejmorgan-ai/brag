"use server";
import { revalidatePath } from "next/cache";
import { readVideoPlan } from "@brag/contracts";
import { z } from "zod";
import { startJob } from "@/app/actions";
import { getProject } from "@/lib/projects";
import { dbError, fail, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext } from "@/lib/session";
import { readForm } from "./form";

/** Saves the format choices. When asked, it also asks for a new script that follows them. */
export async function saveFormat(projectId: string, _: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const read = readForm(form);
  if (!read.ok) return fail("Check the highlighted fields.", read.fields);
  const { id } = await getProject(ctx, projectId);
  const current = await ctx.db.from("project_briefs").select("video_plan").eq("project_id", id).maybeSingle();
  if (current.error) return dbError(current.error);
  // Scene voices are chosen on the Voiceover page, so the form doesn't carry them.
  const plan = { ...read.plan, sceneVoices: readVideoPlan(current.data?.video_plan).sceneVoices };
  const { data, error } = await ctx.db.from("project_briefs").update({ video_plan: plan, features_exclude: read.leaveOut }).eq("project_id", id).select("project_id").maybeSingle();
  if (error) return dbError(error);
  if (!data) return fail("These choices weren't saved. Reload the page and try again.");
  revalidatePath(`/projects/${id}`, "layout");
  if (form.get("rewrite") !== "on") return ok(null, "Saved. The next script Brag writes follows these.");

  const key = z.uuid().safeParse(form.get("requestKey"));
  if (!key.success) return fail("Saved. Reload the page to write the script again.");
  const latest = await ctx.db.from("storyboard_versions").select("id,concept_id").eq("project_id", id).order("version", { ascending: false }).limit(1).maybeSingle();
  if (latest.error) return dbError(latest.error);
  const job = await startJob({ projectId: id, kind: "draft_storyboard", idempotencyKey: key.data, payload: { conceptId: latest.data?.concept_id ?? null, parentVersionId: latest.data?.id ?? null } });
  revalidatePath(`/projects/${id}`, "layout");
  return job.ok ? ok(null, "Saved. Brag is writing a new script.") : job;
}
