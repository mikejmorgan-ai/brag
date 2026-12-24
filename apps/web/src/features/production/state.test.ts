import { describe, expect, it } from "vitest";
import type { RenderManifest } from "@brag/contracts";
import { TEMPLATE, videoText } from "@brag/contracts/rules";
import { costLine, parseVtt, readiness, renderChanges, sceneStates, type Current, type RunRow, type SceneRow, type SegmentRow } from "./state";

const scene = (i: number, o: Partial<SceneRow> = {}): SceneRow => ({ key: `s${i}`, position: i, title: `Part ${i + 1}`, narration: "Open Brag now.", captureHash: `c${i}`, narrationHash: `n${i}`, onScreenText: [], ...o });
const run = (i: number, o: Partial<RunRow> = {}): RunRow => ({ id: `r${i}`, sceneKey: `s${i}`, captureHash: `c${i}`, videoId: `v${i}`, durationMs: 15_000, framing: { trimStartMs: 0, trimEndMs: null, focus: [] }, ...o });
const seg = (i: number, o: Partial<SegmentRow> = {}): SegmentRow => ({ id: `g${i}`, sceneKey: `s${i}`, narrationHash: `n${i}`, inputText: "Open Brag now.", voiceId: "a", provider: "p", artifactId: `a${i}`, durationMs: 12_000, hasTimings: true, characters: 1200, costUsd: null, ...o });
const brief = { voiceId: "a", pronunciations: [] as { from: string; to: string }[] };
const text = videoText({ title: "Tour", callToAction: "Start free", applicationUrl: "https://www.app.example/x" });
const three = <T>(f: (i: number) => T) => [0, 1, 2].map((i) => f(i));

describe("sceneStates", () => {
  const state = (s: SegmentRow[], b = brief, sc = scene(0)) => sceneStates([sc], [run(0)], s, b)[0]!;
  it("computes each reason narration is out of date, and keeps the old audio", () => {
    expect(state([]).narrationState).toBe("missing");
    expect(state([seg(0)]).narrationState).toBe("current");
    expect(state([seg(0, { narrationHash: "old" })])).toMatchObject({ narrationState: "script_changed", segment: { id: "g0" } });
    expect(state([seg(0)], { ...brief, voiceId: "b" }).narrationState).toBe("voice_changed");
    expect(state([seg(0)], { ...brief, pronunciations: [{ from: "Brag", to: "Bragg" }] })).toMatchObject({ narrationState: "pronunciation_changed", spoken: "Open Bragg now." });
    expect(state([], brief, scene(0, { narration: " " }))).toMatchObject({ narrationState: "none", segment: null });
  });
  it("uses an older segment again when an edit is undone", () => expect(state([seg(0, { id: "new", narrationHash: "x" }), seg(0)])).toMatchObject({ narrationState: "current", segment: { id: "g0" } }));
  it("ignores recordings of an earlier version of the steps", () => expect(sceneStates([scene(0)], [run(0, { captureHash: "old" })], [], brief)[0]).toMatchObject({ run: null, trimmedMs: null }));
});

describe("readiness", () => {
  const ready = (runs: RunRow[], segs: SegmentRow[], silent = false, b = brief) => readiness(sceneStates(three(scene), runs, segs, b), b, text, silent);
  it("is ready only with current recordings and narration that fit", () => {
    const r = ready(three(run), three(seg));
    expect(r.missing).toEqual([]); expect(r.plannedMs).toBeGreaterThan(45_000);
  });
  it("names what is missing", () => {
    expect(ready([run(0)], [seg(0)]).missing.map((m) => m.text)).toEqual(['2 scenes need a recording: scene 2, "Part 2"; scene 3, "Part 3".', '2 scenes need current narration: scene 2, "Part 2"; scene 3, "Part 3".']);
    expect(ready(three(run), [], false, { ...brief, voiceId: "" }).missing[0]!.text).toBe("No voice has been chosen yet.");
  });
  it("gives the numbers when narration and footage don't fit, and doesn't ask silent videos for a voice", () => {
    const runs = [run(0), run(1), run(2, { durationMs: 5000 })];
    expect(ready(runs, three(seg)).missing).toEqual([expect.objectContaining({ text: expect.stringMatching(/^Scene 3, "Part 3": the narration runs 12\.0 seconds and the footage runs 5\.0 seconds/) })]);
    expect(ready(runs, [], true).missing).toEqual([]);
  });
  it("applies the length limits before a render starts", () => {
    expect(ready(three((i) => run(i, { durationMs: 80_000 })), [], true).missing[0]!.text).toContain("The limit is 180 seconds");
    expect(ready(three((i) => run(i, { durationMs: 2000 })), [], true).missing[0]!.text).toContain("at least 30 seconds");
  });
});

describe("renderChanges", () => {
  const now = (o: Partial<Current> = {}, segs = three(seg), runs = three(run), b = brief): Current => ({ contentHash: "h", approved: true, scenes: sceneStates(three(scene), runs, segs, b), brand: { id: "k", revision: 1 }, text, ...o });
  const manifest = (silent = false): RenderManifest => ({ storyboardVersionId: "x", silent, brandKitId: "k", brandRevision: 1, scenes: three((i) => ({ sceneKey: `s${i}`, sceneRunId: `r${i}`, videoArtifactId: `v${i}`, framing: run(i).framing, captureHash: `c${i}`, narrationHash: `n${i}`, voiceSegmentId: silent ? null : `g${i}` })) });
  const facts = (silent = false) => ({ manifest: manifest(silent), contentHash: "h", template: TEMPLATE, text });
  it("is current only while every input matches", () => {
    expect(renderChanges(facts(), now())).toEqual([]);
    expect(renderChanges(facts(), now({ contentHash: "other" }))).toEqual(["The script or on-screen text changed"]);
    expect(renderChanges(facts(), now({}, three(seg), [run(0, { id: "again" }), run(1), run(2)]))).toEqual(["A scene was recorded again or needs a new recording"]);
    expect(renderChanges(facts(), now({}, three(seg), [run(0, { framing: { trimStartMs: 500, trimEndMs: null, focus: [] } }), run(1), run(2)]))).toEqual(["A trim or focus area changed"]);
    expect(renderChanges(facts(), now({ brand: { id: "k", revision: 2 } }))).toEqual(["The brand kit changed"]);
    expect(renderChanges(facts(), now({ text: { ...text, callToAction: "Buy" } }))).toEqual(["The call to action or app address changed"]);
    expect(renderChanges({ ...facts(), template: "older" }, now())).toEqual(["Brag's video style was updated"]);
  });
  it("tracks the voice, but never for a video made without one", () => {
    const other = now({}, three(seg), three(run), { ...brief, voiceId: "b" });
    expect(renderChanges(facts(), other)).toEqual(["The narration, voice or a pronunciation changed"]);
    expect(renderChanges(facts(true), other)).toEqual([]);
  });
});

it("reads captions back from the delivered file", () => expect(parseVtt("WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nOne &amp; two\nlines\n\n00:01:02.000 --> 00:01:03.250\nEnd\n"))
  .toEqual([{ startMs: 1500, endMs: 3000, text: "One & two lines" }, { startMs: 62_000, endMs: 63_250, text: "End" }]));
it("never invents a cost", () => {
  expect(costLine([seg(0)])).toBe("1,200 characters, cost not known");
  expect(costLine([seg(0, { costUsd: 0.12 }), seg(1)])).toBe("2,400 characters, about $0.120 for 1 of 2, the rest not known");
});
