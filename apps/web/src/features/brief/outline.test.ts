import { describe, expect, it } from "vitest";
import { importedOutline } from "./outline";
import { parseBrief } from "./parse";

const brief = { applicationUrl: "https://app.harbor.example/", authorizedOrigins: ["https://app.harbor.example"] };
const text = (start: string) => `4. SCRIPT AND RECORDING GUIDE\nScene 1: The result\nStart at: ${start}\nSteps to follow:\n1. Rest here\nNarration: Done.`;

describe("importedOutline", () => {
  it("turns the script into scenes", () => {
    const board = importedOutline("Harbor", brief, parseBrief(text("https://app.harbor.example/list")))!;
    expect(board.scenes[0]).toMatchObject({ title: "The result", narration: "Done.", steps: ["Rest here"], claimsOutcome: true, start: { url: "https://app.harbor.example/list" } });
  });
  it("replaces an address outside the app with the app's own", () => {
    expect(importedOutline("Harbor", brief, parseBrief(text("https://evil.example/")))!.scenes[0]!.start.url).toBe(brief.applicationUrl);
  });
  it("gives nothing without a script", () => expect(importedOutline("Harbor", brief, parseBrief("hello"))).toBeNull());
});
