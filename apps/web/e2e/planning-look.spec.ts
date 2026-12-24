import { spawn, type ChildProcess } from "node:child_process";
import { expect, test } from "@playwright/test";
import { startDemoApp } from "@brag/demo-app";
import { forgetWorkers, newProject, shot, signUp, watchConsole } from "./planning-helpers.ts";

/**
 * The real browser worker reads the fixture app. Only non-production processes accept the fixture's local
 * address, so this test runs its own `next dev` instead of the production build the other tests use.
 */
const port = Number(process.env.PORT ?? 3000) + 1, base = `http://localhost:${port}`, root = new URL("../../..", import.meta.url).pathname;
let app: Awaited<ReturnType<typeof startDemoApp>>; const children: ChildProcess[] = [];
const run = (command: string, args: string[], cwd: string) => { const c = spawn(command, args, { cwd, detached: true, stdio: process.env.DEBUG_E2E ? "inherit" : "ignore", env: { ...process.env, NODE_ENV: "development", BRAG_FIXTURE_ORIGIN: app.origin } }); children.push(c); };

test.setTimeout(180_000);
test.beforeAll(async () => {
  test.setTimeout(120_000);
  await forgetWorkers(); app = await startDemoApp();
  run("npx", ["next", "dev", "-p", String(port)], `${root}apps/web`);
  run(process.execPath, ["--import", "tsx", "workers/browser/src/main.ts"], root);
  await expect.poll(() => fetch(`${base}/api/health`).then((r) => r.ok, () => false), { timeout: 90_000 }).toBe(true);
});
test.afterAll(async () => { for (const c of children) try { process.kill(-c.pid!, "SIGTERM"); } catch { /* Already gone. */ } await app.close(); await forgetWorkers(); });

test("looks at an app, shows what it saw with sources, and starts a script from it", async ({ page }) => {
  const errors = watchConsole(page);
  await signUp(page, base);
  const project = await newProject(page, { address: `${app.origin}/`, workflow: "", cta: "Try Harbor" }, base);
  await page.goto(`${project}/map`);
  await expect(page.getByText("Brag can't look at apps right now.")).toHaveCount(0); await shot(page, "map-ready");
  await page.getByRole("button", { name: "Look at my app" }).click();
  await expect(page.getByRole("region", { name: "Looking at your app" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What Brag saw" })).toBeVisible({ timeout: 90_000 });

  const contacts = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Contacts · Harbor" }) });
  await expect(contacts.getByText("There is a page headed “Contacts”.")).toBeVisible(); await expect(contacts.getByText("Observed").first()).toBeVisible();
  const picture = contacts.getByRole("img"); await picture.scrollIntoViewIfNeeded();
  await expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1920);
  await expect(page.getByText("Tested", { exact: true })).toHaveCount(0); expect(app.writes).toEqual([]);
  await page.evaluate(() => document.querySelectorAll("img").forEach((i) => { i.loading = "eager"; })); await page.waitForLoadState("networkidle"); await shot(page, "map");

  await page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Add contact", exact: true }) }).getByRole("button", { name: "Start a script from this" }).click();
  await expect(page).toHaveURL(/\/storyboard$/, { timeout: 30_000 });
  const third = page.getByRole("region", { name: "Scene 3", exact: true });
  await expect(third.getByRole("textbox", { name: "Step 1", exact: true })).toHaveValue("Fill in “Full name” (required)");
  await third.getByText("More about this scene").click(); await expect(third.getByText("Observed").first()).toBeVisible(); await shot(page, "from-map");
  expect(errors).toEqual([]);
});
