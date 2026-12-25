import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sceneSpec } from "@brag/contracts";
import { storyboardPanels } from "./panels";

const scene = (narration: string, steps = ["Open Contacts"]) => sceneSpec.parse({ sceneKey: randomUUID(), title: "T", goal: "G", steps, start: { url: "https://a.dev/" }, narration, estimatedSeconds: 8 });
const words = (p: { says: string }[]) => p.map((x) => x.says).filter(Boolean).join(" ");

describe("storyboardPanels", () => {
  it("cuts a short script into about a dozen pictures without losing or reordering a word", () => {
    const scenes = Array.from({ length: 5 }, (_, i) => scene(`One ${i}. Two ${i}. Three ${i}. Four ${i}.`));
    const panels = storyboardPanels(scenes);
    expect(panels).toHaveLength(12);
    expect(words(panels)).toBe(scenes.map((s) => s.narration).join(" "));
    expect([panels[0]!.sketch, panels.at(-1)!.sketch]).toEqual(["open", "close"]);
  });
  it("never invents pictures for a script with little to say", () => {
    expect(storyboardPanels([scene("Hello."), scene("")])).toHaveLength(2);
  });
  it("keeps one picture per scene for a long script", () => {
    expect(storyboardPanels(Array.from({ length: 15 }, () => scene("A. B.")))).toHaveLength(15);
  });
  it("draws typing steps as typing", () => {
    expect(storyboardPanels([scene("A."), scene("B.", ["Type the name"]), scene("C.")])[1]!.sketch).toBe("type");
  });
});
