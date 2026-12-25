"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { explorationLimits, storyboard, type Storyboard } from "@brag/contracts";
import { authorizeAction, DestinationError, fetchPublic, parseApplicationUrl } from "@brag/security";
import { startJob } from "@/app/actions";
import { getProject } from "@/lib/projects";
import { dbError, fail, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext, type LiveContext } from "@/lib/session";
import { loadVersion, type OutlineVersion } from "./data";
import { findLinks, MAX_LINKS, pageText, type ReferenceLink } from "./links";
import { checkOutline, outside } from "./outline";

const refresh = (projectId: string) => revalidatePath(`/projects/${projectId}`, "layout");
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
const latestOf = async ({ db }: LiveContext, projectId: string) => (await db.from("storyboard_versions").select("id,version").eq("project_id", projectId).order("version", { ascending: false }).limit(1).maybeSingle()).data;

/** Records the founder's go-ahead for this address, then queues the read. The worker checks the address again before opening it. */
export async function startAssessment(projectId: string, _: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const { id, brief } = await getProject(ctx, projectId), base = brief.applicationUrl;
  if (!base || !brief.authorizedOrigins.includes(new URL(base).origin)) return fail("Add your app's web address to the project first.");
  const key = z.uuid().safeParse(form.get("requestKey"));
  if (!key.success) return fail("Reload the page and try again.");
  const extra: string[] = [];
  for (const line of String(form.get("dependencyOrigins") ?? "").split("\n").map((x) => x.trim()).filter(Boolean)) {
    try { extra.push(parseApplicationUrl(/^[a-z][a-z0-9+.-]*:/i.test(line) ? line : `https://${line}`).origin); }
    catch (e) { return fail("Check the highlighted fields.", { dependencyOrigins: `${line.slice(0, 100)}: ${e instanceof DestinationError ? e.message : "not valid"}` }); }
  }
  const dependencies = [...new Set(extra)].filter((o) => !brief.authorizedOrigins.includes(o));
  if (dependencies.length > 20) return fail("Check the highlighted fields.", { dependencyOrigins: "List up to 20 addresses." });

  const current = await ctx.db.from("application_connections").select("id,base_url,allowed_origins,dependency_origins").eq("project_id", id).maybeSingle();
  if (current.error) return dbError(current.error);
  let connection = current.data?.id;
  if (current.data && !(current.data.base_url === base && same(current.data.allowed_origins, brief.authorizedOrigins) && same(current.data.dependency_origins, dependencies))) {
    const active = await ctx.db.from("jobs").select("id").eq("project_id", id).eq("kind", "explore").in("status", ["queued", "running"]).limit(1);
    if (active.error) return dbError(active.error);
    if (active.data.length) return fail("Brag is still reading your app. Wait for it to finish, or cancel it first.");
    // Permission is recorded per address, so a different address starts a new record and drops what was read from the old one.
    const gone = await ctx.db.from("application_connections").delete().eq("id", current.data.id).select("id");
    if (gone.error) return dbError(gone.error);
    connection = undefined;
  }
  if (!connection) {
    const made = await ctx.db.from("application_connections").insert({ workspace_id: ctx.workspaceId, project_id: id, base_url: base, allowed_origins: brief.authorizedOrigins, dependency_origins: dependencies }).select("id").single();
    if (made.error) return dbError(made.error);
    connection = made.data.id;
  }
  const job = await startJob({ projectId: id, kind: "explore", idempotencyKey: key.data, payload: { connectionId: connection, limits: explorationLimits.parse({}) } });
  refresh(id);
  return job.ok ? ok(null, "Request sent") : job;
}

/** Reads the pasted public pages now, so no worker is needed. Page text is stored as material for the script, never as instructions. */
export async function saveLinks(projectId: string, _: unknown, form: FormData): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const { id } = await getProject(ctx, projectId);
  const marketing = String(form.get("marketingUrl") ?? "").slice(0, 2000), rest = String(form.get("helpfulLinks") ?? "").slice(0, 10_000);
  const first = findLinks(marketing), more = findLinks(rest);
  const problem = (typed: string, found: { links: string[]; refused: string[] }) =>
    found.refused.length ? `Brag can't open ${found.refused[0]}. Use a public page without a key or code in the address.` : typed.trim() && !found.links.length ? "There's no web address in this." : null;
  const fields = Object.fromEntries([["marketingUrl", problem(marketing, first)], ["helpfulLinks", problem(rest, more)]].filter(([, v]) => v)) as Record<string, string>;
  if (Object.keys(fields).length) return fail("Check the highlighted fields.", fields);
  const wanted = [...new Set([...first.links, ...more.links])];
  if (wanted.length > MAX_LINKS) return fail("Check the highlighted fields.", { helpfulLinks: `Paste up to ${MAX_LINKS} links.` });
  const read = await Promise.all(wanted.map(async (url, i): Promise<ReferenceLink> => {
    const kind = i === 0 && first.links.length ? "marketing" : "link";
    try {
      const page = await fetchPublic(url);
      return { url, kind, ...(page.status === 200 ? pageText(new TextDecoder().decode(page.body), page.type) : { title: "", text: "" }) };
    } catch { return { url, kind, title: "", text: "" }; }
  }));
  const { error } = await ctx.db.from("project_briefs").update({ reference_links: read }).eq("project_id", id);
  if (error) return dbError(error);
  refresh(id);
  const got = read.filter((l) => l.text).length;
  return ok(null, !read.length ? "Links removed" : `Read ${got} of ${read.length} ${read.length === 1 ? "link" : "links"}`);
}

export type SaveResult = ActionResult<OutlineVersion> | { ok: false; error: string; fields?: undefined; conflict: { id: string; version: number } };
/** Every save is a new version. A save from an older version is refused, and the editor keeps what was typed. */
export async function saveOutline(projectId: string, parentId: string | null, input: Storyboard): Promise<SaveResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const parent = z.uuid().nullable().safeParse(parentId), shape = z.looseObject({ title: z.string(), conceptId: z.uuid().nullable(), scenes: z.array(z.looseObject({ sceneKey: z.uuid(), title: z.string(), goal: z.string(), narration: z.string().max(20_000), steps: z.array(z.string()).max(100), onScreenText: z.array(z.string()).max(100), start: z.object({ url: z.string(), state: z.string() }), evidenceIds: z.array(z.uuid()) })).max(100) }).safeParse(input);
  if (!parent.success || !shape.success) return fail("That outline couldn't be read. Reload the page and try again.");
  const { id, brief } = await getProject(ctx, projectId);
  const checked = checkOutline(shape.data as unknown as Storyboard, brief.authorizedOrigins);
  if (!checked.ok) return fail("Check the highlighted fields.", checked.fields);
  const { board } = checked, blocked = startErrors(board, brief.authorizedOrigins);
  if (blocked) return fail("Check the highlighted fields.", blocked);

  // Findings and concepts from an earlier assessment may be gone. The scene stays; the dead reference goes.
  const ids = [...new Set(board.scenes.flatMap((s) => s.evidenceIds))];
  const [found, concept] = await Promise.all([
    ids.length ? ctx.db.from("application_findings").select("id").eq("project_id", id).in("id", ids) : null,
    board.conceptId ? ctx.db.from("video_concepts").select("id").eq("project_id", id).eq("id", board.conceptId).maybeSingle() : null,
  ]);
  if (found?.error) return dbError(found.error);
  if (concept?.error) return dbError(concept.error);
  const alive = new Set(found?.data.map((r) => r.id));
  const clean = storyboard.parse({ ...board, conceptId: concept?.data?.id ?? null, scenes: board.scenes.map((s) => ({ ...s, evidenceIds: s.evidenceIds.filter((e) => alive.has(e)) })) });

  const { data, error } = await ctx.db.rpc("save_storyboard_version", { p_project_id: id, p_parent_id: parent.data as string, p_storyboard: clean });
  if (error?.message === "stale_parent") { const newer = await latestOf(ctx, id); if (newer) return { ok: false, error: `Version ${newer.version} was saved while you were editing.`, conflict: newer }; }
  if (error) return dbError(error);
  const saved = await loadVersion(ctx, id, data);
  refresh(id);
  return saved ? ok(saved, `Saved as version ${saved.version}`) : fail("Saved, but the new version couldn't be loaded. Reload the page.");
}
function startErrors(board: Storyboard, origins: string[]): Record<string, string> | null {
  const bad = board.scenes.flatMap((s, i) => authorizeAction({ kind: "navigate", url: s.start.url }, { mode: "scene", allowedOrigins: origins, allowedMutations: [] }, origins[0] ?? "").allowed ? [] : [[`scenes.${i}.start`, outside(origins)]]);
  return bad.length ? Object.fromEntries(bad) as Record<string, string> : null;
}

/** `confirmed` holds the scenes whose result the founder says their recording will really show. */
export async function approveOutline(projectId: string, versionId: string, confirmed: string[]): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const keys = z.array(z.uuid()).max(100).safeParse(confirmed), { id, brief } = await getProject(ctx, projectId);
  const v = z.uuid().safeParse(versionId).success ? await loadVersion(ctx, id, versionId) : null;
  if (!v || !keys.success) return fail("That version isn't in this project.");
  const bad = startErrors(v.board, brief.authorizedOrigins);
  if (bad) return fail(`Scene ${v.board.scenes.findIndex((_, i) => bad[`scenes.${i}.start`]) + 1} starts outside your app. Fix its start address and save first.`);
  const missing = v.board.scenes.filter((s) => s.claimsOutcome && !keys.data.includes(s.sceneKey));
  if (missing.length) return fail("Confirm every result your recording will show.", Object.fromEntries(missing.map((s) => [s.sceneKey, "Confirm this one"])));
  const { error } = await ctx.db.rpc("approve_storyboard_version", { p_version_id: v.id });
  if (error) return dbError(error);
  refresh(id);
  return ok(null, "Approved");
}

export async function draftFromConcept(projectId: string, conceptId: string, parentVersionId: string | null, idempotencyKey: string): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const { id } = await getProject(ctx, projectId);
  const c = z.uuid().safeParse(conceptId).success ? await ctx.db.from("video_concepts").select("id").eq("id", conceptId).eq("project_id", id).maybeSingle() : null;
  if (!c?.data) return fail("That concept isn't in this project any more.");
  const picked = await ctx.db.rpc("select_concept", { p_concept_id: c.data.id });
  if (picked.error) return dbError(picked.error);
  const job = await startJob({ projectId: id, kind: "draft_storyboard", idempotencyKey, payload: { conceptId: c.data.id, parentVersionId } });
  refresh(id);
  return job.ok ? ok(null) : job;
}
