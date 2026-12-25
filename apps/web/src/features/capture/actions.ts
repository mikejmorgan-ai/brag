"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { sceneFraming, type SceneFraming } from "@brag/contracts";
import { dbError, fail, invalid, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext } from "@/lib/session";
import { checkFraming } from "./framing.ts";

/** Saves how one take is framed. The footage isn't touched, so only the finished video needs making again. */
export async function saveFraming(runId: string, input: SceneFraming): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const id = z.uuid().safeParse(runId), framing = sceneFraming.safeParse(input);
  if (!id.success) return invalid(id.error);
  if (!framing.success) return invalid(framing.error);
  const run = await ctx.db.from("scene_runs").select("workspace_id,project_id,video_artifact_id").eq("id", id.data).in("mode", ["guided", "capture"]).eq("outcome", "passed").maybeSingle();
  if (run.error) return dbError(run.error);
  const video = run.data?.video_artifact_id ? await ctx.db.from("artifacts").select("duration_ms").eq("id", run.data.video_artifact_id).maybeSingle() : null;
  if (!run.data || !video?.data?.duration_ms) return fail("That recording doesn't exist anymore.");
  const problem = checkFraming(framing.data, video.data.duration_ms)[0];
  if (problem) return fail(problem.message);

  const f = framing.data, row = { trim_start_ms: f.trimStartMs, trim_end_ms: f.trimEndMs, focus: f.focus };
  // Not an upsert: users may only update these three columns, and an upsert would write the keys too.
  const update = () => ctx.db.from("scene_framing").update(row).eq("scene_run_id", id.data).select("scene_run_id");
  let r = await update();
  if (!r.error && !r.data.length) {
    r = await ctx.db.from("scene_framing").insert({ ...row, scene_run_id: id.data, workspace_id: run.data.workspace_id }).select("scene_run_id");
    if (r.error?.code === "23505") r = await update();
  }
  if (r.error) return r.error.code === "42501" ? fail("You don't have permission to change this scene.") : dbError(r.error);
  revalidatePath(`/projects/${run.data.project_id}`, "layout");
  return ok(null, "Saved");
}
