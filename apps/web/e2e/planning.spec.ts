import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

/** Real web app, real workers and database. Only the app being read and the AI provider are fixtures. */
const root = fileURLToPath(new URL("../../../", import.meta.url)), APP = "http://127.0.0.1:4611";
process.loadEnvFile(`${root}.env`);
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(process.env.SUPABASE_URL ?? "")) throw new Error("These tests need the local Supabase stack.");
const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/planning-${name}.png`, fullPage: true });
const running: ChildProcess[] = [], workers: string[] = [];

async function run(script: string, ready: RegExp, env: Record<string, string> = {}) {
  const p = spawn(process.execPath, ["--import", "tsx", script], { cwd: root, env: { ...process.env, NODE_ENV: "test", BRAG_FIXTURE_ORIGIN: APP, ...env }, stdio: ["ignore", "pipe", "inherit"] });
  running.push(p);
  await new Promise<void>((ok, no) => {
    p.once("exit", (code) => no(new Error(`${script} stopped with ${code}`)));
    let seen = false;
    p.stdout!.on("data", (d) => { const text = String(d), id = /"worker":"([^"]+)"/.exec(text)?.[1]; if (id) workers.push(id); if (!seen && ready.test(text)) { seen = true; ok(); } });
  });
  return p;
}
const stop = (p: ChildProcess) => new Promise<void>((ok) => { if (p.exitCode !== null || p.signalCode) return ok(); p.once("exit", () => ok()); p.kill("SIGTERM"); });
async function stopAll() {
  await Promise.all(running.splice(0).map(stop));
  // Heartbeats count as online for 45 seconds. Remove ours so other tests see the truth.
  if (workers.length) await admin.from("workers").delete().in("id", workers.splice(0));
}
test.afterEach(stopAll);

async function newProject(page: Page, brief: object = {}) {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(`e2e-${randomUUID()}@brag.test`);
  await page.getByLabel("Password").fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.goto("/projects/new");
  await page.getByLabel("Your app's web address").fill("app.northline.com/home");
  await page.getByLabel("What should the video show?").fill("Create an invoice, send it, and see it marked as paid");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/map$/);
  const url = new URL(page.url()).pathname.replace(/\/map$/, ""), id = url.split("/").at(-1)!;
  if (Object.keys(brief).length) expect((await admin.from("project_briefs").update(brief).eq("project_id", id)).error).toBeNull();
  return { url, id };
}
const watch = (page: Page) => { const errors: string[] = []; page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); }); page.on("pageerror", (e) => errors.push(String(e))); return errors; };
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
const scene = (page: Page, n: number) => page.getByRole("listitem", { name: `Scene ${n}`, exact: true });
const save = (page: Page) => page.getByRole("button", { name: "Save outline" });

test("write, edit and approve an outline by hand, with no worker, provider or assessment", async ({ page, context }) => {
  const errors = watch(page), { url } = await newProject(page);
  await page.goto(`${url}/map`);
  await expect(page.getByText("This may take longer than usual")).toBeVisible();
  await shot(page, "map-empty");
  await page.goto(`${url}/storyboard`);
  await expect(page.getByText("Brag suggests ideas only from what it has seen")).toBeVisible();
  await shot(page, "start");
  await page.getByRole("button", { name: "Start with a five-scene outline" }).click();
  await expect(scene(page, 5)).toBeVisible();
  await expect(scene(page, 3).getByLabel("Step 2 of scene 3", { exact: true })).toHaveValue("Send it");

  // Mistakes are named where they are.
  await scene(page, 1).getByLabel("Title").fill("");
  await scene(page, 2).getByLabel("Start at").fill("https://evil.example/");
  await save(page).click();
  await expect(page.getByText("Give this scene a title")).toBeVisible();
  await expect(page.getByText("Start inside your app: https://app.northline.com.")).toBeVisible();
  await expect(scene(page, 1).getByLabel("Title")).toBeFocused();
  await scene(page, 1).getByLabel("Title").fill("Getting paid is slow");
  await scene(page, 2).getByLabel("Start at").fill("https://app.northline.com/invoices");

  await scene(page, 1).getByLabel("Narration").fill("You did the work. Now you're waiting to be paid, and you're not sure who has seen the invoice.");
  await expect(scene(page, 1).getByText(/6\.9 s spoken, 19 words/)).toBeVisible();
  await scene(page, 1).getByRole("button", { name: "Add step to scene 1" }).click();
  await expect(page.getByLabel("Step 2 of scene 1", { exact: true })).toBeFocused();
  await page.keyboard.type("Pause on the unpaid total");
  await scene(page, 1).getByRole("button", { name: "Add label to scene 1" }).click();
  await page.keyboard.type("Get paid sooner");
  await save(page).click();
  await expect(page.getByText("Saved as version 1")).toBeVisible();
  await expect(save(page)).toBeDisabled();

  // Structure: duplicate, move, remove, undo, add.
  await scene(page, 1).getByRole("button", { name: "Duplicate scene 1" }).click();
  await expect(scene(page, 2).getByLabel("Title")).toHaveValue("Getting paid is slow (copy)");
  await scene(page, 2).getByRole("button", { name: "Move down scene 2" }).click();
  await expect(scene(page, 3).getByLabel("Title")).toHaveValue("Getting paid is slow (copy)");
  await scene(page, 3).getByRole("button", { name: "Remove scene 3" }).click();
  await expect(scene(page, 6)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(scene(page, 3).getByLabel("Title")).toHaveValue("Getting paid is slow (copy)");
  await scene(page, 3).getByRole("button", { name: "Remove scene 3" }).click();
  await page.getByRole("button", { name: "Add scene" }).click();
  await scene(page, 6).getByLabel("Title").fill("Ask questions");
  await scene(page, 6).getByLabel("What this scene shows").fill("Where to get help");
  await page.getByLabel("Step 1 of scene 6", { exact: true }).fill("Open the help page");

  // Leaving asks first, and staying keeps the text.
  page.once("dialog", (d) => { expect(d.message()).toContain("aren't saved"); void d.dismiss(); });
  await page.getByRole("link", { name: "Projects" }).first().click();
  await expect(scene(page, 6).getByLabel("Title")).toHaveValue("Ask questions");
  await expect(page.getByRole("button", { name: /Approve version 1/ })).toBeDisabled();

  // Another tab saves first.
  const other = await context.newPage();
  await other.goto(`${url}/storyboard`);
  await scene(other, 5).getByLabel("Title").fill("Try it today");
  await save(other).click(); await expect(other.getByText("Saved as version 2")).toBeVisible();
  await save(page).click();
  await expect(page.getByText("Version 2 was saved while you were editing", { exact: true })).toBeVisible();
  await expect(scene(page, 6).getByLabel("Title")).toHaveValue("Ask questions");
  await expect(page.getByRole("button", { name: "Discard mine and show version 2" })).toBeVisible();
  await shot(page, "conflict");
  await page.getByRole("button", { name: "Save mine as the newest" }).click();
  await expect(page.getByText("Saved as version 3")).toBeVisible();
  await expect(scene(page, 6).getByLabel("Title")).toHaveValue("Ask questions");
  await other.close();

  // Approval needs a person to vouch for each result.
  await page.getByRole("button", { name: "Approve version 3" }).click();
  await expect(page.getByText("Confirm the result above first.")).toBeVisible();
  await page.getByRole("group", { name: "Confirm what your recording will show" }).getByRole("checkbox").check();
  await shot(page, "by-hand");
  await page.getByRole("button", { name: "Approve version 3" }).click();
  // Approving moves on to recording. Coming back to a finished step stays there.
  await expect(page).toHaveURL(/\/capture/);
  await page.goto(`${url}/storyboard`);
  await expect(page.getByText("Version 3 is approved")).toBeVisible();
  await expect(page.getByRole("link", { name: "Record your screen" })).toBeVisible();

  // History is readable, and restoring makes a new version.
  await page.getByRole("link", { name: "View version 2" }).click();
  await expect(page.getByText("You're looking at version 2")).toBeVisible();
  await expect(page.getByRole("heading", { name: "5. Try it today" })).toBeVisible();
  await shot(page, "history");
  await page.getByRole("button", { name: "Restore version 2" }).click();
  await expect(page.getByText("Version 4, saved by hand")).toBeVisible();
  await expect(scene(page, 5).getByLabel("Title")).toHaveValue("Try it today");
  await expect(page.getByRole("button", { name: "Approve version 4" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await fits(page); await shot(page, "by-hand-phone");
  expect(errors).toEqual([]);
});

test("read the fixture app, pick an idea, draft, rewrite a scene and approve", async ({ page }) => {
  test.setTimeout(150_000);
  const errors = watch(page), { url } = await newProject(page, { application_url: `${APP}/`, authorized_origins: [APP], primary_workflow: "", duration_seconds: 60, call_to_action: "Try Harbor today" });
  await run("fixtures/demo-app/main.ts", /Fixture app/, { PORT: "4611" });
  await run("workers/browser/src/main.ts", /worker online/);

  await page.goto(`${url}/map`);
  await page.getByRole("button", { name: "Read my app" }).click();
  await expect(page).toHaveURL(/\/storyboard$/, { timeout: 60_000 });
  await page.goto(`${url}/map`);
  await expect(page.getByRole("heading", { name: "What Brag saw" })).toBeVisible();
  await expect(page.getByText(/^6 pages/)).toBeVisible();
  await expect(page.getByText("Observed", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Inferred", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Tested", { exact: true })).toHaveCount(0);
  const image = page.getByRole("img", { name: /Screenshot of/ }).first();
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(800);
  for (const i of await page.getByRole("img", { name: /Screenshot of/ }).all()) await i.scrollIntoViewIfNeeded();
  await page.waitForLoadState("networkidle"); await shot(page, "map");
  await page.setViewportSize({ width: 390, height: 844 }); await fits(page); await shot(page, "map-phone"); await page.setViewportSize({ width: 1440, height: 900 });

  // A provider that isn't set up is named, and writing by hand stays open.
  const bare = await run("workers/ai/src/main.ts", /worker online/, { BRAG_LLM_PROVIDER: "", BRAG_LLM_MODEL: "" });
  await page.getByRole("link", { name: "Continue to the outline" }).click();
  await expect(page.getByText("This part of Brag isn't available right now.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Suggest ideas" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Start with a five-scene outline" })).toBeEnabled();
  await shot(page, "blocked");
  await stop(bare); await admin.from("workers").delete().eq("id", workers.pop()!);

  await run("workers/ai/src/main.ts", /worker online/, { BRAG_LLM_PROVIDER: "fixture", BRAG_LLM_MODEL: "fixture" });
  await page.reload();
  // With a worker online, the first draft is written without a click.
  await expect(page.getByText("Version 1, drafted by AI")).toBeVisible({ timeout: 30_000 });
  await page.getByText("Ideas from your app").click();
  await page.getByRole("button", { name: "Suggest ideas" }).click();
  await expect(page.getByText("These ideas come from Brag's built-in fixture")).toBeVisible({ timeout: 30_000 });
  await shot(page, "ideas");
  await shot(page, "ideas-chosen");
  await page.getByRole("button", { name: /^Draft the outline from A first look/ }).click();
  await expect(page.getByText("Version 2, drafted by AI")).toBeVisible({ timeout: 30_000 });
  await expect(scene(page, 5).getByLabel("Narration")).toHaveValue(/Try Harbor today/);
  await shot(page, "draft");
  expect(await page.content()).not.toContain("evil.example");

  const kept = await scene(page, 1).getByLabel("Narration").inputValue();
  await scene(page, 2).getByText("Rewrite this scene with AI").click();
  await scene(page, 2).getByLabel("What should change?").fill("Slow down on the list.");
  await scene(page, 2).getByRole("button", { name: "Rewrite scene 2" }).click();
  await expect(scene(page, 2).getByLabel("Narration")).toHaveValue("Fixture rewrite. Slow down on the list.", { timeout: 30_000 });
  await expect(page.getByText("Version 3 is ready.")).toBeVisible();
  await expect(scene(page, 1).getByLabel("Narration")).toHaveValue(kept);

  // Typing while the AI writes never loses the typed text.
  await scene(page, 3).getByText("Rewrite this scene with AI").click();
  await scene(page, 3).getByRole("button", { name: "Rewrite scene 3" }).click();
  await scene(page, 1).getByLabel("Narration").fill("My own opening line.");
  await expect(page.getByText("Version 4 was saved while you were editing", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(scene(page, 1).getByLabel("Narration")).toHaveValue("My own opening line.");
  await page.getByRole("button", { name: "Discard mine and show version 4" }).click();
  await expect(scene(page, 1).getByLabel("Narration")).toHaveValue(kept);

  // Feedback on the whole script, all in one box.
  await page.getByLabel("Message to Brag").fill("Where did it start?");
  await page.getByRole("button", { name: "Send" , exact: true }).click();
  await expect(scene(page, 1).getByLabel("Narration")).toHaveValue("Where did it start?", { timeout: 30_000 });
  await expect(page.getByRole("list", { name: "Conversation" })).toContainText("I made that change to the first scene.");
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible();
  await scene(page, 1).getByLabel("Narration").fill(kept);
  await save(page).click(); await expect(page.getByText("Saved as version 6")).toBeVisible();

  // A scene nothing backs is flagged until its wording changes.
  await page.getByRole("button", { name: "Add scene" }).click();
  await scene(page, 6).getByLabel("Title").fill("Exports");
  await scene(page, 6).getByLabel("What this scene shows").fill("Export the list");
  await page.getByLabel("Step 1 of scene 6", { exact: true }).fill("Open the export menu");
  await save(page).click(); await expect(page.getByText("Saved as version 7")).toBeVisible();
  await scene(page, 6).getByText("Rewrite this scene with AI").click();
  await scene(page, 6).getByRole("button", { name: "Rewrite scene 6" }).click();
  const flag = scene(page, 6).getByText("Nothing Brag saw backs this scene.");
  await expect(flag).toBeVisible({ timeout: 30_000 }); await shot(page, "flag");
  await scene(page, 6).getByLabel("Narration").fill("Take the list with you.");
  await expect(flag).toBeHidden();
  await save(page).click(); await expect(page.getByText("Saved as version 9")).toBeVisible();

  await page.getByRole("group", { name: "Confirm what your recording will show" }).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Approve version 9" }).click();
  await expect(page).toHaveURL(/\/capture/);
  await page.goto(`${url}/storyboard`);
  await expect(page.getByText("Version 9 is approved")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 }); await fits(page); await shot(page, "draft-phone");

  // Choosing every idea makes one video for each, with its own script.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByText("Ideas from your app").click();
  await page.getByRole("button", { name: "Choose all 2" }).click();
  await page.getByRole("button", { name: "Make 2 videos" }).click();
  await shot(page, "two-videos");
  await page.getByRole("link", { name: "Video 2" }).click();
  await expect(page.getByText("Version 1, drafted by AI")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Outline & Script" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("an app behind a login leads to writing by hand", async ({ page }) => {
  test.setTimeout(90_000);
  const { url } = await newProject(page, { application_url: `${APP}/login`, authorized_origins: [APP] });
  const server = (await import("node:http")).createServer((_, res) => { res.setHeader("content-type", "text/html"); res.end(`<title>Sign in</title><h1>Sign in</h1><form><label>Email<input type="email"></label><label>Password<input type="password"></label><button>Sign in</button></form>`); });
  await new Promise<void>((ok) => server.listen(4611, "127.0.0.1", ok));
  try {
    await run("workers/browser/src/main.ts", /worker online/);
    await page.goto(`${url}/map`);
    await page.getByRole("button", { name: "Read my app" }).click();
    await expect(page.getByText("Your app needs a login")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole("region", { name: "Reading your app" }).getByText("Blocked", { exact: true })).toBeVisible();
    await shot(page, "login-wall");
    await page.getByRole("link", { name: "Write the outline yourself" }).click();
    await expect(page.getByRole("button", { name: "Start with a five-scene outline" })).toBeVisible();
  } finally { server.closeAllConnections(); server.close(); }
});
