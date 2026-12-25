"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { allowedMutation, sceneSpec, type Storyboard } from "@brag/contracts";
import { dbError, fail, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext } from "@/lib/session";
import { parseRecipe } from "./recipe.ts";

const ids = z.object({ projectId: z.uuid(), versionId: z.uuid(), sceneKey: z.uuid() });
const field = (form: FormData, name: string) => String(form.get(name) ?? "");

/**
 * Saves the steps Brag may perform for one scene, and which buttons may change data. Pressing the button
 * is the approval: it saves a new script version with these steps and approves it.
 */
export async function saveSteps(at: z.input<typeof ids>, _: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const key = ids.safeParse(at);
  if (!key.success) return fail("Reload the page and try again.");
  const { projectId, versionId, sceneKey } = key.data;
  const recipe = parseRecipe(field(form, "steps"));
  if (!recipe.ok) return fail(recipe.problem, { steps: recipe.problem });

  const [version, scenes, brief] = await Promise.all([
    ctx.db.from("storyboard_versions").select("title,concept_id").eq("id", versionId).eq("project_id", projectId).maybeSingle(),
    ctx.db.from("scenes").select("scene_key,spec").eq("storyboard_version_id", versionId).order("position"),
    ctx.db.from("project_briefs").select("authorized_origins,allowed_mutations").eq("project_id", projectId).maybeSingle(),
  ]);
  if (version.error || scenes.error || brief.error) return dbError((version.error ?? scenes.error ?? brief.error)!);
  if (!version.data || !brief.data) return fail("Reload the page and try again.");

  let origin = "";
  const next: Storyboard["scenes"] = [];
  for (const row of scenes.data) {
    const spec = sceneSpec.parse(row.spec);
    if (row.scene_key !== sceneKey) { next.push(spec); continue; }
    origin = new URL(spec.start.url).origin;
    const changed = sceneSpec.safeParse({ ...spec, mode: "automated", actions: recipe.actions, completion: recipe.completion });
    if (!changed.success) return fail(changed.error.issues[0]!.message);
    next.push(changed.data);
  }
  if (!brief.data.authorized_origins.includes(origin)) return fail("This scene starts on an address that isn't on your allowed list. Add it under Your app.");
  const elsewhere = recipe.actions.find((a) => a.kind === "navigate" && !brief.data!.authorized_origins.includes(new URL(a.url).origin));
  if (elsewhere) return fail("Brag may only go to addresses on your allowed list.");

  // The list for this address is what the form says now: removing a name withdraws the permission.
  const labels = [...new Set(field(form, "changes").split("\n").map((l) => l.trim()).filter(Boolean))];
  const others = z.array(allowedMutation).catch([]).parse(brief.data.allowed_mutations).filter((m) => m.origin !== origin);
  const mutations = z.array(allowedMutation).max(20).safeParse([...others, ...labels.map((label) => ({ label, origin, reset: "Reset the demo account's data" }))]);
  if (!mutations.success) return fail("List up to 20 button names.");
  const saved = await ctx.db.from("project_briefs").update({ allowed_mutations: mutations.data }).eq("project_id", projectId).select("project_id");
  if (saved.error) return dbError(saved.error);

  const made = await ctx.db.rpc("save_storyboard_version", { p_project_id: projectId, p_parent_id: versionId,
    p_storyboard: { title: version.data.title, conceptId: version.data.concept_id, scenes: next } });
  if (made.error) return dbError(made.error);
  const approved = await ctx.db.rpc("approve_storyboard_version", { p_version_id: made.data });
  if (approved.error) return dbError(approved.error);
  revalidatePath(`/projects/${projectId}`, "layout");
  return ok(null, "Steps saved. Run a test next.");
}

export async function saveDemoLogin(projectId: string, _: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const id = z.uuid().safeParse(projectId);
  const login = z.object({ loginUrl: z.url({ protocol: /^https?$/, message: "Enter the full address of your sign-in page." }).max(2048),
    username: z.string().trim().min(1, "Enter the demo account's email or username.").max(320), password: z.string().min(1, "Enter the demo account's password.").max(500) })
    .safeParse({ loginUrl: field(form, "loginUrl").trim(), username: field(form, "username"), password: field(form, "password") });
  if (!id.success) return fail("Reload the page and try again.");
  if (!login.success) return fail("Check the highlighted fields.", Object.fromEntries(login.error.issues.map((i) => [String(i.path[0]), i.message])));

  const [connection, brief] = await Promise.all([
    ctx.db.from("application_connections").select("id").eq("project_id", id.data).maybeSingle(),
    ctx.db.from("project_briefs").select("application_url,authorized_origins").eq("project_id", id.data).maybeSingle(),
  ]);
  if (connection.error || brief.error) return dbError((connection.error ?? brief.error)!);
  if (!brief.data?.authorized_origins.includes(new URL(login.data.loginUrl).origin)) return fail("Check the highlighted fields.", { loginUrl: "The sign-in page has to be on an address you allowed under Your app." });
  if (!connection.data) {
    const made = await ctx.db.from("application_connections").insert({ workspace_id: ctx.workspaceId, project_id: id.data, base_url: brief.data.application_url, allowed_origins: brief.data.authorized_origins });
    if (made.error) return dbError(made.error);
  }
  const r = await ctx.db.rpc("set_demo_login", { p_project_id: id.data, p_login_url: login.data.loginUrl, p_username: login.data.username, p_password: login.data.password });
  if (r.error) return dbError(r.error);
  revalidatePath(`/projects/${id.data}`, "layout");
  return ok(null, "Sign-in saved");
}

export async function removeDemoLogin(projectId: string): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const id = z.uuid().safeParse(projectId);
  if (!id.success) return fail("Reload the page and try again.");
  const r = await ctx.db.rpc("remove_demo_login", { p_project_id: id.data });
  if (r.error) return dbError(r.error);
  revalidatePath(`/projects/${id.data}`, "layout");
  return ok(null);
}
