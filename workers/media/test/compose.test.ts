import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { cameraAt, planShots, project, viewFor, WIDE } from "../src/compose/camera.ts";
import { buildCues, captionBox, toSrt, toVtt } from "../src/compose/captions.ts";
import { drawEnding, drawOpening, drawPointer, placeCaptions, placeLabels } from "../src/compose/draw.ts";
import { assertDrawable, fit, loadFonts } from "../src/compose/text.ts";
import { contrast, themeFor } from "../src/compose/theme.ts";
import { CONTENT, HEIGHT, LANE, SAFE, WIDTH, type CompositionScene, type Word } from "../src/compose/types.ts";
import { composeMusic, duck } from "../src/compose/music.ts";
import { StillFinder } from "../src/ingest/blank.ts";
import { longestBlank } from "../src/render/qa.ts";

const scene = (over: Partial<CompositionScene> = {}): CompositionScene => ({ title: "S", file: "", trimStartMs: 0, footageMs: 10_000, pace: [{ fromMs: 0, toMs: 10_000, outMs: 10_000 }], footageFrames: 300, holdFrames: 0, frames: 300, focus: [], maxZoom: 1.8, labels: [], events: [], narration: null, words: null, ...over });
const region = (o: object = {}) => ({ startMs: 2000, endMs: 6000, x: 0.1, y: 0.1, width: 0.4, height: 0.3, highlight: false, ...o });
const speech = (text: string, each = 300): Word[] => text.split(" ").map((t, i) => ({ text: t, startMs: i * each, endMs: i * each + each - 40 }));

describe("captions", () => {
  const words = speech("Open Contacts to see everyone in one list, with their company and stage. Then choose a name, like Jordan Vale from Brightwater Studio, to see every detail behind the deal. Done. Next.");
  const cues = buildCues(words, 20_000);
  it("starts every cue at a real word, in order, without overlap, one line each", () => {
    const starts = new Set(words.map((w) => w.startMs));
    cues.forEach((c, i) => { expect(starts.has(c.startMs)).toBe(true); expect(c.lines.length).toBe(1); expect(c.endMs).toBeGreaterThan(c.startMs); if (i) expect(c.startMs).toBeGreaterThanOrEqual(cues[i - 1]!.endMs); });
    expect(cues.flatMap((c) => c.lines).join(" ")).toBe(words.map((w) => w.text).join(" "));
    expect(cues.some((c) => /Brightwater$/.test(c.lines.at(-1)!))).toBe(false);
  });
  it("stays inside the safe area even for a very long word", () => {
    for (const c of [...cues, ...buildCues(speech(`See ${"abcdefghij".repeat(14)} now.`), 9000)]) for (const p of ["top", "bottom"] as const) {
      const { rect: r } = captionBox(c, p);
      expect(r.x).toBeGreaterThanOrEqual(SAFE); expect(r.y).toBeGreaterThanOrEqual(SAFE); expect(r.x + r.width).toBeLessThanOrEqual(WIDTH - SAFE); expect(r.y + r.height).toBeLessThanOrEqual(HEIGHT - SAFE);
    }
  });
  it("writes valid SRT and VTT", () => {
    const c = [{ startMs: 3_661_001, endMs: 3_662_500, lines: ["a < b & c", "d"] }];
    expect(toSrt(c)).toBe("1\n01:01:01,001 --> 01:01:02,500\na < b & c\nd\n");
    expect(toVtt(c)).toBe("WEBVTT\n\n01:01:01.001 --> 01:01:02.500\na &lt; b &amp; c\nd\n");
  });
});

describe("camera", () => {
  it("stays inside the footage and respects the scene's zoom limit", () => {
    for (const x of [0, 0.3, 0.8]) for (const y of [0, 0.4, 0.8]) {
      const v = viewFor({ x, y, width: 0.2, height: 0.2 }, 1.8);
      expect(v.zoom).toBeLessThanOrEqual(1.8); expect(v.x).toBeGreaterThanOrEqual(0); expect(v.x + 1 / v.zoom).toBeLessThanOrEqual(1.0001); expect(v.y + 1 / v.zoom).toBeLessThanOrEqual(1.0001);
      const r = project({ x, y, width: 0.2, height: 0.2 }, v);
      expect(r.x).toBeGreaterThanOrEqual(CONTENT.x - 1); expect(r.x + r.width).toBeLessThanOrEqual(CONTENT.x + CONTENT.width + 1); expect(r.y + r.height).toBeLessThanOrEqual(CONTENT.y + CONTENT.height + 1);
    }
    expect(viewFor({ x: 0, y: 0, width: 1, height: 1 }, 2.5)).toEqual(WIDE);
  });
  it("only moves for focus areas the user set, and moves smoothly", () => {
    expect(planShots(scene())).toEqual([]);
    const shots = planShots(scene({ focus: [region(), region({ startMs: 6400, endMs: 9000, x: 0.5, y: 0.5 })] }));
    expect(cameraAt(shots, 10)).toEqual(WIDE);
    let last = cameraAt(shots, 0);
    for (let f = 1; f < 300; f++) { const v = cameraAt(shots, f); expect(Math.abs(v.x - last.x)).toBeLessThan(0.09); expect(Math.abs(v.zoom - last.zoom)).toBeLessThan(0.25); last = v; }
    expect(cameraAt(shots, 299).zoom).toBe(1);
  });
  it("follows trim and speed, and sets off just before the mark", () => {
    const [s] = planShots(scene({ trimStartMs: 1000, pace: [{ fromMs: 0, toMs: 9000, outMs: 7200 }], footageMs: 9000, focus: [region({ startMs: 3500, endMs: 6000 })] }));
    expect(s).toMatchObject({ from: 54, to: 120 });
    expect(planShots(scene({ trimStartMs: 7000, focus: [region()] }))).toEqual([]);
  });
});

describe("text placement", () => {
  it("captions sit under the window, so they never cover the app", () => {
    const shots = planShots(scene({ focus: [region({ startMs: 0, endMs: 10_000, x: 0.3, y: 0.75, height: 0.25 })] }));
    const [c] = placeCaptions(0, [{ startMs: 3000, endMs: 5000, lines: ["Look here"] }], shots, 0);
    expect(c!.box).toMatchObject({ coversFocus: false }); expect(c!.box.rect.y).toBeGreaterThan(CONTENT.y + CONTENT.height);
  });
  it("labels take the caption line when a scene has no voice", () => {
    const placed = placeLabels(0, scene({ labels: ["One short label", "Another one"] }), [], 0, []);
    expect(placed).toHaveLength(2); for (const l of placed) expect(l.box.rect.y).toBeGreaterThanOrEqual(LANE.y);
    expect(placed[1]!.box.fromFrame).toBeGreaterThanOrEqual(placed[0]!.box.toFrame);
  });
  it("labels never collide with captions and stay in bounds at full length", () => {
    const s = scene({ labels: ["W".repeat(80), "A short label", "Another one here"] });
    const captions = placeCaptions(0, [{ startMs: 0, endMs: 9000, lines: ["A caption that is quite a long line of text here", "and a second line that is also long"] }], [], 0);
    for (const l of placeLabels(0, s, [], 0, captions)) {
      const r = l.box.rect, c = captions[0]!.box.rect;
      expect(r.x >= SAFE && r.y >= SAFE && r.x + r.width <= WIDTH - SAFE && r.y + r.height <= HEIGHT - SAFE).toBe(true);
      expect(r.y + r.height <= c.y || r.y >= c.y + c.height).toBe(true);
    }
  });
});

describe("brand and text", () => {
  it("keeps text readable for light, dark and clashing brand colors", () => {
    for (const [primaryColor, backgroundColor, textColor] of [["#ffffff", "#ffffff", "#ffffff"], ["#000000", "#000000", "#111111"], ["#ffee00", "#fffef0", "#222222"], ["#4c7dff", "#4c7dff", "#4c7dff"], ["#808080", "#808080", "#808080"]] as const) {
      const t = themeFor({ primaryColor, backgroundColor, textColor, logoPath: null });
      expect(contrast(t.text, t.background)).toBeGreaterThanOrEqual(4.5); expect(contrast(t.muted, t.background)).toBeGreaterThanOrEqual(4.4);
      expect(contrast(t.accent, t.background)).toBeGreaterThanOrEqual(3); expect(contrast(t.onAccent, t.accent)).toBeGreaterThanOrEqual(4.5);
    }
    expect(themeFor(null).background).toBe("#0f1216");
  });
  it("fits the longest allowed opening line and call to action", () => {
    loadFonts();
    const ctx = createCanvas(WIDTH, HEIGHT).getContext("2d"), long = "Wonderfully ".repeat(10).trim();
    expect(fit(long, { weight: "Bold", sizes: [116, 100, 86, 74, 62], maxWidth: 1560, maxLines: 3 })).toMatchObject({ lines: expect.objectContaining({ length: 3 }) });
    const text = { opening: long, closing: long, callToAction: long, site: "a-very-long-subdomain-name.for-a-company.example", link: "" };
    for (const brand of [null, { primaryColor: "#ffee00", backgroundColor: "#ffffff", textColor: "#111111", logoPath: null }]) {
      const t = themeFor(brand);
      for (const draw of [drawOpening, drawEnding]) {
        draw(ctx, 90, t, text, null);
        // The background is a smooth gradient, so a hard step in the outer margin means text ran off the frame.
        const edge = [ctx.getImageData(0, 0, WIDTH, SAFE), ctx.getImageData(0, HEIGHT - SAFE, WIDTH, SAFE), ctx.getImageData(0, 0, SAFE, HEIGHT), ctx.getImageData(WIDTH - SAFE, 0, SAFE, HEIGHT)];
        for (const e of edge) for (let i = 4; i < e.data.length; i += 4) if ((i / 4) % e.width) expect(Math.abs(e.data[i + 1]! - e.data[i - 3]!)).toBeLessThan(12);
      }
    }
  });
  it("refuses characters the font can't draw instead of drawing boxes", () => {
    expect(() => assertDrawable("Scene", "Straße, naïve, Привет, Ωmega · 100% → ok ✓")).not.toThrow();
    expect(() => assertDrawable("Scene", "こんにちは")).toThrow(/can't draw/); expect(() => assertDrawable("Scene", "Go 🚀")).toThrow(/can't draw/);
  });
  it("draws a pointer only for recorded pointer events", () => {
    const at = (events: CompositionScene["events"]) => { const c = createCanvas(WIDTH, HEIGHT), x = c.getContext("2d"); drawPointer(x, events, 1000, WIDE); return c.data().some((b) => b !== 0); };
    expect(at([])).toBe(false);
    expect(at([{ type: "scroll", startMs: 0, scrollX: 0, scrollY: 9 }])).toBe(false);
    expect(at([{ type: "action", index: 0, kind: "click", startMs: 900, endMs: 1000, box: null, point: { x: 500, y: 500 } }])).toBe(true);
  });
  it("measures blank stretches from the picture", () => {
    const flat = Buffer.alloc(64 * 36, 200), busy = Buffer.from(Array.from({ length: 64 * 36 }, (_, i) => (i % 7) * 30));
    expect(longestBlank(Buffer.concat([busy, ...Array.from({ length: 8 }, () => flat), busy, flat]))).toBe(4);
  });
});

describe("music", () => {
  const rms = (a: Float32Array, fromMs: number, toMs: number) => { let n = 0, sum = 0; for (let i = Math.floor(fromMs * 96); i < toMs * 96; i++) { sum += a[i]! ** 2; n++; } return Math.sqrt(sum / n); };
  it("is the same every time, never clips, and drops to about an eighth under speech", () => {
    const a = composeMusic(12_000, 2000), b = composeMusic(12_000, 2000);
    expect(a.length).toBe(12 * 48_000 * 2); expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
    expect(a.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(1);
    const before = rms(a, 5000, 7000);
    duck(a, [[4000, 8000]], { open: 0.34, under: 0.12 });
    expect(rms(a, 5000, 7000) / before).toBeCloseTo(0.12, 3); expect(Math.abs(a.at(-1)!)).toBeLessThan(0.01);
  });
});

describe("still stretches", () => {
  const frame = (x: number) => { const f = new Uint8Array(320 * 180).fill(200); for (let i = 0; i < 40; i++) f[x + i * 320] = f[x + 1 + i * 320] = 20; return f; };
  it("finds where nothing new appears, and doesn't count a blinking cursor", () => {
    const s = new StillFinder();
    for (let i = 0; i < 10; i++) s.push(frame(5)); // still
    for (let i = 0; i < 10; i++) s.push(frame(10 + i * 3)); // moving
    for (let i = 0; i < 20; i++) s.push(frame(i % 10 < 5 ? 100 : 103)); // blinking
    expect(s.finish(4000)).toEqual([[0, 900], [2500, 4000]]);
  });
});
