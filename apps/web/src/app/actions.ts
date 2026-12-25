"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DestinationError, parseApplicationUrl } from "@brag/security";
import { brandKit, fundingSubmission, jobPayloads, projectBrief, readVideoPlan, type JobKind } from "@brag/contracts";
import { approvedSiteBrand } from "@/features/brands/approve";
import { importedOutline } from "@/features/brief/outline";
import { parseBrief, type ImportedBrand } from "@/features/brief/parse";
import { supabaseConfig } from "@/lib/config";
import { homePage, sniffImage } from "@/features/brands/scan";
import { fetchPage, storeLogo } from "@/features/brands/server";
import { fromBrief } from "@/lib/projects";
import { dbError, fail, invalid, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { createDb, getContext, type LiveContext } from "@/lib/session";

// Auth --------------------------------------------------------------------------------

const credentials = z.object({ email: z.email("Enter a valid email address"), password: z.string().min(10, "Use at least 10 characters").max(200) });
const siteUrl = () => process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000");

function authError(code: string | undefined, otherwise: string) {
  if (code === "weak_password") return "Choose a stronger password.";
  if (code === "email_address_not_authorized") return "Brag can't send email to that address yet, so it can't confirm it.";
  if (code === "over_email_send_rate_limit" || code === "over_request_rate_limit") return "Too many tries just now. Wait a few minutes, then try again.";
  return otherwise;
}

export async function signIn(_: unknown, form: FormData): Promise<ActionResult> {
  const input = z.object({ email: credentials.shape.email, password: z.string().min(1, "Enter your password") }).safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  if (!supabaseConfig) redirect("/setup");
  const { error } = await (await createDb()).auth.signInWithPassword(input.data);
  if (error) return fail(error.code === "email_not_confirmed" ? "Confirm your email first. Check your inbox for the link." : "That email and password don't match an account.");
  redirect("/projects");
}
export async function signUp(_: unknown, form: FormData): Promise<ActionResult> {
  const input = credentials.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  if (!supabaseConfig) redirect("/setup");
  const { data, error } = await (await createDb()).auth.signUp({ ...input.data, options: { emailRedirectTo: `${siteUrl()}/auth/callback` } });
  if (error) return fail(authError(error.code, "That account couldn't be created. If you already have one, sign in."));
  if (!data.session) return ok(null, "Check your email for a link to finish creating your account.");
  redirect("/projects");
}
export async function sendSignInLink(_: unknown, form: FormData): Promise<ActionResult> {
  const input = z.object({ email: credentials.shape.email }).safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  if (!supabaseConfig) redirect("/setup");
  const { error } = await (await createDb()).auth.signInWithOtp({ email: input.data.email, options: { emailRedirectTo: `${siteUrl()}/auth/callback` } });
  if (error) return fail(authError(error.code, "That link couldn't be sent. Try again."));
  return ok(null, "Check your email for your sign-in link.");
}
/** Runs from a button press, so a mail scanner that opens the link can't use it up. */
export async function confirmEmailLink(form: FormData): Promise<void> {
  if (!supabaseConfig) redirect("/setup");
  const hash = z.string().min(1).safeParse(form.get("token_hash"));
  const error = hash.success ? (await (await createDb()).auth.verifyOtp({ token_hash: hash.data, type: "email" })).error : true;
  redirect(error ? "/login?error=link" : "/projects");
}
export async function signInWithGoogle(): Promise<void> {
  if (!supabaseConfig) redirect("/setup");
  const { data, error } = await (await createDb()).auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${siteUrl()}/auth/callback` } });
  redirect(error || !data.url ? "/login?error=google" : data.url);
}
export async function signOut(): Promise<void> {
  if (supabaseConfig) await (await createDb()).auth.signOut();
  redirect("/login");
}

// Projects -------------------------------------------------------------------------------

const lines = z.string().default("").transform((s) => s.split("\n").map((x) => x.trim()).filter(Boolean));
const json = z.string().default("[]").transform((s, c) => { try { return JSON.parse(s) as unknown; } catch { c.addIssue("Invalid list"); return z.NEVER; } });
const projectForm = z.object({
  name: z.string().trim().max(120).default(""),
  brandKitId: z.union([z.literal(""), z.uuid()]).default("").transform((v) => v || null),
  applicationUrl: z.string().trim().default(""), audience: z.string().default(""), objective: z.string().default(""), primaryWorkflow: z.string().default(""),
  featuresEmphasize: lines, featuresExclude: lines, durationSeconds: z.coerce.number(), aspectRatio: z.string().default("16:9"), tone: z.string(),
  voiceId: z.string().default(""), callToAction: z.string().default(""), ctaKind: z.string().default(""), ctaUrl: z.string().trim().default(""), authorizedOrigins: lines, allowedMutations: json, pronunciations: json,
  vision: z.string().default(""), surpriseMe: z.string().default("").transform(Boolean), sourceBrief: z.string().default(""),
});

export async function saveProject(id: string | null, _: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const raw = projectForm.safeParse(Object.fromEntries(form));
  if (!raw.success) return invalid(raw.error);
  const { brandKitId, ...rest } = raw.data;
  let { name } = raw.data;
  if (!rest.applicationUrl) return invalid(new z.ZodError([{ code: "custom", path: ["applicationUrl"], message: "Enter your app's web address", input: undefined }]));
  if (!/^[a-z][a-z0-9+.-]*:/i.test(rest.applicationUrl)) rest.applicationUrl = `https://${rest.applicationUrl}`;
  {
    try { rest.applicationUrl = parseApplicationUrl(rest.applicationUrl).href; }
    catch (e) { return invalid(new z.ZodError([{ code: "custom", path: ["applicationUrl"], message: e instanceof DestinationError ? e.message : "Enter a valid address.", input: undefined }])); }
    if (rest.authorizedOrigins.length === 0) rest.authorizedOrigins = [new URL(rest.applicationUrl).origin];
  }
  if (rest.ctaUrl && !/^[a-z][a-z0-9+.-]*:/i.test(rest.ctaUrl)) rest.ctaUrl = `https://${rest.ctaUrl}`;
  name ||= new URL(rest.applicationUrl).hostname.replace(/^(www|app)\./, "");
  const origins: string[] = [];
  for (const o of rest.authorizedOrigins) {
    try { origins.push(parseApplicationUrl(o).origin); } catch (e) { return fail("Check the highlighted fields.", { authorizedOrigins: `${o}: ${e instanceof DestinationError ? e.message : "not valid"}` }); }
  }
  rest.authorizedOrigins = [...new Set(origins)];
  const own = new URL(rest.applicationUrl).origin;
  if (!rest.authorizedOrigins.includes(own)) rest.authorizedOrigins = [own];
  const brief = projectBrief.safeParse(rest);
  if (!brief.success) return invalid(brief.error);

  if (id) {
    const p = await ctx.db.from("projects").update({ name, brand_kit_id: brandKitId }).eq("id", id).select("id").maybeSingle();
    if (p.error) return dbError(p.error);
    if (!p.data) return fail("You don't have permission to change this project.");
    const b = await ctx.db.from("project_briefs").update(fromBrief(brief.data)).eq("project_id", id);
    if (b.error) return dbError(b.error);
    revalidatePath(`/projects/${id}`, "layout");
    return ok(null, "Saved");
  }
  const newId = randomUUID();
  const imported = brief.data.sourceBrief ? parseBrief(brief.data.sourceBrief) : null;
  // A brand the person picked wins; then the one they approved from the website; then the pasted answer's.
  const approved = await approvedSiteBrand(ctx, form);
  const kitId = brandKitId ?? approved ?? (imported?.brand && form.get("createBrandKit") ? await importBrandKit(ctx, imported.brand) : null);
  const p = await ctx.db.from("projects").insert({ id: newId, workspace_id: ctx.workspaceId, name, brand_kit_id: kitId });
  if (p.error) return dbError(p.error);
  const b = await ctx.db.from("project_briefs").insert({ project_id: newId, workspace_id: ctx.workspaceId, ...fromBrief(brief.data), video_plan: readVideoPlan({ videoType: form.get("videoType") ?? undefined }) });
  if (b.error) { await ctx.db.from("projects").delete().eq("id", newId); return dbError(b.error); }
  revalidatePath("/projects");
  // A script in the founder's AI answer becomes the first draft, so there's something to approve right away.
  const board = imported && importedOutline(name, brief.data, imported);
  if (board && !(await ctx.db.rpc("save_storyboard_version", { p_project_id: newId, p_parent_id: null as unknown as string, p_storyboard: board })).error) redirect(`/projects/${newId}/storyboard`);
  redirect(`/projects/${newId}/map`);
}
export async function setArchived(id: string, archived: boolean): Promise<void> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return;
  await ctx.db.from("projects").update({ archived_at: archived ? new Date().toISOString() : null }).eq("id", z.uuid().parse(id));
  revalidatePath("/projects");
}
export async function deleteProject(id: string): Promise<void> {
  const ctx = await getContext();
  if (ctx.mode === "live") { const { error } = await ctx.db.from("projects").delete().eq("id", z.uuid().parse(id)); if (error) throw new Error(error.message); }
  revalidatePath("/projects");
  redirect("/projects");
}

/** A brand kit from the pasted answer. The logo is added on the Brand page: Brag doesn't fetch addresses from pasted text. */
async function importBrandKit(ctx: LiveContext, b: ImportedBrand): Promise<string | null> {
  const kit = brandKit.safeParse(b);
  if (!kit.success) return null;
  const k = kit.data;
  const same = await ctx.db.from("brand_kits").select("id").eq("workspace_id", ctx.workspaceId).eq("name", k.name).limit(1).maybeSingle();
  if (same.data) return same.data.id;
  const made = await ctx.db.from("brand_kits").insert({ workspace_id: ctx.workspaceId, name: k.name, primary_color: k.primaryColor, background_color: k.backgroundColor, text_color: k.textColor, opening_line: k.openingLine, closing_line: k.closingLine }).select("id").single();
  return made.data?.id ?? null;
}

// Brand kits -----------------------------------------------------------------------------------

export async function saveBrandKit(id: string | null, _: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const input = brandKit.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const b = input.data;
  const website = b.website ? homePage(b.website) : "";
  if (website === null) return fail("Check the highlighted fields.", { website: "Enter a website, such as example.com." });
  const row: { name: string; website: string; primary_color: string; background_color: string; text_color: string; opening_line: string; closing_line: string; logo_path?: string } =
    { name: b.name, website, primary_color: b.primaryColor, background_color: b.backgroundColor, text_color: b.textColor, opening_line: b.openingLine, closing_line: b.closingLine };
  const logo = form.get("logo"), suggested = form.get("logoUrl");
  if (logo instanceof File && logo.size > 0) {
    if (logo.size > 2 * 1024 * 1024) return fail("Check the highlighted fields.", { logo: "Use an image under 2 MB." });
    const bytes = new Uint8Array(await logo.arrayBuffer());
    if (!sniffImage(bytes)) return fail("Check the highlighted fields.", { logo: "Use a PNG, JPEG or WebP image." });
    const path = await storeLogo(ctx, bytes);
    if (!path) return fail("The logo couldn't be uploaded. Try again.");
    row.logo_path = path;
  } else if (typeof suggested === "string" && suggested) {
    // A suggestion that can't be fetched again doesn't block saving the brand.
    const found = await fetchPage(suggested.slice(0, 2048), { maxBytes: 300_000 }).catch(() => null);
    const path = found?.status === 200 ? await storeLogo(ctx, found.body) : null;
    if (path) row.logo_path = path;
  }
  const r = id ? await ctx.db.from("brand_kits").update(row).eq("id", id).select("id") : await ctx.db.from("brand_kits").insert({ ...row, workspace_id: ctx.workspaceId }).select("id");
  if (r.error) return dbError(r.error);
  if (!r.data.length) return fail("You don't have permission to change this brand.");
  revalidatePath("/brand");
  return ok(null, "Saved");
}
export async function deleteBrandKit(id: string): Promise<void> {
  const ctx = await getContext();
  if (ctx.mode === "live") await ctx.db.from("brand_kits").delete().eq("id", z.uuid().parse(id));
  revalidatePath("/brand");
}

// Funding review ------------------------------------------------------------------------------------

export async function submitForFunding(_: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const r = fundingSubmission.safeParse({ ...Object.fromEntries(form), consent: form.get("consent") === "on" });
  if (!r.success) return invalid(r.error);
  const f = r.data;
  const { error } = await ctx.db.rpc("submit_for_funding", { p_render_id: f.renderId, p_company: f.companyName, p_website: f.website, p_contact_name: f.contactName,
    p_contact_email: f.contactEmail, p_stage: f.stage, p_note: f.note, p_consent: f.consent });
  if (error) return dbError(error);
  revalidatePath("/projects", "layout");
  return ok(null, "Submitted");
}
export async function withdrawFunding(id: string): Promise<void> {
  const ctx = await getContext();
  if (ctx.mode === "live") { const { error } = await ctx.db.rpc("withdraw_funding", { p_submission_id: z.uuid().parse(id) }); if (error) throw new Error(error.message); }
  revalidatePath("/projects", "layout");
}
export async function reviewFunding(id: string, status: "in_review" | "closed"): Promise<void> {
  const ctx = await getContext();
  if (ctx.mode === "live") { const { error } = await ctx.db.rpc("review_funding", { p_submission_id: z.uuid().parse(id), p_status: status }); if (error) throw new Error(error.message); }
  revalidatePath("/submissions");
}

// Jobs ----------------------------------------------------------------------------------------------

const jobRequest = z.object({
  projectId: z.uuid(), kind: z.enum(Object.keys(jobPayloads) as [JobKind, ...JobKind[]]), idempotencyKey: z.uuid(),
  payload: z.record(z.string(), z.unknown()).default({}), storyboardVersionId: z.uuid().optional(), sceneKey: z.uuid().optional(),
});
/** The only way the app starts work. Runs happen in workers, never in a web request. */
export async function startJob(input: z.input<typeof jobRequest>): Promise<ActionResult<{ jobId: string }>> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail("The sample workspace can't do this.");
  const r = jobRequest.safeParse(input);
  if (!r.success) return invalid(r.error);
  const payload = jobPayloads[r.data.kind].safeParse(r.data.payload);
  if (!payload.success) return invalid(payload.error);
  const { data, error } = await ctx.db.rpc("enqueue_job", { p_project_id: r.data.projectId, p_kind: r.data.kind, p_idempotency_key: r.data.idempotencyKey,
    p_payload: payload.data, p_storyboard_version_id: r.data.storyboardVersionId, p_scene_key: r.data.sceneKey });
  return error ? dbError(error) : ok({ jobId: data });
}
export async function cancelJob(jobId: string): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const { error } = await ctx.db.rpc("cancel_job", { p_job_id: z.uuid().parse(jobId) });
  return error ? dbError(error) : ok(null);
}
