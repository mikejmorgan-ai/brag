import { BlockedError, JobError, sceneSpec, storyboard, type LlmProvider, type Storyboard } from "@brag/contracts";
import type { Handlers, JobContext } from "@brag/jobs";
import { z } from "zod";
import { loadConcept, loadContext } from "./context.ts";
import { checkRevision, revisionDraft, settleRevision, checkConcepts, checkOutline, checkScene, conceptsDraft, outlineDraft, sceneDraft, settleConcepts, settleOutline, settleRewrite, type Flag } from "./plan.ts";
import { CONCEPT_RULES, conceptInput, OUTLINE_RULES, outlineInput, repairInput, REVISE_RULES, reviseInput, rulesFor, SCENE_RULES, sceneInput } from "./prompts.ts";
import { InvalidOutputError } from "./providers/http.ts";

/** The last few things said on this project, oldest first. */
async function conversation({ db, job }: JobContext): Promise<{ founder: string; you: string }[]> {
  const jobs = await db.from("jobs").select("id,payload").eq("project_id", job.project_id).eq("workspace_id", job.workspace_id).eq("kind", "regenerate_scene").eq("status", "completed").is("payload->>sceneKey", null).order("created_at", { ascending: false }).limit(6);
  if (!jobs.data?.length) return [];
  const events = await db.from("job_events").select("job_id,message").in("job_id", jobs.data.map((j) => j.id)).eq("type", "chat.reply").order("id");
  const reply = new Map(events.data?.map((e) => [e.job_id, e.message]));
  return jobs.data.reverse().flatMap((j) => { const p = z.object({ instruction: z.string() }).safeParse(j.payload); return p.success ? [{ founder: p.data.instruction.slice(0, 1000), you: reply.get(j.id) ?? "" }] : []; });
}

const unusable = () => new JobError("invalid_output", "The AI provider's answer couldn't be used, even after one correction. Try again, or write the outline yourself.");
const stale = () => new JobError("stale_parent", "The outline changed while this was being written, so nothing was replaced. Start again from the newest version.");
const saveFailed = () => new JobError("save_failed", "The result couldn't be saved.", true);
type Ctx = Pick<JobContext, "log" | "signal">;

/** One answer and at most one correction. Problems left after that are settled in code, never sent back again. */
export async function generateChecked<T extends z.ZodType>(provider: LlmProvider, { log, signal }: Ctx, ask: { schema: T; schemaName: string; system: string; input: string; check: (draft: z.infer<T>) => string[] }): Promise<z.infer<T>> {
  const { check, ...request } = ask;
  let first: z.infer<T> | null = null, problems: string[];
  try { const draft = await provider.generate({ ...request, signal }); problems = check(draft); if (!problems.length) return draft; first = draft; }
  catch (e) { if (!(e instanceof InvalidOutputError)) throw e; problems = e.problems; }
  signal.throwIfAborted();
  await log("plan.correction", "The first draft broke a rule, so Brag asked for one correction", { problems: problems.length });
  try { return await provider.generate({ ...request, input: repairInput(ask.input, problems, first), signal }); }
  catch (e) { if (!(e instanceof InvalidOutputError)) throw e; if (first) return first; throw unusable(); }
}

async function latestVersion({ db, job }: JobContext) {
  const { data, error } = await db.from("storyboard_versions").select("id,parent_version_id,origin,created_at").eq("project_id", job.project_id).order("version", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new JobError("read_failed", "The outline couldn't be read.", true);
  return data;
}
/** Stops before paying for an answer that couldn't be saved. Returns the version if an earlier attempt already saved it. */
async function checkParent(ctx: JobContext, parent: string | null): Promise<string | null> {
  const latest = await latestVersion(ctx);
  if ((latest?.id ?? null) === parent) return null;
  if (ctx.job.attempt > 1 && latest?.origin === "ai" && latest.parent_version_id === parent && latest.created_at >= ctx.job.created_at) return latest.id;
  throw stale();
}
async function save(ctx: JobContext, parent: string | null, board: Storyboard, flags: Flag[]) {
  ctx.signal.throwIfAborted();
  const checked = storyboard.safeParse(board);
  if (!checked.success) throw unusable();
  const { data, error } = await ctx.db.rpc("worker_save_storyboard", { p_job_id: ctx.job.id, p_worker: ctx.workerId, p_parent_id: parent as string, p_storyboard: checked.data });
  if (error) throw error.message.includes("stale_parent") ? stale() : error.message.includes("unknown_evidence") ? new JobError("evidence_changed", "The assessment changed while this was being written. Try again.") : saveFailed();
  for (const f of flags) await ctx.log("outline.flag", f.text, { sceneKey: f.sceneKey }, "warn");
  return { storyboardVersionId: data };
}

export function createHandlers(getProvider: () => LlmProvider): Handlers {
  return {
    async plan_concepts(ctx) {
      const { db, job, log } = ctx, provider = getProvider(), plan = await loadContext(db, job, "evidence");
      await log("plan.reading", `Using ${plan.evidence.length} findings from ${plan.pages.length} pages`);
      const draft = await generateChecked(provider, ctx, { schema: conceptsDraft, schemaName: "video_concepts", system: CONCEPT_RULES, input: conceptInput(plan), check: (d) => checkConcepts(d, plan) });
      const { concepts, dropped, unknown } = settleConcepts(draft, plan);
      if (dropped) await log("plan.dropped", `Left out ${dropped} ${dropped === 1 ? "concept" : "concepts"} that the assessment doesn't back up`, {}, "warn");
      if (unknown) await log("plan.unknown_evidence", "Removed references to findings that don't exist", { count: unknown }, "warn");
      if (!concepts.length) throw unusable();
      ctx.signal.throwIfAborted();
      // A retry replaces what the earlier attempt saved.
      const cleared = await db.from("video_concepts").delete().eq("job_id", job.id);
      const saved = await db.from("video_concepts").insert(concepts.map((concept) => ({ workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, concept, provider: provider.id, model: provider.model }))).select("id");
      if (cleared.error || saved.error) throw saveFailed();
      return { conceptIds: saved.data.map((r) => r.id) };
    },

    async draft_storyboard(ctx) {
      const { conceptId, parentVersionId, fromProjectId } = ctx.payload, provider = getProvider();
      const done = await checkParent(ctx, parentVersionId);
      if (done) return { storyboardVersionId: done };
      const [plan, concept] = await Promise.all([loadContext(ctx.db, ctx.job, conceptId ? "evidence" : "anything", fromProjectId), conceptId ? loadConcept(ctx.db, ctx.job, conceptId) : null]);
      if (!plan.origins.includes(new URL(plan.brief.applicationUrl || "invalid:").origin)) throw new BlockedError("origin_not_authorized");
      const draft = await generateChecked(provider, ctx, { schema: outlineDraft, schemaName: "outline", system: rulesFor(OUTLINE_RULES, plan), input: outlineInput(plan, concept), check: (d) => checkOutline(d, plan) });
      const settled = settleOutline(draft, plan, conceptId, plan.brief.callToAction || concept?.cta || "");
      if ("missing" in settled) throw unusable();
      // Another project's findings can inform the words, but a saved script may only cite its own.
      const board = fromProjectId ? { ...settled.board, scenes: settled.board.scenes.map((s) => ({ ...s, evidenceIds: [] })) } : settled.board;
      return save(ctx, parentVersionId, board, settled.flags);
    },

    async regenerate_scene(ctx) {
      const { db, job, log } = ctx, { parentVersionId, sceneKey, instruction } = ctx.payload, provider = getProvider();
      const done = await checkParent(ctx, parentVersionId);
      if (done) return { storyboardVersionId: done };
      const [plan, version] = await Promise.all([
        loadContext(db, job, "anything"),
        db.from("storyboard_versions").select("title,concept_id,scenes(position,spec)").eq("id", parentVersionId).eq("project_id", job.project_id).single(),
      ]);
      const parsed = version.data && z.array(sceneSpec).safeParse([...version.data.scenes].sort((a, b) => a.position - b.position).map((s) => s.spec));
      if (!version.data || !parsed?.success) throw new JobError("read_failed", "The outline couldn't be read.", true);
      const scenes = parsed.data;
      if (!sceneKey) {
        const draft = await generateChecked(provider, ctx, { schema: revisionDraft, schemaName: "revision", system: rulesFor(REVISE_RULES, plan), input: reviseInput(plan, scenes, instruction, await conversation(ctx)), check: (d) => checkRevision(d, scenes) });
        const revised = settleRevision(draft, plan, scenes, instruction);
        const found = [...new Set(revised.scenes.flatMap((s) => s.evidenceIds))];
        const kept = new Set(found.length ? (await db.from("application_findings").select("id").eq("project_id", job.project_id).in("id", found)).data?.map((r) => r.id) : []);
        const result = await save(ctx, parentVersionId, { title: version.data.title, conceptId: version.data.concept_id, scenes: revised.scenes.map((s) => ({ ...s, evidenceIds: s.evidenceIds.filter((e) => kept.has(e)) })) }, revised.flags);
        if (result.storyboardVersionId === parentVersionId) await log("plan.unchanged", "The feedback changed nothing, so no new version was saved");
        await log("chat.reply", draft.reply);
        return result;
      }
      const i = scenes.findIndex((s) => s.sceneKey === sceneKey), current = scenes[i];
      if (!current) throw new JobError("scene_missing", "That scene isn't in the newest version of the outline.");
      const others = scenes.map((s, n) => ({ position: n + 1, title: s.title, narration: s.narration })).filter((s) => s.position !== i + 1);
      const draft = await generateChecked(provider, ctx, { schema: sceneDraft, schemaName: "scene", system: rulesFor(SCENE_RULES, plan), input: sceneInput(plan, current, others, i + 1, instruction), check: (d) => checkScene(d, plan, current, instruction) });
      const { scene, flags } = settleRewrite(draft, plan, current, instruction);
      // A newer assessment can remove findings that untouched scenes still point to.
      const ids = [...new Set(scenes.flatMap((s) => s.evidenceIds))];
      const alive = new Set(ids.length ? (await db.from("application_findings").select("id").eq("project_id", job.project_id).in("id", ids)).data?.map((r) => r.id) : []);
      const board = { title: version.data.title, conceptId: version.data.concept_id, scenes: scenes.map((s, n) => n === i ? scene : { ...s, evidenceIds: s.evidenceIds.filter((e) => alive.has(e)) }) };
      const result = await save(ctx, parentVersionId, board, flags);
      if (result.storyboardVersionId === parentVersionId) await log("plan.unchanged", "The rewrite came back the same, so no new version was saved");
      return result;
    },
  };
}
