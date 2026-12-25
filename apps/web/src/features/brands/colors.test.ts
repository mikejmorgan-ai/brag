import { describe, expect, it } from "vitest";
import { cssColor, siteColors } from "./colors.ts";
import { brandSite, suggestBrand, type Fetcher } from "./scan.ts";

const DARK = `:root{--background: 0 0% 100%;--foreground: 0 0% 9%;--primary: 221 83% 53%}
.dark{--background: 0 0% 7%;--foreground: 0 0% 98%}
.dark{--background: 220 14% 4%;--foreground: 60 10% 95%;--primary: 76 86% 62%;--accent: 220 9% 13%}`;

describe("colors from a website", () => {
  it("reads the ways CSS writes a color", () => {
    expect(cssColor("#fc0")).toBe("#FFCC00");
    expect(cssColor("rgb(255 204 0 / 50%)")).toBe("#FFCC00");
    expect(cssColor("hsl(0, 100%, 50%)")).toBe("#FF0000");
    expect(cssColor("76 86% 62%")).toBe("#C5F14B");
    expect(cssColor("oklch(62.8% 0.2577 29.23)")).toBe("#FF0000");
    expect(cssColor("12px 4px 2px")).toBeNull();
  });
  it("follows a page that is set to dark, with later rules winning", () => {
    expect(siteColors('<html class="dark">', [DARK])).toMatchObject({ accent: "#C5F14B", background: "#090A0C", text: "#F4F4F1" });
    expect(siteColors("<html>", [DARK])).toMatchObject({ accent: "#2463EB", background: "#FFFFFF" });
  });
  it("leaves out a visitor's dark-mode rules, gray accents and unreadable pairs", () => {
    const css = `:root{--primary:#222;--accent:var(--brand-yellow);--brand-yellow:#ffcc00;--background:#fff;--foreground:#111}
@media (prefers-color-scheme: dark){:root{--background:#000;--foreground:#eee}}`;
    expect(siteColors("<html>", [css])).toMatchObject({ accent: "#FFCC00", background: "#FFFFFF", text: "#111111" });
    expect(siteColors("<html>", [":root{--background:#fff;--foreground:#eee}"])).toMatchObject({ accent: null, background: null, text: null });
  });
  it("treats an app address as the company's site", () => {
    expect(brandSite("https://app.rank.example/login")).toBe("rank.example");
    expect(brandSite("www.rank.example")).toBe("rank.example");
    expect(brandSite("app.example")).toBe("app.example");
  });
  it("suggests them from the site's own stylesheet", async () => {
    const pages: Record<string, string> = {
      "https://rank.example/": '<html class="dark"><head><title>Rank</title><meta name="theme-color" content="#090a0c"><link rel="stylesheet" href="./app.css"><link rel="stylesheet" href="https://other.test/x.css"></head></html>',
      "https://rank.example/app.css": DARK,
    };
    const asked: string[] = [];
    const fetch: Fetcher = async (url) => { asked.push(url); return { url, status: pages[url] ? 200 : 404, type: "", body: new TextEncoder().encode(pages[url] ?? "") }; };
    const { brand } = await suggestBrand("https://rank.example/", fetch);
    expect(brand).toMatchObject({ accent: "#C5F14B", background: "#090A0C", text: "#F4F4F1" });
    expect(asked).not.toContain("https://other.test/x.css");
  });
});

describe("colors to approve", () => {
  it("offers exact values with their roles, and fonts, and says when the accent is named", () => {
    const r = siteColors('<html class="dark">', [DARK + `:root{--card:#111316;--v-outd:25 75% 62%}body{font-family:"Space Grotesk",system-ui}`]);
    expect(r.certain).toBe(true);
    expect(r.candidates.slice(0, 4)).toEqual([{ hex: "#C5F14B", role: "Accent" }, { hex: "#090A0C", role: "Background" }, { hex: "#111316", role: "Surface" }, { hex: "#F4F4F1", role: "Text" }]);
    expect(r.candidates.map((c) => c.role)).toContain("Also used");
    expect(r.fonts).toEqual(["Space Grotesk"]);
  });
  it("takes a button color over a big page fill, and calls it a guess", () => {
    const r = siteColors("<html>", ["body{background-color:#0044ff}.btn{background:#ffcc00}.btn:hover{color:#ffcc00}"]);
    expect(r).toMatchObject({ accent: "#FFCC00", certain: false });
  });
});
