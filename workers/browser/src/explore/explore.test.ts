import { describe, expect, it } from "vitest";
import { browserReady } from "../ready.ts";
import { parseAria } from "./aria.ts";
import { cleanUrl, decideLink, pageShape } from "./links.ts";

describe("links", () => {
  const o = "https://app.acme.com";
  it.each([["Partner", "https://evil.example/x", "outside"], ["Log out", `${o}/session`, "may_change_data"], ["Go", `${o}/items/3/delete`, "may_change_data"], ["", `${o}/logout`, "may_change_data"],
    ["Report", `${o}/q3.pdf`, "file"], ["Mail", "mailto:a@b.co", "unsupported"], ["x", "javascript:alert(1)", "unsupported"]])("skips %s %s", (l, h, reason) => expect(decideLink(l, h, [o])).toMatchObject({ follow: false, reason }));
  it("opens forms and ordinary pages", () => {
    for (const [l, h] of [["New contact", "/contacts/new"], ["Contacts", "/contacts"], ["Create invoice", "/invoices/create"]] as const) expect(decideLink(l, o + h, [o])).toMatchObject({ follow: true });
  });
  it("drops fragments and credentials, and groups record pages", () => {
    expect(cleanUrl(`${o}/a?tab=2&access_token=abc#x`)).toBe(`${o}/a?tab=2`);
    expect(pageShape(`${o}/c/12`)).toBe(pageShape(`${o}/c/99?x=1`)); expect(pageShape(`${o}/contacts`)).not.toBe(pageShape(`${o}/team`));
  });
});
it("reads accessible names exactly, including awkward ones", () => {
  const n = parseAria(`- navigation "Main":\n  - link "Home":\n    - /url: /\n- 'button "a: \\"b\\" ''c''"'\n- button "x" [disabled] [pressed]\n- status: "k: v"\n- heading "T" [level=1]\n- button:\n  - img`);
  expect(n.map((x) => [x.role, x.name, x.disabled, x.text])).toEqual([["navigation", "Main", false, ""], ["link", "Home", false, ""], ["button", `a: "b" 'c'`, false, ""], ["button", "x", true, ""],
    ["status", "", false, "k: v"], ["heading", "T", false, ""], ["button", "", false, ""], ["img", "", false, ""]]);
  expect(n[1]!.within).toEqual(["navigation"]);
});
it("reports a missing browser instead of claiming to be ready", async () => {
  expect(await browserReady(async () => { throw new Error("Executable doesn't exist"); })).toBe(false);
});
