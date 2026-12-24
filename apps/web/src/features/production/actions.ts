"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { projectBrief, storyboard } from "@brag/contracts";
import { submitForFunding } from "@/app/actions";
import { getProject } from "@/lib/projects";
import { dbError, fail, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext } from "@/lib/session";
import { loadProduction } from "./data";
import { checkFraming } from "./framing";

const refresh = () => revalidatePath("/projects", "layout");

export async function saveVoice(projectId: string, voiceId: string): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const id = projectBrief.shape.voiceId.min(1).safeParse(voiceId);
  if (!id.success) return fail("Choose a voice.");
  const { data, error } = await ctx.db.from("project_briefs").update({ voice_id: id.data }).eq("project_id", z.uuid().parse(projectId)).select("project_id");
  if (error) return dbError(error);
  if (!data.length) return fail("You don't have permission to change this project.");
  refresh();
  return ok(null, "Saved");
}

export async function saveFraming(sceneRunId: string, input: unknown): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const run = await ctx.db.from("scene_runs").select("id,workspace_id,video_artifact_id").eq("id", z.uuid().parse(sceneRunId)).maybeSingle();
  if (!run.data?.video_artifact_id) return fail("That recording isn't available anymore.");
  const video = await ctx.db.from("artifacts").select("duration_ms").eq("id", run.data.video_artifact_id).maybeSingle();
  if (!video.data?.duration_ms) return fail("That recording isn't available anymore.");
  const f = checkFraming(input, video.data.duration_ms);
  if (!f.ok) return fail(f.error);
  const row = { trim_start_ms: f.framing.trimStartMs, trim_end_ms: f.framing.trimEndMs, focus: f.framing.focus };
  // Members may change these columns but not move the row, so this is an update and then an insert, not an upsert.
  const change = () => ctx.db.from("scene_framing").update(row).eq("scene_run_id", run.data!.id).select("scene_run_id");
  let r = await change();
  if (!r.error && !r.data.length) {
    r = await ctx.db.from("scene_framing").insert({ ...row, scene_run_id: run.data.id, workspace_id: run.data.workspace_id }).select("scene_run_id");
    if (r.error?.code === "23505") r = await change();
  }
  if (r.error) return dbError(r.error);
  refresh();
  return ok(null, "Saved");
}

/** Saves a new version of the script with one scene's words changed. The old approval no longer applies. */
export async function saveNarration(projectId: string, versionId: string, sceneKey: string, _: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const narration = String(form.get("narration") ?? "").trim();
  if (narration.length > 1500) return fail("Check the highlighted fields.", { narration: "Keep each scene under 1,500 characters." });
  const [version, scenes] = await Promise.all([
    ctx.db.from("storyboard_versions").select("title,concept_id").eq("id", z.uuid().parse(versionId)).eq("project_id", z.uuid().parse(projectId)).maybeSingle(),
    ctx.db.from("scenes").select("scene_key,spec").eq("storyboard_version_id", versionId).order("position"),
  ]);
  if (!version.data || !scenes.data) return fail("That script isn't available anymore. Reload the page.");
  const next = storyboard.safeParse({ title: version.data.title, conceptId: version.data.concept_id, scenes: scenes.data.map((s) => (s.scene_key === sceneKey && s.spec && typeof s.spec === "object" ? { ...s.spec, narration } : s.spec)) });
  if (!next.success) return fail("The script has a problem in another scene. Open Outline & Script to fix it.");
  const { error } = await ctx.db.rpc("save_storyboard_version", { p_project_id: projectId, p_parent_id: versionId, p_storyboard: next.data });
  if (error) return dbError(error);
  refresh();
  return ok(null, "Saved. Approve the script again to continue.");
}

/** The database checks permission and consent. Whether the video still matches the project is decided here. */
export async function submitVideo(projectId: string, prev: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const { current } = await loadProduction(ctx, await getProject(ctx, projectId));
  if (!current || current.id !== form.get("renderId")) return fail("This video no longer matches your project. Make an updated one, then submit it.");
  if (current.fixture) return fail("A video with a test voice can't be submitted.");
  return submitForFunding(prev, form);
}
