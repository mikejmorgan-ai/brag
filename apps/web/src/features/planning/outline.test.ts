import { projectBrief, storyboard, type Storyboard } from "@brag/contracts";
import { describe, expect, it } from "vitest";
import { checkOutline, clock, copyScene, newScene, sceneSeconds, starterOutline, startProblem, tidy } from "./outline";

const APP = "https://app.northline.com", ORIGINS = [APP];
const brief = projectBrief.parse({ applicationUrl: `${APP}/home`, audience: "", objective: "", primaryWorkflow: "Create an invoice, send it, and see it marked as paid.", featuresEmphasize: [], featuresExclude: [], durationSeconds: 60, aspectRatio: "16:9", tone: "clear", voiceId: "", callToAction: "Start free", authorizedOrigins: ORIGINS, allowedMutations: [], pronunciations: [] });
const start = () => starterOutline("Northline", brief);
const fields = (b: Storyboard) => { const r = checkOutline(b, ORIGINS); return r.ok ? {} : r.fields; };

describe("starter outline", () => {
  it("is ready to save and uses only the founder's words", () => {
    const b = start(), r = checkOutline(b, ORIGINS);
    expect(r.ok).toBe(true);
    expect(b.scenes).toHaveLength(5);
    expect(b.scenes[2]!.steps).toEqual(["Create an invoice", "Send it", "See it marked as paid"]);
    expect(b.scenes.map((s) => s.narration)).toEqual(["", "", "", "", "Start free"]);
    expect(b.scenes.every((s) => s.mode === "guided" && s.evidenceIds.length === 0)).toBe(true);
  });
  it("works with an empty brief", () => { expect(checkOutline(starterOutline("X", { ...brief, primaryWorkflow: "", callToAction: "" }), ORIGINS).ok).toBe(true); });
});
describe("checks", () => {
  it("points at the field with a plain message", () => {
    const b = start();
    b.title = " "; b.scenes[0]!.steps = ["", "  "]; b.scenes[1]!.title = ""; b.scenes[1]!.goal = ""; b.scenes[2]!.start.url = "https://evil.example/"; b.scenes[3]!.start.url = "contacts"; b.scenes[4]!.narration = "a".repeat(1501); b.scenes[4]!.onScreenText = ["b".repeat(81)];
    const f = fields(b);
    expect(Object.keys(f).sort()).toEqual(["scenes.0.steps", "scenes.1.goal", "scenes.1.title", "scenes.2.start", "scenes.3.start", "scenes.4.narration", "scenes.4.onScreenText", "title"]);
    expect(f["scenes.0.steps"]).toMatch(/at least one step/); expect(f["scenes.2.start"]).toBe(`Start inside your app: ${APP}.`); expect(f["scenes.3.start"]).toMatch(/full address/);
    expect(Object.values(f).join()).not.toMatch(/Too |Invalid|expected/);
  });
  it("refuses other schemes and no scenes at all", () => {
    expect(startProblem("javascript:alert(1)", ORIGINS)).toMatch(/full address/);
    expect(startProblem(`${APP}.evil.example`, ORIGINS)).toMatch(/inside your app/);
    expect(fields({ ...start(), scenes: [] }).form).toMatch(/between 1 and 40/);
  });
  it("drops blank rows and recalculates time", () => {
    const b = start(); b.scenes[0]!.steps = ["", " Open it ", ""]; b.scenes[0]!.onScreenText = [" "]; b.scenes[0]!.narration = " one two three four five ";
    const s = tidy(b).scenes[0]!;
    expect(s).toMatchObject({ steps: ["Open it"], onScreenText: [], narration: "one two three four five", estimatedSeconds: 3 });
  });
});
describe("scenes", () => {
  it("gives new and copied scenes their own identity", () => {
    const s = start().scenes[0]!, c = copyScene(s);
    expect(c.sceneKey).not.toBe(s.sceneKey); expect(c.title).toBe("The problem (copy)"); expect(c.steps).not.toBe(s.steps);
    expect(newScene(APP)).toMatchObject({ title: "", steps: [""], start: { url: APP } });
    expect(storyboard.safeParse({ title: "T", scenes: [s, c] }).success).toBe(true);
  });
  it("counts time at speaking pace", () => { expect(sceneSeconds("word ".repeat(50))).toBeCloseTo(19.2, 1); expect(sceneSeconds("")).toBe(3); expect(clock(59.6)).toBe("1:00"); expect(clock(75)).toBe("1:15"); });
});
