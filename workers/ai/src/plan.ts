import { randomUUID } from "node:crypto";
import { estimateNarrationSeconds, sceneSpec, videoConcept, DURATION_LIMITS, isDialogue, spokenWords, turns, WORDS_PER_MINUTE, type SceneSpec, type Storyboard, type VideoConcept } from "@brag/contracts";
import { authorizeAction } from "@brag/security";
import { z } from "zod";
import type { PlanContext } from "./context.ts";

// What the model is asked for. Short finding labels stand in for database IDs, and everything is checked again below. --------

const text = (max: number) => z.string().trim().min(1).max(max);
const labels = z.array(z.string().max(20)).max(20).describe("Finding labels, such as F3, that back this up");
export const conceptsDraft = z.object({
  concepts: z.array(z.object({
    title: text(160), viewer: text(300), problem: text(500), promise: text(500), hook: text(300), primaryWorkflow: text(500),
    supporting: z.array(z.string().max(200)).max(6), payoff: text(300), cta: text(120),
    estimatedSeconds: z.number().int().min(DURATION_LIMITS.min).max(DURATION_LIMITS.max),
    evidence: labels, missingEvidence: z.array(z.string().max(300)).max(8), prerequisites: z.array(z.string().max(300)).max(10),
  })).min(1).max(3),
});
export type ConceptsDraft = z.infer<typeof conceptsDraft>;

const sceneFields = {
  title: text(160), goal: text(500), startUrl: z.string().max(2048).describe("Address of the page where this scene starts"),
  steps: z.array(text(200)).min(1).max(12).describe("One visible action each, naming the control as it appears"),
  narration: text(1500), onScreenText: z.array(text(80)).max(3), evidence: labels,
  claimsOutcome: z.boolean().describe("True when the narration says something worked or finished"),
  unsupportedClaims: z.array(z.string().max(300)).max(6).describe("Anything left out or worth checking because no finding backs it"),
};
export const sceneDraft = z.object(sceneFields);
export type SceneDraft = z.infer<typeof sceneDraft>;
export const outlineDraft = z.object({
  title: text(160),
  scenes: z.array(z.object({ role: z.enum(["hook", "step", "payoff", "cta"]), ...sceneFields })).min(3).max(16),
});
export type OutlineDraft = z.infer<typeof outlineDraft>;

/** Something a person should check. sceneKey is null when it's about the whole outline. */
export interface Flag { sceneKey: string | null; text: string }

// Claims ----------------------------------------------------------------------------------------------------------------

const BOAST = /\b(best|fastest|easiest|cheapest|leading|world[- ]class|award[- ]winning|guarantee[ds]?|trusted by|the only|number one|hundreds of|thousands of|millions of|risk[- ]free|industry[- ]standard)\b|#1\b/gi;
const NUMBER = /\d[\d,.]*/g;
const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s"'<>)]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|ai|app|dev|co|xyz|info|biz|example)\b(?:\/[^\s"'<>)]*)?/gi;
const RISKY_STEP = /\b(delete|erase|wipe|remove|pay|purchase|buy|checkout|charge|refund|transfer|unsubscribe|deactivate|publish|send|invite)\b/i;
const numbers = (s: string) => (s.match(NUMBER) ?? []).map((n) => n.replace(/[,.]+$/, "").replace(/,/g, ""));
const sentences = (s: string) => s.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
const hostOf = (s: string) => { try { return new URL(/^https?:/i.test(s) ? s : `https://${s}`).host.toLowerCase(); } catch { return null; } };

/** What the founder wrote, and that plus what Brag saw. Numbers and boasts need the second. Outside addresses need the first: a page can't vouch for one. */
export interface Source { own: string; all: string }
export function sourceText(ctx: PlanContext, extra = ""): Source {
  const b = ctx.brief, own = [ctx.projectName, b.audience, b.objective, b.primaryWorkflow, b.callToAction, ...b.featuresEmphasize, ...Object.values(ctx.video?.story ?? {}), ctx.video?.frustration ?? "", ...(ctx.video?.questions ?? []), extra].join("\n");
  return { own, all: [own, ...ctx.evidence.filter((e) => e.status !== "inferred").map((e) => e.claim), ...ctx.pages.flatMap((p) => [p.title, ...p.headings, ...p.controls, ...p.text]), ...(ctx.references ?? []).flatMap((r) => [r.title, r.text])].join("\n") };
}
export function unsupported(value: string, ctx: PlanContext, source: Source): string | null {
  const known = new Set(numbers(source.all)), lower = source.all.toLowerCase();
  const hosts = new Set([...ctx.origins, ...(source.own.match(ADDRESS) ?? [])].flatMap((o) => hostOf(o) ?? []));
  for (const a of value.match(ADDRESS) ?? []) { const h = hostOf(a); if (!h || (!hosts.has(h) && !hosts.has(`www.${h}`))) return `it names an address outside your app (${a.slice(0, 80)})`; }
  const n = numbers(value.replace(ADDRESS, "")).find((x) => !known.has(x));
  if (n) return `nothing Brag saw backs the number ${n}`;
  const boast = (value.match(BOAST) ?? []).find((x) => !lower.includes(x.toLowerCase()));
  return boast ? `nothing Brag saw backs "${boast}"` : null;
}
const excluded = (value: string, ctx: PlanContext) => ctx.brief.featuresExclude.find((f) => value.toLowerCase().includes(f.toLowerCase()));

// Concepts --------------------------------------------------------------------------------------------------------------

type ConceptDraft = ConceptsDraft["concepts"][number];
function conceptProblem(c: ConceptDraft, ctx: PlanContext, source: Source): string | null {
  const cited = ctx.evidence.filter((e) => c.evidence.includes(e.alias));
  if (!cited.some((e) => e.status !== "inferred")) return "cites no observed finding. Cite at least one label from the findings list";
  for (const v of [c.title, c.problem, c.promise, c.hook, c.primaryWorkflow, c.payoff, c.cta, ...c.supporting]) {
    const why = unsupported(v, ctx, source); if (why) return `says "${v.slice(0, 120)}", but ${why}`;
    const no = excluded(v, ctx); if (no) return `mentions "${no}", which the brief leaves out`;
  }
  return null;
}
export const checkConcepts = (d: ConceptsDraft, ctx: PlanContext): string[] => {
  const source = sourceText(ctx);
  return d.concepts.flatMap((c, i) => { const p = conceptProblem(c, ctx, source); return p ? [`Concept ${i + 1} ${p}.`] : []; });
};
/** Concepts that still have a problem are dropped, never shown with a warning: nothing has been invested in them yet. */
export function settleConcepts(d: ConceptsDraft, ctx: PlanContext): { concepts: VideoConcept[]; dropped: number; unknown: number } {
  const source = sourceText(ctx), ids = new Map(ctx.evidence.map((e) => [e.alias, e]));
  let unknown = 0;
  const concepts = d.concepts.filter((c) => !conceptProblem(c, ctx, source)).map(({ evidence, ...c }) => {
    const cited = [...new Set(evidence)].flatMap((a) => { const e = ids.get(a); if (!e) unknown++; return e ?? []; });
    return videoConcept.parse({
      ...c, cta: ctx.brief.callToAction || c.cta, supporting: c.supporting.filter((s) => s.trim()), evidenceIds: cited.map((e) => e.id),
      missingEvidence: [...c.missingEvidence.filter((s) => s.trim()), ...cited.filter((e) => e.status === "inferred").map((e) => `Brag guessed this and didn't see it: ${e.claim}`.slice(0, 300))].slice(0, 10),
    });
  });
  return { concepts, dropped: d.concepts.length - concepts.length, unknown };
}

// Outlines --------------------------------------------------------------------------------------------------------------

const wordCount = (s: string) => spokenWords(s).split(/\s+/).filter(Boolean).length;
export const targetWords = (seconds: number) => Math.round((seconds / 60) * WORDS_PER_MINUTE);
/** Time to speak the line plus a beat to see the result. Real timing comes from the recorded voice. */
export const sceneSeconds = (narration: string) => Math.min(90, Math.max(3, Math.round((estimateNarrationSeconds(narration) + 1) * 10) / 10));

function startProblem(url: string, ctx: PlanContext, fallback: string): string | null {
  if (url === fallback) return null;
  let u: URL; try { u = new URL(url); } catch { return "isn't a full address"; }
  // The same rule used at approval: only the founder's own origins, whatever a page says.
  const d = authorizeAction({ kind: "navigate", url: u.href }, { mode: "scene", allowedOrigins: ctx.origins, allowedMutations: [] }, ctx.origins[0] ?? "");
  return d.allowed ? null : "isn't in the app's authorized addresses";
}
function sceneProblems(s: SceneDraft, ctx: PlanContext, source: Source, fallback: string): string[] {
  const out: string[] = [];
  const start = startProblem(s.startUrl, ctx, fallback); if (start) out.push(`startUrl ${start}`);
  for (const v of [s.title, s.goal, s.narration, ...s.onScreenText, ...s.steps]) {
    const why = unsupported(v, ctx, source); if (why) out.push(`"${v.slice(0, 120)}": ${why}`);
    const no = excluded(v, ctx); if (no) out.push(`it mentions "${no}", which the brief leaves out`);
  }
  const labels = new Set(ctx.evidence.map((e) => e.alias)), bad = s.evidence.filter((a) => !labels.has(a));
  if (bad.length) out.push(`it cites findings that don't exist (${bad.slice(0, 5).join(", ")})`);
  return out;
}
const structure = (d: OutlineDraft): string[] => (["hook", "step", "payoff", "cta"] as const).filter((r) => !d.scenes.some((s) => s.role === r)).map((r) => `There is no scene with the role "${r}".`);

export function checkOutline(d: OutlineDraft, ctx: PlanContext): string[] {
  const source = sourceText(ctx), out = structure(d);
  if (d.scenes[0]?.role !== "hook") out.push("The first scene must be the hook.");
  if (d.scenes.at(-1)?.role !== "cta") out.push("The last scene must be the call to action.");
  d.scenes.forEach((s, i) => { for (const p of sceneProblems(s, ctx, source, ctx.brief.applicationUrl)) out.push(`Scene ${i + 1}: ${p}.`); });
  if (ctx.video?.format === "conversation" && !d.scenes.some((s) => turns(s.narration).some((t) => t.speaker === "customer"))) out.push('This is a conversational demo, so the customer must speak. Put each of their lines on its own line starting "Customer:".');
  const words = d.scenes.reduce((n, s) => n + wordCount(s.narration), 0), want = targetWords(ctx.brief.durationSeconds);
  if (ctx.video?.format !== "walkthrough" && (words < want * 0.6 || words > want * 1.1)) out.push(`All narration together is ${words} words. It must be between ${Math.round(want * 0.7)} and ${want}.`);
  return out;
}
export const checkScene = (d: SceneDraft, ctx: PlanContext, current: SceneSpec, instruction: string): string[] =>
  sceneProblems(d, ctx, sourceText(ctx, `${current.title}\n${current.goal}\n${current.narration}\n${current.onScreenText.join("\n")}\n${current.steps.join("\n")}\n${instruction}`), current.start.url);

/** Turns a draft into a scene. What can't be backed up is taken out and flagged. */
function settleScene(s: SceneDraft, ctx: PlanContext, source: Source, fallback: string, sceneKey: string, flags: Flag[], backingNote = true) {
  const flag = (t: string) => flags.push({ sceneKey, text: t.slice(0, 500) });
  const clean = (v: string) => sentences(v).filter((x) => { const why = unsupported(x, ctx, source); if (why) flag(`Brag took out "${x.slice(0, 200)}" because ${why}.`); return !why; }).join(" ");
  const keep = (list: string[]) => list.map((x) => x.trim()).filter((x) => x && clean(x) !== "");
  // A conversation is checked one speaker at a time, so each line keeps its label.
  const script = turns(s.narration), talk = script.some((t) => t.speaker === "customer");
  const narration = talk ? script.flatMap((t) => { const said = clean(t.text); return said ? [`${t.speaker === "customer" ? "Customer" : "Presenter"}: ${said}`] : []; }).join("\n") : clean(script.map((t) => t.text).join(" "));
  const steps = keep(s.steps);
  const cited = [...new Set(s.evidence)].flatMap((a) => ctx.evidence.find((e) => e.alias === a) ?? []);
  let url = fallback;
  if (startProblem(s.startUrl, ctx, fallback)) flag(`The start address asked for is outside your app, so this scene starts at ${fallback.slice(0, 200)}. To use another address, change it under Your app first.`);
  else { url = s.startUrl; if (url !== fallback && !ctx.pages.some((p) => p.url.split("#")[0] === url.split("#")[0])) flag("Brag hasn't seen this start address. Open it to check that it's right."); }
  for (const c of s.unsupportedClaims) if (c.trim()) flag(`Not backed by anything Brag saw: ${c.trim()}`);
  if (backingNote && !cited.some((e) => e.status !== "inferred")) flag(cited.length ? "This scene rests on a guess from the page's labels. Try the steps before you record." : "Nothing Brag saw backs this scene. Check that your app really does this.");
  const no = excluded([narration, s.title, ...s.onScreenText, ...steps].join("\n"), ctx); if (no) flag(`This scene mentions "${no}", which your brief leaves out.`);
  const risky = steps.find((x) => RISKY_STEP.test(x)); if (risky) flag(`"${risky}" may change real data or reach real people. Use a test account when you record.`);
  return {
    title: clean(s.title) || "Untitled scene", goal: clean(s.goal) || "Show this part of the app", steps: steps.length ? steps : ["Show this page"], start: { url, state: "" }, narration, onScreenText: keep(s.onScreenText),
    evidenceIds: cited.map((e) => e.id), claimsOutcome: s.claimsOutcome, estimatedSeconds: sceneSeconds(narration),
  };
}

export function settleOutline(d: OutlineDraft, ctx: PlanContext, conceptId: string | null, cta: string): { board: Storyboard; flags: Flag[] } | { missing: string[] } {
  const missing = structure(d);
  if (missing.length) return { missing };
  const source = sourceText(ctx), flags: Flag[] = [];
  const hook = d.scenes.find((s) => s.role === "hook")!, close = d.scenes.findLast((s) => s.role === "cta")!;
  const ordered = [hook, ...d.scenes.filter((s) => s !== hook && s !== close), close];
  const scenes = ordered.map((s) => {
    const key = randomUUID(), // With nothing read at all, one note about the whole outline says it better than one per scene.
      base = settleScene(s, ctx, source, ctx.brief.applicationUrl, key, flags, ctx.evidence.length > 0);
    if (s === close && cta && ctx.video?.scenes.cta !== "never" && ![base.narration, ...base.onScreenText].some((v) => v.toLowerCase().includes(cta.toLowerCase()))) {
      const line = /[.!?]$/.test(cta) ? cta : `${cta}.`;
      // In a conversation the presenter says it, never the customer whose turn happens to be last.
      base.narration = (isDialogue(base.narration) ? `${base.narration}\nPresenter: ${line}` : `${base.narration} ${line}`).trim(); base.estimatedSeconds = sceneSeconds(base.narration);
    }
    // A payoff shows a result by definition, so the founder always confirms it.
    return sceneSpec.parse({ ...base, sceneKey: key, mode: "guided", claimsOutcome: base.claimsOutcome || s.role === "payoff" });
  });
  const seconds = Math.round(scenes.reduce((n, s) => n + s.estimatedSeconds, 0)), want = ctx.brief.durationSeconds;
  if (ctx.video?.format !== "walkthrough" && (seconds < want * 0.6 || seconds > want * 1.2)) flags.push({ sceneKey: null, text: `This script takes about ${seconds} seconds to say. Your brief asks for ${want}.` });
  if (!ctx.evidence.length) flags.push({ sceneKey: null, text: "Brag wrote this from your description only, without reading your app. Check that each step matches what you see." });
  const title = unsupported(d.title, ctx, source) ? ctx.projectName : d.title;
  return { board: { title, conceptId, scenes }, flags };
}
/** A whole-script revision. `position` names the scene being changed; null is a new one. */
export const revisionDraft = z.object({ reply: text(600).describe("What to tell the founder: what changed, or the answer to their question"), scenes: z.array(z.object({ position: z.number().int().nullable(), ...sceneFields })).min(1).max(16) });
export type RevisionDraft = z.infer<typeof revisionDraft>;
export const checkRevision = (d: RevisionDraft, current: SceneSpec[]): string[] => {
  const used = d.scenes.flatMap((s) => s.position ?? []);
  return used.some((n) => n < 1 || n > current.length) || new Set(used).size !== used.length ? [`Each position must be a different scene number from 1 to ${current.length}, or null for a new scene.`] : [];
};
/** Scenes the feedback left alone stay exactly as they were. Changed ones get the same checks as any rewrite. */
export function settleRevision(d: RevisionDraft, ctx: PlanContext, current: SceneSpec[], feedback: string): { scenes: SceneSpec[]; flags: Flag[] } {
  const flags: Flag[] = [], same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
  const scenes = d.scenes.map(({ position, ...s }) => {
    const old = position ? current[position - 1] : undefined;
    if (old && s.title === old.title && s.goal === old.goal && s.narration === old.narration && s.startUrl === old.start.url && s.claimsOutcome === old.claimsOutcome && same(s.steps, old.steps) && same(s.onScreenText, old.onScreenText)) return old;
    if (old) { const r = settleRewrite(s, ctx, old, feedback); flags.push(...r.flags); return r.scene; }
    const key = randomUUID(), base = settleScene(s, ctx, sourceText(ctx, feedback), ctx.brief.applicationUrl, key, flags);
    return sceneSpec.parse({ ...base, sceneKey: key, mode: "guided" });
  });
  return { scenes, flags };
}
export function settleRewrite(d: SceneDraft, ctx: PlanContext, current: SceneSpec, instruction: string): { scene: SceneSpec; flags: Flag[] } {
  const flags: Flag[] = [], own = `${current.title}\n${current.goal}\n${current.narration}\n${current.onScreenText.join("\n")}\n${current.steps.join("\n")}\n${instruction}`;
  const base = settleScene(d, ctx, sourceText(ctx, own), current.start.url, current.sceneKey, flags);
  return { flags, scene: sceneSpec.parse({ ...current, ...base, start: { url: base.start.url, state: base.start.url === current.start.url ? current.start.state : "" }, mode: "guided", actions: [], completion: [], claimsOutcome: base.claimsOutcome || current.claimsOutcome }) };
}
