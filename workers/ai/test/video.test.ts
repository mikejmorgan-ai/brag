import { customerVoice, APPROVED_VOICES, readVideoPlan, spokenScript, turns, videoPlan } from "@brag/contracts";
import { voiceKey, voiceProblem } from "@brag/contracts/rules";
import { describe, expect, it } from "vitest";
import { readForm } from "../../../apps/web/src/features/format/form.ts";

describe("video format", () => {
  it("splits a script into turns, with unlabeled lines going to the presenter", () => {
    expect(turns("Hello there.\nCustomer: Does it export?\nIt does.").map((t) => t.speaker)).toEqual(["presenter", "customer", "presenter"]);
  });
  it("never gives the customer the presenter's voice", () => {
    for (const v of APPROVED_VOICES) expect(customerVoice("", v.id)).not.toBe(v.id);
    expect(voiceKey("Just one voice.", "a", "b")).toBe("a");
    expect(voiceKey("Customer: Why?", "a", APPROVED_VOICES[1].id)).toBe(`a+${APPROVED_VOICES[1].id}`);
    // A voice that isn't approved is never used, whatever was stored.
    expect(voiceKey("Customer: Why?", "a", "b")).toBe(`a+${APPROVED_VOICES[2].id}`);
  });
  it("never speaks the labels", () => {
    expect(spokenScript("Presenter: Hi there.")).toBe("Hi there.");
    expect(spokenScript("Two lines.\nLeft alone.")).toBe("Two lines.\nLeft alone.");
  });
  it("checks a scene against its own voice", () => {
    const scene = { narration: "Hi there.", narration_hash: "h" }, made = { scene_key: "s1", narration_hash: "h", input_text: "Hi there.", voice_id: "b" };
    const brief = { voiceId: "a", pronunciations: [] };
    expect(voiceProblem(scene, made, brief)).toBe("voice_changed");
    expect(voiceProblem(scene, made, { ...brief, sceneVoices: { s1: "b" } })).toBeNull();
  });
  it("reads anything stored as a usable plan", () => {
    expect(readVideoPlan(null)).toEqual(videoPlan.parse({}));
    expect(readVideoPlan({ format: "opera" }).format).toBe("narrator");
  });
  it("reads the form", () => {
    const form = new FormData();
    form.set("format", "conversation"); form.set("customerName", "Mike"); form.set("questions", "Does it export?\n\nWhat does it cost?"); form.set("scenes.pricing", "never"); form.set("leaveOut", "Billing\n");
    const r = readForm(form);
    expect(r).toMatchObject({ ok: true, leaveOut: ["Billing"], plan: { format: "conversation", customerName: "Mike", questions: ["Does it export?", "What does it cost?"] } });
    expect(r.ok && r.plan.scenes.pricing).toBe("never");
  });
});
