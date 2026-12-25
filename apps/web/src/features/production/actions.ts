"use server";
import { revalidatePath } from "next/cache";
import { readVideoPlan } from "@brag/contracts";
import { z } from "zod";
import { dbError, fail, invalid, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext } from "@/lib/session";
import { loadCatalog } from "./data";

/** Only a voice the provider really listed can be saved. */
export async function saveVoice(projectId: string, voiceId: string): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const input = z.object({ projectId: z.uuid(), voiceId: z.string().min(1).max(120) }).safeParse({ projectId, voiceId });
  if (!input.success) return invalid(input.error);
  const catalog = await loadCatalog(ctx);
  if (!catalog?.voices.some((v) => v.id === input.data.voiceId)) return fail("That voice isn't in the list any more. Reload the voices and choose again.");
  const { data, error } = await ctx.db.from("project_briefs").update({ voice_id: input.data.voiceId }).eq("project_id", input.data.projectId).select("project_id").maybeSingle();
  if (error) return dbError(error);
  if (!data) return fail("You don't have permission to change this project.");
  revalidatePath(`/projects/${input.data.projectId}`, "layout");
  return ok(null, "Voice saved");
}

/** One scene can use its own voice. An empty choice goes back to the video's voice. */
export async function saveSceneVoice(projectId: string, sceneKey: string, voiceId: string): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const input = z.object({ projectId: z.uuid(), sceneKey: z.string().min(1).max(80), voiceId: z.string().max(120) }).safeParse({ projectId, sceneKey, voiceId });
  if (!input.success) return invalid(input.error);
  if (input.data.voiceId) {
    const catalog = await loadCatalog(ctx);
    if (!catalog?.voices.some((v) => v.id === input.data.voiceId)) return fail("That voice isn't in the list any more. Reload the voices and choose again.");
  }
  const brief = await ctx.db.from("project_briefs").select("video_plan").eq("project_id", input.data.projectId).maybeSingle();
  if (brief.error) return dbError(brief.error);
  if (!brief.data) return fail("You don't have permission to change this project.");
  const plan = readVideoPlan(brief.data.video_plan), sceneVoices = { ...plan.sceneVoices };
  if (input.data.voiceId) sceneVoices[input.data.sceneKey] = input.data.voiceId;
  else delete sceneVoices[input.data.sceneKey];
  const { data, error } = await ctx.db.from("project_briefs").update({ video_plan: { ...plan, sceneVoices } }).eq("project_id", input.data.projectId).select("project_id").maybeSingle();
  if (error) return dbError(error);
  if (!data) return fail("You don't have permission to change this project.");
  revalidatePath(`/projects/${input.data.projectId}`, "layout");
  return ok(null, "Voice saved");
}
