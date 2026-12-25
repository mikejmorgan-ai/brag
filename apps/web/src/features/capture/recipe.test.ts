import { describe, expect, it } from "vitest";
import { formatRecipe, parseRecipe } from "./recipe.ts";

const text = `go to https://demo.example.com/contacts/new
fill "Full name" with "Jordan Vale"
choose "Proposal" in "Stage"
click button "Add contact"
expect "Contact added"`;

describe("typed steps", () => {
  it("turns each line into one action and reads them back unchanged", () => {
    const r = parseRecipe(text);
    if (!r.ok) throw new Error(r.problem);
    expect(r.actions.map((a) => a.kind)).toEqual(["navigate", "fill", "select", "click"]);
    expect(formatRecipe({ mode: "automated", actions: r.actions, completion: r.completion })).toBe(text);
  });
  it("names the line it can't understand, and requires an expected result", () => {
    expect(parseRecipe('click button "Save"\nplease delete everything')).toMatchObject({ ok: false, problem: expect.stringContaining("Line 2") });
    expect(parseRecipe('click button "Save"')).toMatchObject({ ok: false, problem: expect.stringContaining("expect") });
    expect(parseRecipe('go to javascript:alert(1)\nexpect "x"')).toMatchObject({ ok: false });
  });
});
