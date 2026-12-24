import { describe, expect, it } from "vitest";
import type { RenderManifest, SceneFraming } from "@brag/contracts";
import { narrationState, recordingState, renderChanges, type RenderInputs } from "../src/currency.ts";
import { alignWritten, speak } from "../src/pronounce.ts";
import { planCamera, viewAt, viewFor } from "../src/render/camera.ts";
import { buildCues, captionProblems, placeCues, toSrt, toVtt } from "../src/render/captions.ts";
import { CAPTION } from "../src/render/layout.ts";
import { explainMismatch, fitScene, isMismatch, outAt, srcAt, TIMING, type SceneTiming } from "../src/render/timing.ts";
import { ElevenLabs, speechError, voiceFromEnv, wordsFromCharacters } from "../src/voice/elevenlabs.ts";

const base = { trimStartMs: 0, trimEndMs: null };
const fit = (o: Parameters<typeof fitScene>[0]): SceneTiming => { const t = fitScene(o); if (isMismatch(t)) throw new Error(JSON.stringify(t)); return t; };

describe("timing", () => {
  it("uses footage as recorded when it already fits, and never slows it down", () => {
    const t = fit({ ...base, footageMs: 10_000, narrationMs: 9000 });
    expect(t).toMatchObject({ rate: 1, holdMs: 0, durationMs: 10_000 });
    expect(fit({ ...base, footageMs: 10_000, narrationMs: 11_000 }).rate).toBe(1);
  });
  it("trims stillness before speeding up, and leaves the founder's own trims alone", () => {
    const still = { headMs: 3000, tailMs: 4000 };
    const t = fit({ ...base, footageMs: 14_000, narrationMs: 8200, still });
    expect(t.cutMs).toBe(5000); expect(t.rate).toBe(1); expect(srcAt(t, 0)).toBe(2500);
    const own = fit({ footageMs: 14_000, trimStartMs: 1000, trimEndMs: 11_000, narrationMs: 8200, still });
    expect(own.cutMs).toBe(0); expect(srcAt(own, 0)).toBe(1000); expect(srcAt(own, 1e9)).toBe(11_000);
  });
  it("speeds up within the limit, then blocks with the overrun", () => {
    const t = fit({ ...base, footageMs: 14_000, narrationMs: 10_000 });
    expect(t.rate).toBeGreaterThan(1); expect(t.rate).toBeLessThanOrEqual(TIMING.maxRate);
    const m = fitScene({ ...base, footageMs: 30_000, narrationMs: 8000 });
    expect(m).toMatchObject({ kind: "footage_too_long" });
    if (!isMismatch(m)) return;
    // Trimming what it asks for is enough.
    expect(isMismatch(fitScene({ trimStartMs: 0, trimEndMs: 30_000 - m.byMs, footageMs: 30_000, narrationMs: 8000 }))).toBe(false);
  });
  it("holds the result first, within limits, then blocks and says by how much", () => {
    const t = fit({ ...base, footageMs: 8000, narrationMs: 9200 });
    expect(t.segments.at(-1)).toMatchObject({ srcStart: 8000, srcEnd: 8000 }); expect(t.durationMs).toBe(10_000);
    const m = fitScene({ ...base, footageMs: 4000, narrationMs: 12_000 });
    expect(m).toMatchObject({ kind: "narration_too_long" });
    if (!isMismatch(m)) return;
    expect(isMismatch(fitScene({ ...base, footageMs: 4000, narrationMs: 12_000 - m.byMs }))).toBe(false);
    expect(explainMismatch({ number: 2, title: "Add a contact" }, m)).toMatch(/Scene 2, “Add a contact”.*\d seconds longer.*Shorten the script.*trim less.*record it again/);
  });
  it("always covers the narration, and time maps both ways", () => {
    for (let f = 2000; f < 40_000; f += 1700) for (let n = 1000; n < 40_000; n += 2300) {
      const t = fitScene({ ...base, footageMs: f, narrationMs: n, still: { headMs: 900, tailMs: 2100 } });
      if (isMismatch(t)) { expect(t.byMs).toBeGreaterThan(0); continue; }
      expect(t.durationMs).toBeGreaterThanOrEqual(TIMING.leadMs + n); expect(t.holdMs).toBeLessThanOrEqual(t.durationMs * TIMING.maxHoldShare + 60);
      const middle = t.segments.find((s) => s.srcEnd > s.srcStart)!, src = (middle.srcStart + middle.srcEnd) / 2;
      expect(srcAt(t, outAt(t, src))).toBeCloseTo(src, 3);
    }
  });
  it("starts the words a little later when there's footage to spare, and still ends inside the scene", () => {
    const t = fit({ ...base, footageMs: 12_000, narrationMs: 8000 });
    expect(t.narrationStartMs).toBeGreaterThan(TIMING.leadMs); expect(t.narrationStartMs + 8000).toBeLessThan(t.durationMs);
    expect(fit({ ...base, footageMs: 8000, narrationMs: 9200 }).narrationStartMs).toBe(TIMING.leadMs);
  });
  it("rejects a trim that leaves nothing", () => expect(fitScene({ footageMs: 9000, trimStartMs: 8800, trimEndMs: null, narrationMs: null })).toMatchObject({ kind: "footage_too_short" }));
});

describe("camera", () => {
  const t = fit({ ...base, footageMs: 12_000, narrationMs: null });
  const area = (startMs: number, endMs: number, x = 0.6, highlight = false) => ({ startMs, endMs, x, y: 0.6, width: 0.3, height: 0.3, highlight });
  it("stays wide and still without focus areas", () => expect(planCamera([], t)).toEqual({ moves: [], highlights: [], focus: [] }));
  it("shows the whole focus area, never past the edge or closer than the limit", () => {
    for (const r of [area(0, 1), { ...area(0, 1), x: 0.8, width: 0.2, height: 0.2, y: 0 }, { ...area(0, 1), x: 0, width: 1 }]) {
      const v = viewFor(r);
      expect(v.width).toBeGreaterThanOrEqual(0.5); expect(v.x).toBeGreaterThanOrEqual(0); expect(v.x + v.width).toBeLessThanOrEqual(1 + 1e-9);
      expect(v.x).toBeLessThanOrEqual(r.x + 1e-9); expect(v.x + v.width).toBeGreaterThanOrEqual(r.x + r.width - 1e-9); expect(v.y + v.height).toBeGreaterThanOrEqual(r.y + r.height - 1e-9);
    }
  });
  it("arrives for the area, returns after it, and pans straight between close ones", () => {
    const one = planCamera([area(4000, 7000, 0.6, true)], t);
    expect(one.moves).toHaveLength(2); expect(viewAt(one.moves, 5000)).toEqual(viewFor(area(0, 1))); expect(viewAt(one.moves, 11_000).width).toBe(1); expect(one.highlights).toHaveLength(1);
    expect(planCamera([area(2000, 5000), area(5500, 11_900, 0.05)], t).moves).toHaveLength(2);
  });
  it("ignores areas outside the trimmed part", () => {
    const cut = fit({ footageMs: 12_000, trimStartMs: 6000, trimEndMs: null, narrationMs: null });
    expect(planCamera([area(1000, 5000)], cut).moves).toEqual([]);
  });
});

const timed = (text: string, step = 300) => ({ words: text.split(" ").map((w, i) => ({ text: w, startMs: i * step, endMs: i * step + step - 40 })) });
describe("pronunciation", () => {
  it("changes only what is spoken, whole words, longest first", () => {
    const s = speak("Open  SQL in SQL Studio, not NoSQL.", [{ from: "SQL", to: "sequel" }, { from: "SQL Studio", to: "sequel studio" }]);
    expect(s.text).toBe("Open sequel in sequel studio, not NoSQL.");
  });
  it("maps the provider's times back to the written words", () => {
    const text = "Use AIVH, then CRM Pro.", s = speak(text, [{ from: "AIVH", to: "A I V H" }, { from: "CRM Pro", to: "seeareem" }]);
    expect(s.text).toBe("Use A I V H, then seeareem.");
    const a = alignWritten(text, s, timed(s.text))!;
    expect(a.words.map((w) => w.text)).toEqual(["Use", "AIVH,", "then", "CRM", "Pro."]);
    expect(a.words[1]).toMatchObject({ startMs: 300, endMs: 4 * 300 + 260 });
    // Two written words spoken as one share its time. Nothing is divided by guesswork.
    expect(a.words[3]!.startMs).toBe(a.words[4]!.startMs);
  });
  it("refuses times for different text", () => expect(alignWritten("One two", speak("One two", []), timed("One three"))).toBeNull());
});

describe("captions", () => {
  const measure = (t: string) => Math.min(CAPTION.maxWidth, t.length * 20);
  const words = timed("Harbor keeps every client in one list, with their company and stage. Open a name, and their details are right there on the same page.").words;
  it("keeps every word in order, in bounds, off the recording and without overlap", () => {
    const cues = placeCues(buildCues(words, 1000, 9000), measure);
    expect(cues.map((c) => c.text).join(" ")).toBe(words.map((w) => w.text).join(" "));
    expect(captionProblems(cues, 9000)).toEqual([]);
    expect(cues.every((c) => c.text.length <= CAPTION.maxChars)).toBe(true);
    expect(cues[0]!.startMs).toBe(1000);
  });
  it("reports lines outside the picture, over the recording or past the end", () => {
    const [c] = placeCues([{ startMs: 0, endMs: 5000, text: "Hi" }], measure);
    expect(captionProblems([c!], 4000)).toHaveLength(1);
    expect(captionProblems([{ ...c!, box: { ...c!.box, y: 1050 } }], 9000)[0]).toMatch(/safe area/);
    expect(captionProblems([{ ...c!, box: { ...c!.box, y: 800 } }], 9000)[0]).toMatch(/covers/);
  });
  it("writes valid files", () => {
    const cues = [{ startMs: 61_005, endMs: 3_723_450, text: "A <b> & c --> d" }];
    expect(toSrt(cues)).toBe("1\n00:01:01,005 --> 01:02:03,450\nA <b> & c → d\n");
    expect(toVtt(cues)).toContain("00:01:01.005 --> 01:02:03.450\nA &lt;b&gt; &amp; c --&gt; d");
  });
});

describe("what's out of date", () => {
  const framing: SceneFraming = { trimStartMs: 0, trimEndMs: null, focus: [] };
  const scene = { sceneKey: "a", title: "Open", narration: "Hello SQL", captureHash: "c1", narrationHash: "n1", onScreenText: ["One"] };
  const run = { id: "r1", sceneKey: "a", captureHash: "c1", finishedAt: "2026-12-01T00:00:00Z", videoArtifactId: "v", framing };
  const seg = { id: "s1", sceneKey: "a", narrationHash: "n1", inputText: "Hello SQL", voiceId: "x", createdAt: "2026-12-01T00:00:00Z" };
  const now: RenderInputs = { storyboardVersionId: "1", title: "T", scenes: [scene], runs: [run], segments: [seg], voice: { voiceId: "x", pronunciations: [] }, brand: { id: "b", revision: 1 }, endCard: { callToAction: "Go", address: "a.example" } };
  const manifest: RenderManifest = { storyboardVersionId: "1", scenes: [{ sceneKey: "a", sceneRunId: "r1", videoArtifactId: "v", framing, captureHash: "c1", narrationHash: "n1", voiceSegmentId: "s1" }], brandKitId: "b", brandRevision: 1, silent: false };
  const was = { manifest, endCard: now.endCard, title: "T", scenes: [scene] };
  it("nothing changed means current, even in a newer saved version", () => { expect(renderChanges(was, now)).toEqual([]); expect(renderChanges(was, { ...now, storyboardVersionId: "2" })).toEqual([]); });
  it.each<[string, Partial<RenderInputs>, RegExp]>([
    ["script", { scenes: [{ ...scene, narration: "Bye", narrationHash: "n2" }] }, /script changed/],
    ["steps", { scenes: [{ ...scene, captureHash: "c2" }] }, /new recording/],
    ["recording", { runs: [run, { ...run, id: "r2", finishedAt: "2026-12-02T00:00:00Z" }] }, /newer recording/],
    ["trim", { runs: [{ ...run, framing: { ...framing, trimStartMs: 500 } }] }, /trim or focus/],
    ["voice", { voice: { voiceId: "y", pronunciations: [] } }, /voice changed/],
    ["pronunciation", { voice: { voiceId: "x", pronunciations: [{ from: "SQL", to: "sequel" }] } }, /voice changed/],
    ["on-screen text", { scenes: [{ ...scene, onScreenText: ["Two"] }] }, /on-screen text/],
    ["brand edit", { brand: { id: "b", revision: 2 } }, /brand kit changed/],
    ["ending", { endCard: { callToAction: "Stop", address: "a.example" } }, /call to action/],
    ["title", { title: "U" }, /title/],
    ["removed scene", { scenes: [{ ...scene, sceneKey: "z" }] }, /added/],
  ])("%s", (_, change, text) => { expect(renderChanges(was, { ...now, ...change }).join(" ")).toMatch(text); });
  it("a silent video doesn't depend on narration", () => expect(renderChanges({ ...was, manifest: { ...manifest, silent: true } }, { ...now, scenes: [{ ...scene, narration: "Bye", narrationHash: "n2" }] })).toEqual([]));
  it("explains stale narration and recordings", () => {
    expect(narrationState({ ...scene, narrationHash: "n2" }, [seg], now.voice)).toMatchObject({ state: "stale", reason: /script/ });
    expect(narrationState(scene, [seg], { voiceId: "y", pronunciations: [] })).toMatchObject({ state: "stale", reason: /voice/ });
    expect(narrationState({ ...scene, narration: " " }, [], now.voice).state).toBe("none");
    expect(recordingState({ ...scene, captureHash: "c2" }, [run]).state).toBe("stale");
  });
});

describe("ElevenLabs adapter", () => {
  const text = "Hi SQL.", characters = [...text], signal = new AbortController().signal;
  const times = { characters, character_start_times_seconds: characters.map((_, i) => i / 10), character_end_times_seconds: characters.map((_, i) => (i + 1) / 10) };
  const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
  it("needs a key and a model; neither has a default", () => {
    expect(voiceFromEnv({})).toEqual({ missing: "missing_tts_credentials" });
    expect(voiceFromEnv({ ELEVENLABS_API_KEY: "k" })).toEqual({ missing: "model_not_configured" });
    expect(voiceFromEnv({ ELEVENLABS_API_KEY: "k", BRAG_TTS_MODEL: "m" })).toHaveProperty("provider");
  });
  it("sends the text and model, and keeps the key out of what's stored", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const p = new ElevenLabs({ apiKey: "secret-key", model: "the-model", fetch: async (url, init) => { seen = { url: String(url), init: init! }; return new Response(JSON.stringify({ audio_base64: "AAAA", alignment: times })); } });
    const r = await p.synthesize({ text, voiceId: "a/b", signal });
    expect(seen!.url).toBe("https://api.elevenlabs.io/v1/text-to-speech/a%2Fb/with-timestamps?output_format=mp3_44100_128");
    expect(JSON.parse(String(seen!.init.body))).toEqual({ text, model_id: "the-model" });
    expect(r).toMatchObject({ characters: 7, estimatedCostUsd: null, alignment: { words: [{ text: "Hi", startMs: 0, endMs: 200 }, { text: "SQL.", startMs: 300, endMs: 700 }] } });
    expect(JSON.stringify(r.config)).not.toContain("secret");
  });
  it("doesn't trust times for other text, or that run backwards", () => {
    expect(wordsFromCharacters("Other", times)).toBeNull(); expect(wordsFromCharacters(text, null)).toBeNull();
    expect(wordsFromCharacters(text, { ...times, character_start_times_seconds: [...times.character_start_times_seconds].reverse() })).toBeNull();
  });
  it.each([[429, { code: "rate_limit_exceeded" }, "voice_rate_limited", true], [429, { status: "too_many_concurrent_requests" }, "voice_rate_limited", true], [401, { status: "quota_exceeded" }, "voice_quota", false], [402, { type: "payment_required" }, "voice_quota", false],
    [401, { status: "invalid_api_key" }, "voice_access", false], [404, { code: "voice_not_found" }, "voice_not_found", false], [503, {}, "voice_unavailable", true], [400, {}, "voice_rejected", false]] as const)("%i %j becomes %s", async (status, detail, code, retryable) => {
    expect(speechError(status, detail)).toMatchObject({ code, retryable });
    await expect(new ElevenLabs({ apiKey: "k", model: "m", fetch: reply(status, { detail: { ...detail, message: "account owner@example.com" } }) }).synthesize({ text, voiceId: "v", signal })).rejects.toMatchObject({ code, message: expect.not.stringContaining("@") });
  });
});
