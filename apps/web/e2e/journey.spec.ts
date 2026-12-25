import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

/**
 * One founder, from a web address to a finished video, through the real pages, queue, database and all three workers.
 * FIXTURES: the app being shown, the AI writer and the voice. Everything else is what ships.
 */
const root = join(import.meta.dirname, "../../.."), APP = "http://127.0.0.1:4611";
process.loadEnvFile(join(root, ".env"));
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(process.env.SUPABASE_URL ?? "")) throw new Error("These tests need the local Supabase stack.");
const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
const running: ChildProcess[] = [], workers: string[] = [], dir = mkdtempSync(join(tmpdir(), "brag-journey-"));
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/journey-${name}.png`, fullPage: true });
async function run(script: string, ready: RegExp, env: Record<string, string>) {
  const p = spawn(process.execPath, ["--import", "tsx", script], { cwd: root, env: { ...process.env, NODE_ENV: "test", BRAG_FIXTURE_ORIGIN: APP, ...env }, stdio: ["ignore", "pipe", "inherit"] });
  running.push(p);
  await new Promise<void>((ok, no) => {
    p.once("exit", (code) => no(new Error(`${script} stopped with ${code}`)));
    p.stdout!.on("data", (d) => { const text = String(d), id = /"worker":"([^"]+)"/.exec(text)?.[1]; if (id && !workers.includes(id)) workers.push(id); if (ready.test(text)) ok(); });
  });
}
/** Recordings of the fixture app, made by the media worker's test helper. Its own process keeps worker code out of the web app's types. */
const footage = () => Object.values(JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", 'import { footage } from "./workers/media/test/footage.ts"; console.log(JSON.stringify(await footage()))'], { cwd: root, encoding: "utf8" })) as Record<string, string>);
test.afterAll(async () => {
  await Promise.all(running.map((p) => new Promise<void>((ok) => { if (p.exitCode !== null || p.signalCode) return ok(); p.once("exit", () => ok()); p.kill("SIGTERM"); })));
  if (workers.length) await admin.from("workers").delete().in("id", workers);
  rmSync(dir, { recursive: true, force: true });
});

test("from a web address to a finished video", async ({ page }) => {
  test.setTimeout(480_000);
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await run("fixtures/demo-app/main.ts", /Fixture app/, { PORT: "4611" });
  await run("workers/browser/src/main.ts", /worker online/, {});
  await run("workers/ai/src/main.ts", /worker online/, { BRAG_LLM_PROVIDER: "fixture", BRAG_LLM_MODEL: "fixture" });
  await run("workers/media/src/main.ts", /worker online/, { BRAG_FIXTURE_TTS: "1" });

  await page.goto("/signup");
  await page.getByLabel("Email").fill(`e2e-${randomUUID()}@brag.test`);
  await page.getByLabel("Password").fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.goto("/projects/new");
  await page.getByLabel("Your app's web address").fill("app.harbor.com");
  await page.getByLabel("What should the video show?").fill("Add a contact and see it in the list");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/map$/);
  const url = new URL(page.url()).pathname.replace(/\/map$/, ""), id = url.split("/").at(-1)!;
  // The form rightly refuses private addresses, so the fixture's address is set here.
  expect((await admin.from("project_briefs").update({ application_url: `${APP}/`, authorized_origins: [APP], call_to_action: "Try Harbor today" }).eq("project_id", id)).error).toBeNull();
  const step = (name: string, state: "done" | "next") => expect(page.getByRole("list", { name: "Production steps" }).getByRole("link", { name: new RegExp(`${name} ?, ${state}`) })).toBeVisible();

  await test.step("Brag reads the app", async () => {
    await page.goto(url); await step("Look at your app", "next");
    await page.goto(`${url}/map`);
    await page.getByRole("button", { name: "Read my app" }).click();
    // A finished read moves on to the script by itself.
    await expect(page).toHaveURL(/\/storyboard$/, { timeout: 60_000 });
  });
  await test.step("a script is already drafted, and gets approved", async () => {
    await expect(page.getByText("Version 1, drafted by AI")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("group", { name: "Confirm what your recording will show" }).getByRole("checkbox").check();
    await page.getByRole("button", { name: "Approve version 1" }).click();
    await expect(page).toHaveURL(/\/capture/);
    await page.goto(url); await step("Approve your script", "done"); await step("Record your screen", "next");
  });
  await test.step("a take for every scene, as long as Brag suggests", async () => {
    const clips = footage();
    await page.goto(`${url}/capture`);
    for (let i = 0; i < 5; i++) {
      await expect(page.getByRole("heading", { name: new RegExp(`^${i + 1}\\. `) })).toBeVisible();
      const seconds = Number(/about (\d+) seconds/.exec(await page.getByText(/^Aim for about/).innerText())![1]), clip = join(dir, `take-${i}.mp4`);
      execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", "-stream_loop", "-1", "-i", clips[i]!, "-t", String(seconds), "-an", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", clip]);
      await page.locator("input[type=file]").setInputFiles(clip);
      await page.getByRole("button", { name: "Use this take" }).click();
      if (i < 4) await expect(page.getByRole("heading", { name: "Current take" })).toBeVisible({ timeout: 60_000 });
      else await expect(page).toHaveURL(/\/voiceover$/, { timeout: 60_000 });
      if (i === 0) await shot(page, "capture");
      // Scenes use Next, and the last one moves on to the voice by itself.
      if (i < 4) await page.getByRole("link", { name: /^Next: / }).click();
    }
    await page.goto(url); await step("Record your screen", "done"); await step("Add the voice", "next");
  });
  await test.step("a voice for every scene, and all of it fits", async () => {
    await page.goto(`${url}/voiceover`);
    await page.getByRole("button", { name: "Load voices" }).click();
    await page.getByRole("button", { name: "Use this voice" }).click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Generate 5 scenes" }).click();
    await expect(page).toHaveURL(/\/review$/, { timeout: 120_000 });
    await page.goto(`${url}/voiceover`);
    await expect(page.getByText("5 of 5 narrated")).toBeVisible();
    await shot(page, "voiceover");
    await page.goto(url); await step("Add the voice", "done"); await step("Finish the video", "next");
  });
  await test.step("the finished video", async () => {
    await page.goto(`${url}/review`);
    const render = page.getByRole("button", { name: "Render video" });
    await expect(render).toBeEnabled();
    await render.click();
    await expect(page.getByRole("heading", { name: "Version 1", exact: true }).first()).toBeVisible({ timeout: 300_000 });
    const video = page.locator("video");
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration), { timeout: 20_000 }).toBeGreaterThan(30);
    expect(await video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight])).toEqual([1920, 1080]);
    await shot(page, "review");
    await page.goto(url); await step("Finish the video", "done");
    await shot(page, "done");
  });
  expect(errors).toEqual([]);
});
