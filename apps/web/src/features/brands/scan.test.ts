import { describe, expect, it } from "vitest";
import { clip, companiesInLinks, homePage, readPage, scanSite, websiteFromEmail, type Fetcher } from "./scan.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
const site = (pages: Record<string, string | Uint8Array>): Fetcher => async (url) => {
  const body = pages[url];
  return { url, status: body === undefined ? 404 : 200, type: "", body: typeof body === "string" ? enc(body) : body ?? enc("") };
};
const HOME = `<html><head><title>Northwind Studio | We build tools</title>
<meta name="description" content="Northwind builds small tools for busy teams. More text.">
<meta name="theme-color" content="#12ab90"><link rel="apple-touch-icon" href="/icon.png"></head>
<body><script type="module" src="/app.js"></script></body></html>`;

describe("brand suggestions", () => {
  it("uses a company email domain and skips personal mailboxes", () => {
    expect(websiteFromEmail("ana@Northwind.dev")).toBe("northwind.dev");
    expect(websiteFromEmail("ana@gmail.com")).toBeNull();
    expect(homePage("northwind.dev/about")).toBe("https://northwind.dev/");
    expect(homePage("not a site")).toBeNull();
  });
  it("reads name, lines, colour and logo from the page", () => {
    const f = readPage(HOME, "https://northwind.dev/");
    expect(f.name).toBe("Northwind Studio");
    expect(f.openingLines).toEqual(["Meet Northwind Studio", "We build tools", "Northwind builds small tools for busy teams"]);
    expect(f.closingLines[0]).toBe("See more at northwind.dev");
    expect(f.accent).toBe("#12AB90");
    expect(f.logos[0]).toBe("https://northwind.dev/icon.png");
  });
  it("ignores a theme colour that is only the page colour", () => {
    for (const c of ["#090A0C", "#FAFAFA"]) expect(readPage(`<meta name="theme-color" content="${c}">`, "https://northwind.dev/").accent).toBeNull();
  });
  it("keeps lines within the limit at a word or clause", () => {
    expect(clip("one two three four", 9)).toBe("one two");
    expect(clip("x".repeat(10) + " " + "y".repeat(200), 120).length).toBeLessThanOrEqual(120);
  });
  it("finds a portfolio kept in the site's script, in market order", async () => {
    const js = `const a=[{name:"Acme",slug:"acme",website:"https://acme.dev",marketRank:2},{name:"Bolt",website:"https://bolt.dev",marketRank:1},` +
      `{name:"Cove",website:"https://www.cove.dev"},{name:"Self",website:"https://northwind.dev"},{name:"Gh",website:"https://github.com/x"}]`;
    const scan = await scanSite("https://northwind.dev/", site({ "https://northwind.dev/": HOME, "https://northwind.dev/icon.png": PNG, "https://northwind.dev/app.js": js }));
    expect(scan.brand.logo?.dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(scan.portfolio.map((c) => c.name)).toEqual(["Bolt", "Acme", "Cove"]);
  });
  it("finds a portfolio listed as links", () => {
    const html = `<a href="https://acme.dev"><img alt="Acme logo" src="a.png"></a><a href="https://www.bolt.dev/x">Visit site</a><a href="https://linkedin.com/in/x">Me</a>`;
    expect(companiesInLinks(html, "https://northwind.dev/")).toEqual([
      { name: "Acme", website: "https://acme.dev/" }, { name: "Bolt", website: "https://www.bolt.dev/" }]);
  });
  it("shows no portfolio for an ordinary site", async () => {
    const scan = await scanSite("https://northwind.dev/", site({ "https://northwind.dev/": HOME }));
    expect(scan.portfolio).toEqual([]);
    expect(scan.brand.logo).toBeNull();
  });
});
