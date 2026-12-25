import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS, fillFromSite } from "./fill";

const empty = { name: "", openingLine: "", closingLine: "", ...DEFAULT_COLORS };
const first = { name: "First Co", openingLine: "Meet First", closingLine: "Try First", primaryColor: "#3366CC", backgroundColor: "#0B0C0F", textColor: "#FFFFFF" };
const second = { name: "Second Co", openingLine: "Meet Second", closingLine: "Try Second", primaryColor: "#C5F14B", backgroundColor: "#090A0C", textColor: "#F4F4F1" };

describe("fillFromSite", () => {
  it("fills an empty new brand", () => expect(fillFromSite(empty, {}, first, true)).toEqual(first));
  it("replaces everything the last website filled", () => expect(fillFromSite(first, first, second, true)).toEqual(second));
  it("keeps what the person typed or picked", () => {
    const edited = { ...first, name: "Mine", primaryColor: "#FFD400" };
    expect(fillFromSite(edited, first, second, true)).toEqual({ ...edited, openingLine: "Meet Second", closingLine: "Try Second" });
  });
  it("never changes a saved brand's values", () => expect(fillFromSite(first, {}, second, false)).toEqual(first));
});
