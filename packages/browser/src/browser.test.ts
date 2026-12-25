import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDemoApp } from "@brag/demo-app";
import { browserEnv, checkBrowserEnv, elementFacts, openSession, resolveOne, type BrowserSession } from "./index.ts";

let app: Awaited<ReturnType<typeof startDemoApp>>, s: BrowserSession;
beforeAll(async () => {
  app = await startDemoApp(); process.env.BRAG_FIXTURE_ORIGIN = app.origin;
  process.env.BRAG_TEST_SECRET = "sentinel-secret";
  s = await openSession({ policy: { allowedOrigins: [app.origin], dependencyOrigins: [] }, allowWrites: () => false });
});
afterAll(async () => { await s?.close(); await app.close(); delete process.env.BRAG_FIXTURE_ORIGIN; delete process.env.BRAG_TEST_SECRET; });

describe("browser session against the fixture app", () => {
  it("passes on only what Chromium needs from the environment", () => {
    expect(browserEnv({ PATH: "/bin", HOME: "/home/x", SUPABASE_SECRET_KEY: "s", ELEVENLABS_API_KEY: "e", ANTHROPIC_API_KEY: "a" })).toEqual({ PATH: "/bin", HOME: "/home/x" });
  });
  it.runIf(process.platform === "linux")("starts Chromium without the worker's secrets, and can tell", async () => {
    const r = await checkBrowserEnv({ BRAG_TEST_SECRET: "sentinel-secret", PATH: process.env.PATH });
    expect(r.processes).toBeGreaterThan(0);
    expect(r.leaked).toEqual([]);
    expect(r.names).not.toContain("BRAG_TEST_SECRET");
    // A value Chromium does hold is reported by name, so a clean result means something.
    expect((await checkBrowserEnv({ FAKE_TOKEN: process.env.PATH })).leaked).toEqual(["FAKE_TOKEN"]);
  });
  it("loads the authorized app and refuses to pick among matches", async () => {
    await s.page.goto(`${app.origin}/team`);
    await expect(resolveOne(s.page, { by: "role", role: "button", name: "Details", exact: true })).rejects.toMatchObject({ code: "locator_ambiguous" });
    expect(await (await resolveOne(s.page, { by: "role", role: "button", name: "Details", exact: true, nth: 1 })).isVisible()).toBe(true);
    await expect(resolveOne(s.page, { by: "text", text: "Nope", exact: true }, 300)).rejects.toMatchObject({ code: "locator_not_found" });
  });
  it("blocks leaving the origin, popups and unauthorized writes at the network layer", async () => {
    await s.page.goto(`${app.origin}/team`);
    await s.page.getByRole("link", { name: "Partner site" }).click();
    await s.page.goto(`${app.origin}/team`);
    await s.page.getByRole("link", { name: "Open in new window" }).click();
    await expect.poll(() => s.blocked.map((b) => b.reason)).toEqual(expect.arrayContaining(["navigation outside the authorized origins", "popup"]));
    await s.page.goto(`${app.origin}/contacts`);
    const del = await resolveOne(s.page, { by: "role", role: "button", name: "Delete all contacts", exact: true });
    expect(await elementFacts(del)).toMatchObject({ accessibleName: "Delete all contacts", isSubmit: true });
    await del.click();
    await expect.poll(() => s.blocked.some((b) => b.reason.startsWith("write"))).toBe(true);
    expect(app.writes).toEqual([]);
  });
});
