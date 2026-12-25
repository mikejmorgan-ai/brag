import { describe, expect, it } from "vitest";
import { cardFrames, explainMisfit, fitScene, FPS, outAt, recordingSeconds, sourceAt, speak, stillsIn, TIMING, totalMs, ctaSceneIndex, videoText, voiceProblem } from "@brag/contracts/rules";
import { mapToWritten, wordsFromCharacters } from "../src/voice/align.ts";

const speeds = (r: ReturnType<typeof fitScene>) => (r.ok ? r.pace.map((p) => (p.toMs - p.fromMs) / p.outMs) : []);
describe("fitting footage to narration", () => {
  it("keeps natural speed when they already match", () => {
    const f = fitScene(9000, 8550);
    expect(f).toMatchObject({ ok: true, footageFrames: 270, holdFrames: 0, frames: 270, narrationAtMs: 200 }); expect(speeds(f)).toEqual([1]);
  });
  it("cuts still stretches first, plays the rest at 1.5x, and gives spare time to the result at the end", () => {
    const f = fitScene(14_000, 6000, [[0, 3000], [5000, 7000], [10_000, 14_000]]);
    if (!f.ok) throw new Error("expected a fit");
    expect(f.pace.map((p) => Math.round(p.outMs))).toEqual([280, 1333, 280, 2000, 2557]);
    expect(f.frames).toBe(194); expect(f.holdFrames).toBeLessThanOrEqual(1);
  });
  it("holds the last frame briefly when there is nothing else to give, and never slows footage down", () => {
    expect(fitScene(7000, 8000)).toMatchObject({ ok: true, holdFrames: 44 });
    for (const still of [false, true]) for (let foot = 1000; foot < 60_000; foot += 700) for (let talk = 500; talk < 40_000; talk += 900) {
      const r = fitScene(foot, talk, still ? [[0, foot * 0.2], [foot * 0.6, foot]] : []);
      if (!r.ok) continue;
      for (const s of speeds(still ? { ...r, pace: [r.pace[1]!] } : r)) { expect(s).toBeGreaterThanOrEqual(0.9999); expect(s).toBeLessThanOrEqual(TIMING.maxSpeed + 1e-6); }
      expect(r.pace[0]!.fromMs).toBe(0); expect(r.pace.at(-1)!.toMs).toBe(foot);
      expect(r.holdFrames).toBeLessThanOrEqual(Math.ceil((TIMING.maxHoldMs / 1000) * FPS) + 1);
      // The last word always finishes inside its own scene.
      expect((r.frames / FPS) * 1000).toBeGreaterThanOrEqual(r.narrationAtMs + talk);
    }
  });
  it("doubles the speed at most", () => {
    const f = fitScene(19_000, 8000);
    expect(f).toMatchObject({ ok: true, holdFrames: 0 }); expect(speeds(f)).toEqual([2]);
  });
  it("maps moments between the recording and the scene, both ways", () => {
    const f = fitScene(14_000, 6000, [[0, 3000], [5000, 7000], [10_000, 14_000]]);
    if (!f.ok) throw new Error("expected a fit");
    expect(outAt(f.pace, 3000)).toBeCloseTo(280); expect(outAt(f.pace, 4500)).toBeCloseTo(1280);
    for (let ms = 0; ms <= 14_000; ms += 130) expect(sourceAt(f.pace, outAt(f.pace, ms))).toBeCloseTo(ms, 3);
    expect(sourceAt(f.pace, 1e6)).toBe(14_000);
  });
  it("reads measured still stretches, cut to the trim, and ignores anything malformed", () => {
    expect(stillsIn({ stills: [[0, 1000], [2000, 5000], [8000, 9000]] }, 500, 4000)).toEqual([[0, 500], [1500, 4000]]);
    for (const bad of [null, {}, { stills: "x" }, { stills: [[1]] }, { stills: [["a", 2]] }]) expect(stillsIn(bad, 0, 5000)).toEqual([]);
  });
  it("suggests a recording length that fits voices slower or faster than the estimate", () => {
    for (let talk = 2; talk <= 29; talk++) for (const pace of [0.9, 1, 1.1, 1.2])
      expect(fitScene(recordingSeconds(talk + 1, "Words") * 1000, talk * pace * 1000), `${talk} s at ${pace}`).toMatchObject({ ok: true });
  });
  it("names the scene and the numbers when it can't fit", () => {
    const short = fitScene(5000, 9000), long = fitScene(30_000, 5000);
    expect(short).toMatchObject({ ok: false, reason: "footage_short", offByMs: 2450 });
    if (short.ok || long.ok) throw new Error("expected a misfit");
    expect(explainMisfit(1, "Add a contact", short)).toBe('Scene 2, "Add a contact": the narration runs 9.0 seconds and the footage runs 5.0 seconds. Shorten the narration or record at least 2.5 seconds more.');
    expect(explainMisfit(0, "Tour", long)).toContain("Trim at least");
    // Following the advice has to work.
    expect(fitScene(5000 + short.offByMs, 9000).ok).toBe(true); expect(fitScene(30_000 - long.offByMs, 5000).ok).toBe(true);
    expect(fitScene(300, null)).toMatchObject({ ok: false, reason: "footage_empty" });
  });
  it("words the call to action from what viewers should do, and keeps the founder's own words first", () => {
    const of = (o: Partial<Parameters<typeof videoText>[0]>) => videoText({ title: "Tour", callToAction: "", applicationUrl: "https://www.example.com/x", ...o });
    expect(of({ ctaKind: "demo", ctaUrl: "https://www.example.com/demo/?utm=1" })).toMatchObject({ callToAction: "Book a demo", link: "example.com/demo" });
    expect(of({ ctaKind: "free", callToAction: "Try it with your own data" }).callToAction).toBe("Try it with your own data");
    expect(of({}).callToAction).toBe("");
  });
  it("asks early after the last result shown, never on the closing scene", () => {
    const of = (...claims: boolean[]) => ctaSceneIndex(claims.map((claimsOutcome) => ({ claimsOutcome })));
    expect(of(false, true, false, false)).toBe(1);
    expect(of(false, false, true)).toBe(1);
    expect(of(false, true)).toBeNull();
  });
  it("adds the opening and ending to the total", () => {
    const t = videoText({ title: "Tour", callToAction: "Start free", applicationUrl: "https://www.example.com/x" }), c = cardFrames(t);
    expect(t).toEqual({ opening: "Tour", closing: "Tour", callToAction: "Start free", site: "example.com", link: "" });
    expect(totalMs([300], t)).toBeCloseTo(((c.opening + c.ending + 300) / FPS) * 1000);
  });
});

describe("pronunciation", () => {
  const p = [{ from: "SQL", to: "sequel" }, { from: "Acme CRM", to: "ack me see are em" }, { from: "Acme", to: "ack mee" }];
  it("replaces whole words once, longest first", () => {
    expect(speak(" Acme CRM runs SQL. MySQL and Acme's too. ", p).text).toBe("ack me see are em runs sequel. MySQL and ack mee's too.");
    expect(speak("I use C++ (a.b)", [{ from: "C++", to: "see plus plus" }, { from: "a.b", to: "$&" }]).text).toBe("I use see plus plus ($&)");
    expect(speak("one", [{ from: "one", to: "two" }, { from: "two", to: "three" }]).text).toBe("two");
  });
  it("captions keep the written words, with the provider's times mapped back", () => {
    const said = speak("Acme CRM runs SQL.", p);
    const words = said.text.split(" ").map((text, i) => ({ text, startMs: i * 100, endMs: i * 100 + 80 }));
    expect(mapToWritten("Acme CRM runs SQL.", said.text, said.spans, { words })?.words).toEqual([
      { text: "Acme CRM", startMs: 0, endMs: 480 }, { text: "runs", startMs: 500, endMs: 580 }, { text: "SQL.", startMs: 600, endMs: 680 }]);
    // Timings for any other text are refused, not adapted.
    expect(mapToWritten("Acme CRM runs SQL.", said.text, said.spans, { words: words.slice(1) })).toBeNull();
    expect(mapToWritten("x", "x", [], null)).toBeNull();
  });
  it("only trusts character times that match the text sent", () => {
    const c = [..."Hi you"], s = [0, 0.1, 0.2, 0.3, 0.4, 0.5], e = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
    expect(wordsFromCharacters("Hi you", c, s, e)?.words).toEqual([{ text: "Hi", startMs: 0, endMs: 200 }, { text: "you", startMs: 300, endMs: 600 }]);
    expect(wordsFromCharacters("Hi yov", c, s, e)).toBeNull();
    expect(wordsFromCharacters("Hi you", c, s.slice(1), e)).toBeNull();
    expect(wordsFromCharacters("Hi you", c, [0, 0.1, 0.2, 0.1, 0.4, 0.5], e)).toBeNull();
  });
});

describe("voice staleness", () => {
  const scene = { narration: "Acme is here", narration_hash: "a" }, brief = { voiceId: "v1", pronunciations: [] as { from: string; to: string }[] };
  const seg = { scene_key: "k", narration_hash: "a", input_text: "Acme is here", voice_id: "v1" };
  it("follows rule 5", () => {
    expect(voiceProblem(scene, seg, brief)).toBeNull();
    expect(voiceProblem(scene, undefined, brief)).toBe("missing");
    expect(voiceProblem({ ...scene, narration_hash: "b" }, seg, brief)).toBe("script_changed");
    expect(voiceProblem(scene, seg, { ...brief, voiceId: "v2" })).toBe("voice_changed");
    expect(voiceProblem(scene, seg, { ...brief, pronunciations: [{ from: "Acme", to: "ack me" }] })).toBe("pronunciation_changed");
    expect(voiceProblem(scene, seg, { ...brief, pronunciations: [{ from: "Other", to: "x" }] })).toBeNull();
  });
});
