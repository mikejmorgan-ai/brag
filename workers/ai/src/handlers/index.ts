import { randomUUID } from "node:crypto";
import { z } from "zod";
import { BlockedError, DURATION_LIMITS, JobError, sceneSpec, storyboard, videoConcept, type LlmProvider, type SceneSpec, type Storyboard, type VideoConcept } from "@brag/contracts";
import type { Handlers, JobContext } from "@brag/jobs";
import { appBlock, briefBlock, founderBlock, loadMaterial, seenNames, stepWasSeen, type Material } from "../material.ts";
import { generateChecked, type Judged } from "../generate.ts";
import { CONCEPTS, DRAFT, REWRITE } from "../prompts.ts";
import { checkScript, confirmStep, hasFillIn, isUnseen, markUnseen, tidyScene, type Problem } from "../script/index.ts";

// What the model may return. Codes instead of IDs and addresses, so it can't supply either.
const refs = z.array(z.string().max(12)).max(12);
const ideas = z.object({ ideas: z.array(z.object({
  title: z.string().min(1).max(120), viewer: z.string().min(1).max(300), problem: z.string().min(1).max(500), promise: z.string().min(1).max(500), hook: z.string().min(1).max(300),
  primaryWorkflow: z.string().min(1).max(500), supporting: z.array(z.string().max(200)).max(6), payoff: z.string().min(1).max(300), cta: z.string().min(1).max(120),
  estimatedSeconds: z.number().int().min(DURATION_LIMITS.min).max(DURATION_LIMITS.max), facts: refs, missing: z.array(z.string().max(300)).max(10), prerequisites: z.array(z.string().max(300)).max(10),
})).min(1).max(3) });
const sceneDraft = z.object({
  title: z.string().min(1).max(120), goal: z.string().min(1).max(300), page: z.string().max(12).nullable(),
  steps: z.array(z.object({ text: z.string().min(1).max(190), seen: z.string().max(200).nullable() })).min(1).max(8),
  narration: z.string().min(1).max(900), onScreenText: z.array(z.string().min(1).max(60)).max(2), facts: refs, showsResult: z.boolean(),
});
const scriptDraft = z.object({ title: z.string().min(1).max(120), scenes: z.array(sceneDraft).min(3).max(12) });
type SceneDraft = z.infer<typeof sceneDraft>;

/** Problems a rewrite can fix. Unseen steps are for the founder; the rest must not be saved. */
const forgivable = new Set<Problem["code"]>(["unseen_step", "generic_phrase", "weak_opening", "off_target", "too_short", "no_narration"]);
const split = (problems: Problem[], place: (key: string | null) => string) => {
  const say = (p: Problem) => `${place(p.sceneKey)}${p.field}: ${p.message}`;
  return { errors: problems.filter((p) => !forgivable.has(p.code)).map(say), notes: problems.filter((p) => forgivable.has(p.code) && p.code !== "unseen_step").map(say) };
};
const context = (m: Material) => ({ targetSeconds: m.brief.targetSeconds, origins: m.brief.origins, evidence: m.evidence, leaveOut: m.brief.leaveOut });

function resolveFacts(m: Material, codes: string[], where: string, errors: string[]): string[] {
  const ids = codes.map((c) => m.facts.find((f) => f.ref === c)?.id);
  if (ids.includes(undefined)) errors.push(`${where}: used a fact code that isn't listed. Use only listed codes, or none.`);
  return [...new Set(ids.filter((x) => x !== undefined))];
}
/** Turns a draft into a real scene. Keys, addresses and evidence IDs come from Brag, never from the model. */
function toScene(m: Material, d: SceneDraft, seen: ReadonlySet<string>, where: string, errors: string[], keep: { sceneKey: string; start?: SceneSpec["start"] }): SceneSpec {
  const page = d.page === null ? null : m.pages.find((p) => p.ref === d.page);
  if (page === undefined) errors.push(`${where}: used a page code that isn't listed. Use a listed code or null.`);
  if ([d.title, d.narration, ...d.onScreenText].some((t) => hasFillIn(t) || isUnseen(t)) || d.steps.some((s) => hasFillIn(s.text))) errors.push(`${where}: left a blank. Write finished text.`);
  const start = page ? { url: page.url, state: "" } : keep.start ?? { url: m.brief.applicationUrl, state: "" };
  return tidyScene(sceneSpec.parse({
    mode: "guided", sceneKey: keep.sceneKey, title: d.title, goal: d.goal, start, narration: d.narration, onScreenText: d.onScreenText,
    steps: d.steps.map((s) => { const text = confirmStep(s.text) || s.text; return stepWasSeen(text, s.seen, seen) ? text : markUnseen(text); }),
    claimsOutcome: d.showsResult, evidenceIds: resolveFacts(m, d.facts, where, errors), estimatedSeconds: 5,
  }));
}

async function save({ db, job, workerId }: JobContext, parent: string | null, board: Storyboard): Promise<string> {
  const { data, error } = await db.rpc("worker_save_storyboard", { p_job_id: job.id, p_worker: workerId, p_parent_id: parent as string, p_storyboard: storyboard.parse(board) });
  if (error?.message === "stale_parent") throw new JobError("script_changed", "The script was edited while the AI was writing. Your edits were kept and this draft wasn't saved.");
  if (error) throw new JobError("save_failed", "The script couldn't be saved.", error.message !== "lease_lost");
  return data;
}
const unseenCount = (scenes: SceneSpec[]) => scenes.flatMap((s) => s.steps).filter(isUnseen).length;
const tellUnseen = async (ctx: JobContext, scenes: SceneSpec[]) => {
  const n = unseenCount(scenes);
  if (n) await ctx.log("script.unseen", `${n} ${n === 1 ? "step names something" : "steps name things"} Brag hasn't seen in your app. They're marked for you to confirm.`, {}, "warn");
};

export function createHandlers(provider: () => LlmProvider): Handlers {
  return {
    async plan_concepts(ctx) {
      const { db, job, signal, log } = ctx;
      const m = await loadMaterial(ctx);
      // With neither something seen nor something said, any idea would be made up.
      if (!m.facts.length && !m.brief.primaryWorkflow.trim() && !m.brief.objective.trim())
        throw new BlockedError("no_evidence", "Say what the video should show, or let Brag look at your app first. Ideas are only built from one or the other.");
      const ai = provider();
      await log("ai.asked", m.facts.length ? `Asking for ideas based on your brief and ${m.pages.length} pages of your app` : "Asking for ideas based on your brief. Brag hasn't seen inside your app.");
      const { value } = await generateChecked(ai, { schema: ideas, schemaName: "video_ideas", system: CONCEPTS, input: `${briefBlock(m.brief)}\n\n${appBlock(m)}`, signal }, ({ ideas: list }): Judged<VideoConcept[]> => {
        const errors: string[] = [], notes: string[] = [];
        const value = list.map((d, i) => {
          const { facts, missing, ...rest } = d, where = `Idea ${i + 1}`;
          const evidenceIds = resolveFacts(m, facts, where, errors);
          // The same rules as a script, applied to the words viewers would hear first.
          const said = checkScript({ scenes: [sceneSpec.parse({ sceneKey: randomUUID(), title: d.title, goal: d.promise, start: { url: m.brief.applicationUrl }, steps: [d.primaryWorkflow.slice(0, 200)], narration: `${d.hook} ${d.promise} ${d.payoff}`, onScreenText: [d.cta.slice(0, 80)], estimatedSeconds: 30, evidenceIds })] }, context(m)).filter((p) => p.sceneKey);
          const r = split(said, () => `${where}, `);
          errors.push(...r.errors); notes.push(...r.notes);
          const missingEvidence = m.facts.length ? missing : ["Brag hasn't seen inside your app, so check every step yourself.", ...missing].slice(0, 10);
          return videoConcept.parse({ ...rest, evidenceIds, missingEvidence });
        });
        return { value, errors, notes };
      });
      await db.from("video_concepts").delete().eq("job_id", job.id);
      const { data, error } = await db.from("video_concepts").insert(value.map((concept) => ({ workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, concept, provider: ai.id, model: ai.model }))).select("id");
      if (error) throw new JobError("save_failed", "The ideas couldn't be saved.", true);
      return { conceptIds: data.map((r) => r.id) };
    },

    async draft_storyboard(ctx) {
      const { db, job, payload, signal, log } = ctx;
      const { data: row } = await db.from("video_concepts").select("id,concept").eq("id", payload.conceptId).eq("project_id", job.project_id).eq("workspace_id", job.workspace_id).maybeSingle();
      const concept = videoConcept.safeParse(row?.concept);
      if (!row || !concept.success) throw new JobError("idea_missing", "That idea no longer exists. Ask for new ones.");
      const m = await loadMaterial(ctx), seen = seenNames(m.pages);
      await log("ai.asked", `Writing a script for “${concept.data.title}”`);
      const { evidenceIds, ...idea } = concept.data;
      const facts = m.facts.filter((f) => evidenceIds.includes(f.id)).map((f) => f.ref);
      const { value, notes } = await generateChecked(provider(), { schema: scriptDraft, schemaName: "video_script", system: DRAFT, input: `${briefBlock(m.brief)}\n\n${founderBlock("chosen_idea", { ...idea, facts })}\n\n${appBlock(m)}`, signal }, (d): Judged<Storyboard> => {
        const errors: string[] = [];
        const scenes = d.scenes.map((s, i) => toScene(m, s, seen, `Scene ${i + 1}`, errors, { sceneKey: randomUUID() }));
        const r = split(checkScript({ scenes }, context(m)), (key) => (key ? `Scene ${scenes.findIndex((s) => s.sceneKey === key) + 1}, ` : "Whole script, "));
        return { value: { title: d.title, conceptId: row.id, scenes }, errors: [...errors, ...r.errors], notes: r.notes };
      });
      if (notes.length) await log("script.notes", "The draft was kept with some suggestions. You'll see them beside each scene.");
      await tellUnseen(ctx, value.scenes);
      return { storyboardVersionId: await save(ctx, payload.parentVersionId, value) };
    },

    async regenerate_scene(ctx) {
      const { db, job, payload, signal, log } = ctx;
      const { data: v } = await db.from("storyboard_versions").select("title,concept_id,scenes(spec,position)").eq("id", payload.parentVersionId).eq("project_id", job.project_id).eq("workspace_id", job.workspace_id).maybeSingle();
      if (!v) throw new JobError("script_missing", "That script no longer exists.");
      const scenes = [...v.scenes].sort((a, b) => a.position - b.position).map((s) => sceneSpec.parse(s.spec));
      const at = scenes.findIndex((s) => s.sceneKey === payload.sceneKey), old = scenes[at];
      if (!old) throw new JobError("scene_missing", "That scene is no longer in the script.");
      if (old.mode !== "guided") throw new JobError("scene_not_guided", "Only scenes you record yourself can be rewritten.");
      const m = await loadMaterial(ctx), seen = seenNames(m.pages);
      // Links to evidence that was since deleted would stop the save, in any scene.
      for (const s of scenes) s.evidenceIds = s.evidenceIds.filter((id) => m.evidence.has(id));
      const start = m.brief.origins.includes(new URL(old.start.url).origin) ? old.start : undefined;
      // Names the founder already confirmed in this scene stay confirmed.
      const confirmed = new Set(old.steps.filter((s) => !isUnseen(s) && !hasFillIn(s)));
      await log("ai.asked", `Rewriting “${old.title}”`);
      const script = scenes.map((s, i) => ({ scene: i + 1, title: s.title, steps: s.steps, narration: s.narration, ...(i === at ? { rewrite: true } : {}) }));
      const input = [briefBlock(m.brief), founderBlock("current_script", script), founderBlock("founder_request", payload.instruction.trim() || "Make this scene clearer and more specific."), appBlock(m)].join("\n\n");
      const { value } = await generateChecked(provider(), { schema: sceneDraft, schemaName: "video_scene", system: REWRITE, input, signal }, (d): Judged<SceneSpec> => {
        const errors: string[] = [], next = toScene(m, d, seen, "The scene", errors, { sceneKey: old.sceneKey, start });
        const spec = { ...next, steps: next.steps.map((s) => (confirmed.has(confirmStep(s)) ? confirmStep(s) : s)) };
        const r = split(checkScript({ scenes: scenes.with(at, spec) }, context(m)).filter((p) => p.sceneKey === old.sceneKey), () => "");
        return { value: spec, errors: [...errors, ...r.errors], notes: r.notes };
      });
      await tellUnseen(ctx, [value]);
      return { storyboardVersionId: await save(ctx, payload.parentVersionId, { title: v.title, conceptId: v.concept_id, scenes: scenes.with(at, value) }) };
    },
  };
}
