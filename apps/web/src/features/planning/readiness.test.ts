import { describe, expect, it } from "vitest";
import { DestinationError, type PublicResponse } from "@brag/security";
import { checkReadiness, fromReading, homeLinks, judge, type SeenPage } from "./readiness";

const words = "Track every invoice and see who owes you money. ".repeat(10);
const page = (over: Partial<SeenPage> = {}): SeenPage => ({ path: "/", status: 200, title: "Ledger", text: words, ...over });
const html = (body: string, title = "Ledger") => `<html><head><title>${title}</title></head><body>${body}</body></html>`;
const site = (pages: Record<string, [number, string]>) => {
  const opened: string[] = [];
  const get = async (url: string): Promise<PublicResponse> => {
    opened.push(new URL(url).pathname);
    const [status, body] = pages[new URL(url).pathname] ?? [404, "Not found"];
    return { url, status, type: "text/html", body: new TextEncoder().encode(body) };
  };
  return { get, opened };
};

describe("judge", () => {
  it("passes a filled-in page", () => expect(judge([page()], "app")).toEqual({ verdict: "ready", reasons: [] }));
  it.each([
    ["Lorem ipsum dolor sit amet", "lorem ipsum"],
    ["Pricing: coming soon", "coming soon"],
    ["Your headline here", "placeholder"],
    ["Application error: a client-side exception has occurred", "shows an error"],
    ["Get started by editing app/page.tsx", "starter template"],
  ])("warns about %s", (text, said) => {
    const r = judge([page({ text: `${words} ${text}` })], "app");
    expect(r.verdict).toBe("issues");
    expect(r.reasons.join(" ")).toContain(said);
  });
  it("warns when the home page is an error", () => expect(judge([page({ status: 500 })], "app").verdict).toBe("issues"));
  it("doesn't judge an app that turns it away", () => {
    expect(judge([page({ status: 403 })], "app").verdict).toBe("unknown");
    expect(judge([page({ title: "Vercel Security Checkpoint" })], "app").verdict).toBe("unknown");
  });
  it("doesn't call a browser-drawn page empty", () => {
    expect(judge([page({ text: "", scripted: true })], "app").verdict).toBe("unknown");
    expect(judge([page({ text: "" })], "app").verdict).toBe("issues");
  });
  it("doesn't call a sign-in page empty", () => expect(judge([page({ text: "Sign in", signIn: true })], "app").verdict).toBe("unknown"));
  it("is lighter for an overview video", () => {
    expect(judge([page({ text: "Short", title: "Create Next App" })], "overview").verdict).toBe("ready");
    expect(judge([page({ text: "Lorem ipsum" })], "overview").verdict).toBe("issues");
  });
});

describe("homeLinks", () => {
  it("keeps only safe same-site pages", () => {
    const found = homeLinks(html(`<a href="/pricing">P</a><a href="/logout">L</a><a href="/account/delete">D</a><a href="/a.pdf">F</a>
      <a href="/x?token=1">T</a><a href="https://other.example/y">O</a><a href="#top">H</a><a href="/">home</a><a class="n" href="/about">A</a>`), "https://app.example/");
    expect(found).toEqual(["https://app.example/pricing", "https://app.example/about"]);
  });
});

describe("checkReadiness", () => {
  const home = html(`<p>${words}</p><a href="/pricing">Pricing</a><a href="/logout">Sign out</a>`);
  it("reports a broken link", async () => {
    const s = site({ "/": [200, home] });
    const r = await checkReadiness("https://app.example/", "app", s.get);
    expect(r).toEqual({ verdict: "issues", reasons: ["A link on your home page is broken: /pricing (error 404)."] });
    expect(s.opened).not.toContain("/logout");
  });
  it("opens only the home page for an overview", async () => {
    const s = site({ "/": [200, home] });
    expect((await checkReadiness("https://app.example/", "overview", s.get)).verdict).toBe("ready");
    expect(s.opened).toEqual(["/"]);
  });
  it("warns when nothing answers, and stays quiet about an address it won't open", async () => {
    expect((await checkReadiness("https://app.example/", "app", async () => { throw new Error("timeout"); })).verdict).toBe("issues");
    expect((await checkReadiness("https://app.example/", "app", async () => { throw new DestinationError("destination_not_allowed", "Private address."); })).verdict).toBe("unknown");
  });
});

describe("fromReading", () => {
  const observation = (heading: string) => ({ headings: [heading], navigation: [], controls: [], inputs: [], outputs: [], emptyStates: [], errors: [], prerequisites: [] });
  it("judges the pages the browser drew, home page first, without calling them empty", () => {
    const rows = [{ url: "https://app.example/b", title: "B", observation: observation("Reports coming soon") }, { url: "https://app.example/", title: "Ledger", observation: observation("Invoices") }];
    const pages = fromReading(rows, "https://app.example/");
    expect(pages.map((p) => p.path)).toEqual(["/", "/b"]);
    expect(judge(pages.slice(0, 1), "app").verdict).toBe("ready");
    expect(judge(pages, "app").reasons).toEqual(['/b says "coming soon".']);
  });
});
