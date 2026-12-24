import { describe, expect, it } from "vitest";
import { checkFraming, dragArea, fitArea } from "./framing";

const area = { startMs: 0, endMs: 2000, x: 0.1, y: 0.1, width: 0.5, height: 0.5, highlight: false };
describe("framing input", () => {
  it("keeps areas inside the picture and big enough, whatever is typed", () => {
    for (const a of [{ x: 0.9, y: 0.9, width: 0.5, height: 0.5 }, { x: -3, y: 9, width: 0, height: 40 }, { x: NaN, y: NaN, width: NaN, height: NaN }]) {
      const f = fitArea(a);
      expect(f.width).toBeGreaterThanOrEqual(0.2); expect(f.x).toBeGreaterThanOrEqual(0); expect(f.x + f.width).toBeLessThanOrEqual(1.001); expect(f.y + f.height).toBeLessThanOrEqual(1.001);
    }
  });
  it("draws in any direction, growing small drags to a usable size", () => {
    expect(dragArea({ x: 0.8, y: 0.8 }, { x: 0.3, y: 0.4 })).toEqual({ x: 0.3, y: 0.4, width: 0.5, height: 0.4 });
    expect(dragArea({ x: 0.5, y: 0.5 }, { x: 0.49, y: 0.51 })).toEqual({ x: 0.3, y: 0.5, width: 0.2, height: 0.2 });
  });
  it("checks trims and times against the real recording", () => {
    const f = { trimStartMs: 0, trimEndMs: null, focus: [area] };
    expect(checkFraming(f, 8000).ok).toBe(true);
    expect(checkFraming({ ...f, trimEndMs: 8000 }, 8000)).toMatchObject({ ok: true, framing: { trimEndMs: null } });
    for (const bad of [{ ...f, trimStartMs: 7500 }, { ...f, trimEndMs: 9000 }, { ...f, trimStartMs: -1 }, { ...f, focus: [{ ...area, endMs: 300 }] }, { ...f, focus: [{ ...area, startMs: 7000, endMs: 9000 }] }, { ...f, focus: [{ ...area, x: 0.8 }] }, "x"]) expect(checkFraming(bad, 8000).ok).toBe(false);
  });
});
