import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { cameraAt, planShots, project, viewFor, WIDE } from "../src/compose/camera.ts";
import { buildCues, captionBox, toSrt, toVtt } from "../src/compose/captions.ts";
import { drawEnding, drawOpening, drawPointer, placeCaptions, placeLabels } from "../src/compose/draw.ts";
import { assertDrawable, fit, loadFonts } from "../src/compose/text.ts";
import { contrast, themeFor } from "../src/compose/theme.ts";
import { HEIGHT, SAFE, WIDTH, type CompositionScene, type Word } from "../src/compose/types.ts";
import { longestBlank } from "../src/render/qa.ts";

const scene = (over: Partial<CompositionScene> = {}): CompositionScene => ({ title: "S", file: "", trimStartMs: 0, footageMs: 10_000, speed: 1, footageFrames: 300, holdFrames: 0, frames: 300, focus: [], maxZoom: 1.8, labels: [], events: [], narration: null, words: null, ...over });
const region = (o: object = {}) => ({ startMs: 2000, endMs: 6000, x: 0.1, y: 0.1, width: 0.4, height: 0.3, highlight: false, ...o });
const speech = (text: string, each = 300): Word[] => text.split(" ").map((t, i) => ({ text: t, startMs: i * each, endMs: i * each + each - 40 }));

describe("captions", () => {
  const words = speech("Open Contacts to see everyone in one list, with their company and stage. Then choose a name, like Jordan Vale from Brightwater Studio, to see every detail behind the deal. Done. Next.");
  const cues = buildCues(words, 20_000);
  it("starts every cue at a real word, in order, without overlap, two lines at most", () => {
    const starts = new Set(words.map((w) => w.startMs));
    cues.forEach((c, i) => { expect(starts.has(c.startMs)).toBe(true); expect(c.lines.length).toBeLessThanOrEqual(2); expect(c.endMs).toBeGreaterThan(c.startMs); if (i) expect(c.startMs).toBeGreaterThanOrEqual(cues[i - 1]!.endMs); });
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
      expect(r.x).toBeGreaterThanOrEqual(-1); expect(r.x + r.width).toBeLessThanOrEqual(WIDTH + 1); expect(r.y + r.height).toBeLessThanOrEqual(HEIGHT + 1);
    }
    expect(viewFor({ x: 0, y: 0, width: 1, height: 1 }, 2.5)).toEqual(WIDE);
  });
  it("only moves for focus areas the user set, and moves smoothly", () => {
    expect(planShots(scene())).toEqual([]);
    const shots = planShots(scene({ focus: [region(), region({ startMs: 6400, endMs: 9000, x: 0.5, y: 0.5 })] }));
    expect(cameraAt(shots, 10)).toEqual(WIDE);
    let last = cameraAt(shots, 0);
    for (let f = 1; f < 300; f++) { const v = cameraAt(shots, f); expect(Math.abs(v.x - last.x)).toBeLessThan(0.06); expect(Math.abs(v.zoom - last.zoom)).toBeLessThan(0.1); last = v; }
    expect(cameraAt(shots, 299).zoom).toBe(1);
  });
  it("follows trim and speed", () => {
    const [s] = planShots(scene({ trimStartMs: 1000, speed: 1.25, footageMs: 9000, focus: [region({ startMs: 3500, endMs: 6000 })] }));
    expect(s).toMatchObject({ from: 60, to: 120 });
    expect(planShots(scene({ trimStartMs: 7000, focus: [region()] }))).toEqual([]);
  });
});

describe("text placement", () => {
  it("moves captions to the top when the focus area is at the bottom", () => {
    const shots = planShots(scene({ focus: [region({ startMs: 0, endMs: 10_000, x: 0.3, y: 0.75, height: 0.25 })] }));
    const [low] = placeCaptions(0, [{ startMs: 3000, endMs: 5000, lines: ["Look here"] }], shots, 0);
    expect(low!.box).toMatchObject({ coversFocus: false }); expect(low!.box.rect.y).toBe(SAFE);
    const [plain] = placeCaptions(0, [{ startMs: 3000, endMs: 5000, lines: ["Look here"] }], [], 0);
    expect(plain!.box.rect.y).toBeGreaterThan(HEIGHT / 2);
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
    const text = { opening: long, closing: long, callToAction: long, site: "a-very-long-subdomain-name.for-a-company.example" };
    for (const brand of [null, { primaryColor: "#ffee00", backgroundColor: "#ffffff", textColor: "#111111", logoPath: null }]) {
      const t = themeFor(brand);
      for (const draw of [drawOpening, drawEnding]) {
        draw(ctx, 90, t, text, null);
        // Nothing but background in the outer margin means nothing ran off the frame.
        const edge = [ctx.getImageData(0, 0, WIDTH, SAFE), ctx.getImageData(0, HEIGHT - SAFE, WIDTH, SAFE), ctx.getImageData(0, 0, SAFE, HEIGHT), ctx.getImageData(WIDTH - SAFE, 0, SAFE, HEIGHT)];
        for (const e of edge) expect(new Set(new Uint32Array(e.data.buffer)).size).toBe(1);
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
