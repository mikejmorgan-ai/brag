import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sceneSpec, storyboard, type SceneSpec } from "@brag/contracts";
import { authorizeAction } from "@brag/security";
import { blocksApproval, checkScript, claimsResult, confirmStep, fillIn, fillInPrompt, isUnseen, markUnseen, scenesToConfirm, splitWorkflow, starterOutline, tidyScene, type CheckContext } from "./index.ts";

const o = "https://app.acme.com", F = randomUUID(), T = randomUUID();
const ctx: CheckContext = { targetSeconds: 60, origins: [o], evidence: new Map([[F, "observed"], [T, "tested"]]), leaveOut: ["Billing"] };
const guided = (over: Partial<SceneSpec> = {}) => tidyScene(sceneSpec.parse({ sceneKey: randomUUID(), title: "Contacts", goal: "g", start: { url: `${o}/` }, steps: ["Open Contacts"], narration: "Every lead you owe a call is on one page, sorted by who has waited longest.", estimatedSeconds: 5, ...over }));
const codes = (scenes: SceneSpec[], c: Partial<CheckContext> = {}) => checkScript({ scenes }, { ...ctx, ...c }).map((p) => `${p.severity}:${p.code}`);
const only = (s: SceneSpec, c: Partial<CheckContext> = {}) => checkScript({ scenes: [s] }, { ...ctx, ...c }).filter((p) => p.sceneKey).map((p) => `${p.severity}:${p.code}`);

describe("script checks", () => {
  it("passes a plain scene", () => expect(only(guided({ evidenceIds: [F] }))).toEqual([]));
  it("refuses prompts that nobody filled in, wherever they are", () => {
    for (const s of [guided({ narration: fillIn("why it matters") }), guided({ steps: [`Open ${fillIn("the screen")} now`] }), guided({ title: fillIn("a name") }), guided({ onScreenText: [fillIn("label")] }), guided({ start: { url: o, state: fillIn("state") } })]) {
      expect(only(s)).toContain("error:fill_in"); expect(blocksApproval(checkScript({ scenes: [s] }, ctx))).toBe(true);
    }
    expect(fillInPrompt(fillIn("why [it] matters"))).toBe("why it matters"); expect(fillInPrompt(`x ${fillIn("y")}`)).toBeNull();
    expect(only(guided({ narration: "Press [Enter] to add a row to the list of open invoices." }))).toEqual([]);
  });
  it("refuses steps nobody confirmed, until they are", () => {
    const step = markUnseen("Open the pipeline");
    expect(isUnseen(step)).toBe(true); expect(markUnseen(step)).toBe(step); expect(confirmStep(step)).toBe("Open the pipeline"); expect(markUnseen("x".repeat(200)).length).toBeLessThanOrEqual(200);
    expect(only(guided({ steps: [step] }))).toEqual(["error:unseen_step"]);
  });
  it("refuses unknown evidence and pages outside the app", () => {
    expect(only(guided({ evidenceIds: [randomUUID()] }))).toEqual(["error:unknown_evidence"]);
    expect(only(guided({ start: { url: "https://app.acme.com.evil.example/", state: "" } }))).toEqual(["error:outside_app"]);
  });
  it("asks the founder to stand behind results in guided scenes", () => {
    const quiet = guided(), flagged = guided({ claimsOutcome: true }), says = guided({ narration: "The invoice is now paid, and nobody had to chase it." });
    expect(scenesToConfirm([quiet, flagged, says])).toEqual([flagged, says]);
    expect(claimsResult(guided({ narration: fillIn("what was sent and is now paid") }))).toBe(false);
  });
  it("accepts a result in an automated scene only from tested evidence", () => {
    const auto = (evidenceIds: string[], name = "Contacts") => sceneSpec.parse({ mode: "automated", sceneKey: randomUUID(), title: "t", goal: "g", start: { url: o }, claimsOutcome: true, narration: "It works.", estimatedSeconds: 5, evidenceIds,
      actions: [{ kind: "click", target: { by: "role", role: "button", name } }], completion: [{ kind: "assertVisible", target: { by: "text", text: "x" } }] });
    const authorize: NonNullable<CheckContext["authorize"]> = (a, at) => authorizeAction(a, { mode: "scene", allowedOrigins: [o], allowedMutations: [] }, at);
    expect(only(auto([F]), { authorize })).toEqual(["error:untested_claim"]); expect(only(auto([T]), { authorize })).toEqual([]);
    expect(only(auto([T], "Delete all"), { authorize })).toEqual(["error:action_not_allowed"]); expect(only(auto([T]))).toEqual(["error:action_not_allowed"]);
    const a = auto([T]); expect(tidyScene(a)).toBe(a);
  });
  it("suggests, without blocking, on style and length", () => {
    expect(only(guided({ narration: "Welcome to Acme, a seamless platform." }))).toEqual(["suggestion:generic_phrase", "suggestion:weak_opening"]);
    expect(only(guided({ narration: "Open billing to see it." }))).toEqual(["suggestion:left_out_feature"]);
    expect(only(guided({ narration: "Go to https://evil.example/x for a prize." }))).toEqual(["suggestion:other_address"]);
    expect(only(guided({ narration: `See ${o}/help for the rest.` }))).toEqual([]);
    expect(codes([guided()])).toEqual(["suggestion:too_short"]);
    const long = guided({ narration: "word ".repeat(200) });
    expect(codes([long, long, long])).toContain("error:too_long");
  });
  it("estimates length from speech and steps, ignoring prompts", () => {
    expect(guided({ narration: "word ".repeat(50) }).estimatedSeconds).toBe(21);
    expect(guided({ narration: fillIn("word ".repeat(50)), steps: ["a", "b", "c"] }).estimatedSeconds).toBe(9);
    expect(tidyScene({ ...guided(), steps: ["  ", ""] }).steps).toEqual([expect.stringContaining("[Fill in: ")]);
  });
});

describe("starting outline without AI", () => {
  const brief = { applicationUrl: "https://app.northline.com/home", audience: "Owners of small service firms.", objective: "", primaryWorkflow: "Create an invoice, send it, and see it marked as paid", callToAction: "Start your free trial" };
  it.each([[brief.primaryWorkflow, ["Create an invoice", "Send it", "See it marked as paid"]], ["1. Add a contact\n2. Move it to Won", ["Add a contact", "Move it to Won"]], ["Import a file then review the matches", ["Import a file", "Review the matches"]], ["Search and replace text", ["Search and replace text"]], ["", []]])("reads %j", (text, parts) => expect(splitWorkflow(text)).toEqual(parts));
  it("uses only what the brief says and asks for the rest", () => {
    const b = starterOutline(brief, randomUUID);
    expect(storyboard.safeParse(b).success).toBe(true);
    expect(b.scenes.map((s) => s.title)).toEqual(["The problem", "Where it starts", "Create an invoice", "Send it", "The result", "What to do next"]);
    expect(b.scenes[4]!.steps).toEqual(["See it marked as paid"]); expect(b.scenes[4]!.claimsOutcome).toBe(true);
    expect(b.scenes[0]!.narration).toContain("owners of small service firms"); expect(b.scenes.at(-1)!.narration).toBe("Start your free trial at northline.com.");
    const p = checkScript(b, { ...ctx, origins: ["https://app.northline.com"] });
    expect(blocksApproval(p)).toBe(true); expect(p.filter((x) => x.severity === "error").every((x) => x.code === "fill_in")).toBe(true);
  });
  it.each(["", "One thing", "a; b; c; d; e; f; g"])("keeps two to four workflow scenes for %j", (primaryWorkflow) => {
    const b = starterOutline({ ...brief, primaryWorkflow, audience: "", callToAction: "" }, randomUUID);
    expect(b.scenes.length).toBeGreaterThanOrEqual(6); expect(b.scenes.length).toBeLessThanOrEqual(8);
    expect(storyboard.safeParse(b).success).toBe(true); expect(checkScript(b, { ...ctx, origins: ["https://app.northline.com"] }).some((x) => x.code === "fill_in")).toBe(true);
  });
  it("carries over a workflow noticed in the app with its pages and evidence", () => {
    const b = starterOutline(brief, randomUUID, { name: "Add contact", findingIds: [F], steps: [{ text: "Open “New contact”", url: `${o}/new` }, { text: "Fill in “Full name”", url: `${o}/new` }, { text: "Choose “Add contact”", url: `${o}/new` }] });
    expect(b.scenes[1]).toMatchObject({ steps: ["Open “New contact”"], start: { url: `${o}/new` }, evidenceIds: [F] });
    expect(b.scenes[2]!.steps).toEqual(["Fill in “Full name”", "Choose “Add contact”"]);
  });
});
