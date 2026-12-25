import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

/**
 * Brag signs in to an app, performs approved steps, records them and renders the video, through the real pages,
 * queue, database and workers. FIXTURES: the app being shown and the voice. Nothing records the screen but Brag.
 */
const root = join(import.meta.dirname, "../../.."), APP = "http://127.0.0.1:4612";
process.loadEnvFile(join(root, ".env"));
const url = process.env.SUPABASE_URL ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) throw new Error("These tests need the local Supabase stack.");
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY!, options);
const running: ChildProcess[] = [], workers: string[] = [];
async function run(script: string, ready: RegExp, env: Record<string, string>) {
  const p = spawn(process.execPath, ["--import", "tsx", script], { cwd: root, env: { ...process.env, NODE_ENV: "test", BRAG_FIXTURE_ORIGIN: APP, ...env }, stdio: ["ignore", "pipe", "inherit"] });
  running.push(p);
  await new Promise<void>((ok, no) => {
    p.once("exit", (code) => no(new Error(`${script} stopped with ${code}`)));
    p.stdout!.on("data", (d) => { const text = String(d), id = /"worker":"([^"]+)"/.exec(text)?.[1]; if (id && !workers.includes(id)) workers.push(id); if (ready.test(text)) ok(); });
  });
}
test.afterAll(async () => {
  await Promise.all(running.map((p) => new Promise<void>((ok) => { if (p.exitCode !== null || p.signalCode) return ok(); p.once("exit", () => ok()); p.kill("SIGTERM"); })));
  if (workers.length) await admin.from("workers").delete().in("id", workers);
});

test("Brag records the app itself and the footage becomes the video", async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const demo = { email: "demo@harbor.example", password: `demo-${randomUUID()}` };
  await run("fixtures/demo-app/main.ts", /Fixture app/, { PORT: "4612", DEMO_EMAIL: demo.email, DEMO_PASSWORD: demo.password });
  await run("workers/browser/src/main.ts", /worker online/, {});
  await run("workers/media/src/main.ts", /worker online/, { BRAG_FIXTURE_TTS: "1" });

  const email = `e2e-${randomUUID()}@brag.test`, password = `pw-${randomUUID()}`;
  // Automatic recording is for invited accounts.
  expect((await admin.rpc("invite_account", { p_email: email })).error).toBeNull();
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.goto("/projects/new");
  await page.getByLabel("Your app's web address").fill("app.harbor.com");
  await page.getByLabel("What should the video show?").fill("Add a contact");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/map$/);
  const base = new URL(page.url()).pathname.replace(/\/map$/, ""), id = base.split("/").at(-1)!;
  // The form rightly refuses private addresses, so the fixture's address and a one-scene script are set here.
  expect((await admin.from("project_briefs").update({ application_url: `${APP}/`, authorized_origins: [APP] }).eq("project_id", id)).error).toBeNull();
  const owner = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, options);
  expect((await owner.auth.signInWithPassword({ email, password })).error).toBeNull();
  const scene = { sceneKey: randomUUID(), title: "Add a contact", goal: "Show a contact being added", mode: "guided", steps: ["Add a contact"],
    start: { url: `${APP}/contacts/new`, state: "" }, narration: "Add a contact, and Harbor confirms it right away.", estimatedSeconds: 8 };
  // Two more scenes that already have approved steps: looking around, with nothing that changes data.
  const seen = (title: string, path: string, narration: string, actions: unknown[], expected: string) => ({ sceneKey: randomUUID(), title, goal: title, mode: "automated", narration, estimatedSeconds: 8,
    start: { url: `${APP}${path}`, state: "" }, actions, completion: [{ kind: "assertVisible", target: { by: "text", text: expected, exact: false } }] });
  const more = [
    seen("Open a contact", "/contacts", "Every contact sits in one list, with its company and stage. Open one to see the details.", [{ kind: "click", target: { by: "role", role: "link", name: "Priya Nand" } }], "Tidewater Health"),
    seen("Check the pipeline", "/insights", "When you want the big picture, one click sums up where your pipeline stands today.", [{ kind: "click", target: { by: "role", role: "button", name: "View summary" } }], "3 contacts, 1 won"),
  ];
  const saved = await owner.rpc("save_storyboard_version", { p_project_id: id, p_parent_id: null, p_storyboard: { title: "Harbor", conceptId: null, scenes: [scene, ...more] } });
  expect(saved.error).toBeNull();
  expect((await owner.rpc("approve_storyboard_version", { p_version_id: saved.data })).error).toBeNull();

  await test.step("save the demo sign-in and the steps", async () => {
    await page.goto(`${base}/capture`);
    await page.getByText("Does your app need a sign-in?").click();
    await page.getByLabel("Sign-in page").fill(`${APP}/login`);
    await page.getByLabel("Demo email or username").fill(demo.email);
    await page.getByLabel("Demo password").fill(demo.password);
    await page.getByRole("button", { name: "Save sign-in" }).click();
    await expect(page.getByText(`Signs in as ${demo.email}`)).toBeVisible();
    await page.getByLabel("Steps Brag performs").fill('fill "Full name" with "Jordan Vale"\nfill "Company" with "Juniper Freight"\nchoose "Proposal" in "Stage"\nclick button "Add contact"\nexpect "Contact added"');
    await page.getByLabel("Buttons that may change data").fill("Add contact");
    await page.getByRole("button", { name: "Approve these steps" }).click();
    await expect(page.getByRole("button", { name: "Record with Brag" })).toBeVisible({ timeout: 20_000 });
  });
  await test.step("test, then record", async () => {
    await page.getByRole("button", { name: "Test the steps" }).click();
    await expect(page.getByText("The test run passed")).toBeVisible({ timeout: 90_000 });
    await page.getByRole("button", { name: "Record with Brag" }).click();
    await expect(page.getByRole("heading", { name: "Current take" })).toBeVisible({ timeout: 120_000 });
    await page.screenshot({ path: "test-results/shots/autonomous-capture.png", fullPage: true });
    for (const s of more) {
      await page.getByRole("link", { name: /^Next: / }).click();
      await expect(page.getByRole("heading", { name: new RegExp(`\\. ${s.title}$`) })).toBeVisible();
      await page.getByRole("button", { name: "Record with Brag" }).click();
      if (s !== more.at(-1)) await expect(page.getByRole("heading", { name: "Current take" })).toBeVisible({ timeout: 120_000 });
    }
    // With every scene recorded, the page moves on to the voice by itself.
    await expect(page).toHaveURL(/\/voiceover$/, { timeout: 120_000 });
  });
  await test.step("narrate and render", async () => {
    await page.goto(`${base}/voiceover`);
    await page.getByRole("button", { name: "Load voices" }).click();
    await page.getByRole("button", { name: "Use this voice" }).click({ timeout: 60_000 });
    await page.getByRole("button", { name: /^Generate / }).click();
    await expect(page).toHaveURL(/\/review$/, { timeout: 120_000 });
    const render = page.getByRole("button", { name: "Render video" });
    await expect(render).toBeEnabled();
    await render.click();
    await expect(page.getByRole("heading", { name: "Version 1", exact: true }).first()).toBeVisible({ timeout: 240_000 });
    expect(await page.locator("video").evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight])).toEqual([1920, 1080]);
    await page.screenshot({ path: "test-results/shots/autonomous-review.png", fullPage: true });
  });
  expect(errors).toEqual([]);
});
