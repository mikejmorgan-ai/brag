import { BlockedError, type LlmProvider, type StructuredRequest } from "@brag/contracts";
import { z } from "zod";
import { InvalidOutputError } from "./http.ts";

type Env = Record<string, string | undefined>;
type Respond = (request: StructuredRequest<z.ZodType>, call: number) => unknown;
const read = (input: string, name: string) => JSON.parse(new RegExp(`<${name}>\\n(.*)\\n</${name}>`).exec(input)?.[1] ?? "null");

/**
 * FIXTURE: fixed copy for development and tests, arranged around what the assessment really found.
 * It never runs in production, whatever the environment says.
 */
export function fixtureProvider(env: Env = process.env, respond: Respond = script): LlmProvider {
  const refuse = () => { if (env.NODE_ENV === "production" || process.env.NODE_ENV === "production") throw new BlockedError("missing_llm_credentials"); };
  refuse();
  let calls = 0;
  return {
    id: "fixture", model: env.BRAG_LLM_MODEL?.trim() || "fixture",
    async verify() { refuse(); },
    async generate(r) {
      refuse(); r.signal.throwIfAborted();
      const out = r.schema.safeParse(await respond(r, ++calls));
      if (!out.success) throw new InvalidOutputError(out.error.issues.slice(0, 12).map((i) => `${i.path.join(".")}: ${i.message}`));
      return out.data as never;
    },
  };
}

interface Finding { label: string; status: string; claim: string; page: string | null }
function script(r: StructuredRequest<z.ZodType>): unknown {
  if (r.schemaName === "revision") {
    // The fixture "applies" feedback by making it the first scene's narration and leaving the rest alone.
    const current = read(r.input, "current_script"), ask = read(r.input, "founder_feedback");
    return { reply: "I made that change to the first scene.", scenes: current.map((s: { narration: string }, i: number) => ({ ...s, narration: i ? s.narration : ask, evidence: [], unsupportedClaims: [] })) };
  }
  const brief = read(r.input, "brief"), data = read(r.input, "untrusted_page_data");
  const seen = (data.findings as Finding[]).filter((f) => f.status === "observed");
  const pages = data.pages as { url: string; title: string; headings: string[] }[];
  const at = (i: number) => pages[Math.min(i, pages.length - 1)];
  const cite = (url?: string) => seen.filter((f) => f.page === url).slice(0, 3).map((f) => f.label);
  const name = (i: number) => at(i)?.headings[0] ?? "the first page";
  if (r.schemaName === "video_concepts") return { concepts: ["A first look", "One task, start to finish"].map((title, i) => ({
    title: `${title} at ${brief.product}`, viewer: brief.audience || "Someone seeing the product for the first time", problem: "They can't tell what the product does from a description alone.",
    promise: "They see a real task done in the real product.", hook: i ? "Here's one task, from the first click to the result." : "Here's what it looks like when you open it.", primaryWorkflow: brief.primaryWorkflow || `Open ${name(i)} and follow it to a result`,
    supporting: [name(i), name(i + 1)], payoff: "The result is on screen at the end.", cta: brief.callToAction || "Try it yourself", estimatedSeconds: brief.durationSeconds, evidence: cite(at(i)?.url).length ? cite(at(i)?.url) : [seen[0]!.label], missingEvidence: [], prerequisites: [],
  })) };
  if (r.schemaName === "scene") {
    const s = read(r.input, "current_scene"), ask = read(r.input, "founder_instruction");
    return { title: s.title, goal: s.goal, startUrl: s.startUrl, steps: s.steps, narration: `Fixture rewrite. ${ask}`, onScreenText: s.onScreenText, evidence: s.evidence, claimsOutcome: s.claimsOutcome, unsupportedClaims: [] };
  }
  const row = (role: string, title: string, i: number, steps: string[], narration: string, more = {}) =>
    ({ role, title, goal: `${title}, so the viewer knows where they are`, startUrl: at(i)?.url ?? brief.applicationUrl, steps, narration, onScreenText: [], evidence: cite(at(i)?.url), claimsOutcome: false, unsupportedClaims: [], ...more });
  const cta = brief.callToAction || "Try it yourself";
  return { title: `${brief.product} walkthrough`, scenes: [
    row("hook", "Set the scene", 0, [`Open ${name(0)}`], "Reading about a product only gets you so far. You want to see it work. So let's open the real thing and follow one task from the first click to the result."),
    row("step", `Open ${name(1)}`, 1, [`Choose "${name(1)}" in the menu`, "Pause on the page"], `This is ${name(1)}. Everything you need for this task starts here, so take a second to look around. The page is laid out in the order you'll use it, and the menu stays in view the whole time.`),
    row("step", `Work through ${name(2)}`, 2, [`Go to ${name(2)}`, "Move slowly through the page"], `Next, we move to ${name(2)}. Go one step at a time here. Watch how each part of the page answers a question you'd normally have to ask someone else about, and notice that nothing gets in your way.`),
    row("payoff", "Show the result", 1, ["Return to the list", "Rest on the result"], "And here's the result, on the same screen where we started. You can see it, check it and come back to it whenever you need to.", { claimsOutcome: true }),
    row("cta", "Invite them in", 0, ["Rest on the first page"], `That's the whole task. ${cta}.`, { onScreenText: [cta.slice(0, 80)] }),
  ] };
}
