import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDemoApp } from "@brag/demo-app";
import { elementFacts, openSession, resolveOne, type BrowserSession } from "./index.ts";

let app: Awaited<ReturnType<typeof startDemoApp>>, s: BrowserSession;
beforeAll(async () => {
  app = await startDemoApp(); process.env.BRAG_FIXTURE_ORIGIN = app.origin;
  s = await openSession({ policy: { allowedOrigins: [app.origin], dependencyOrigins: [] }, allowWrites: () => false });
});
afterAll(async () => { await s?.close(); await app.close(); delete process.env.BRAG_FIXTURE_ORIGIN; });

describe("browser session against the fixture app", () => {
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
