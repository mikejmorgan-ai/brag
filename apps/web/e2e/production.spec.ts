import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/** Drives both pages through the real queue, a real media worker process and real footage. Only the voice is a fixture. */
const root = join(import.meta.dirname, "../../..");
const node = (script: string, args: string[] = []) => ["--env-file=.env", "--import", "tsx", script, ...args];
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/production-${name}.png`, fullPage: true });
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const user = () => ({ email: `e2e-${randomUUID()}@brag.test`, password: `pw-${randomUUID()}` });
async function signUp(page: Page, u: { email: string; password: string }) {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(u.email); await page.getByLabel("Password").fill(u.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
}
let worker: ChildProcess | null = null;
const startWorker = (env: Record<string, string>) => { worker = spawn(process.execPath, node("workers/media/src/main.ts"), { cwd: root, env: { ...process.env, NODE_ENV: "development", ELEVENLABS_API_KEY: "", BRAG_FIXTURE_TTS: "", ...env }, stdio: ["ignore", "ignore", "inherit"] }); };
const stopWorker = async () => { const w = worker; worker = null; if (w && w.exitCode === null) { const gone = new Promise((r) => w.once("exit", r)); w.kill("SIGTERM"); await gone; } };
test.afterEach(stopWorker);

test("voice, render, review, download, funding review and staleness", async ({ page, browser }) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const u = user();
  const seed = (...args: string[]) => execFileSync(process.execPath, node("workers/media/test/seed-cli.ts", [id, ...args]), { cwd: root, env: { ...process.env, E2E_EMAIL: u.email, E2E_PASSWORD: u.password }, stdio: "inherit" });
  await signUp(page, u);
  await page.goto("/projects/new");
  await page.getByLabel("Your app's web address").fill("app.northline.com");
  await page.getByLabel("What should the video show?").fill("Add a contact and see it in the pipeline");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/map$/);
  const url = page.url().replace(/\/map$/, ""), id = url.split("/").pop()!, voiceover = `${url}/voiceover`, review = `${url}/review`;

  await test.step("nothing to work with yet", async () => {
    await page.goto(voiceover); await expect(page.getByRole("heading", { name: "Write your script first" })).toBeVisible();
    await page.goto(review); await expect(page.getByRole("link", { name: "Go to the script" })).toHaveAttribute("href", `/projects/${id}/storyboard`);
  });
  await test.step("a missing provider key is shown, not worked around", async () => {
    seed("script");
    startWorker({});
    await expect(async () => { await page.goto(voiceover); await expect(page.getByText("This part of Brag isn't available right now.")).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Load voices" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Generate", exact: true }).first()).toBeDisabled();
    await shot(page, "voiceover-blocked");
    await stopWorker();
  });
  await test.step("choose a voice", async () => {
    startWorker({ BRAG_FIXTURE_TTS: "1" });
    await expect(async () => { await page.reload(); await expect(page.getByRole("button", { name: "Load voices" })).toBeEnabled({ timeout: 1000 }); }).toPass({ timeout: 30_000 });
    await page.getByRole("button", { name: "Load voices" }).click();
    await expect(page.getByLabel("Voice", { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("This is test narration for development.")).toBeVisible();
    await page.getByRole("button", { name: "Use this voice" }).click();
    await expect(page.getByRole("button", { name: "In use" })).toBeVisible();
  });
  await test.step("generate every scene", async () => {
    await page.getByRole("button", { name: /^Generate \d+ scenes$/ }).click();
    // The last narration moves on to the video by itself. Coming back stays put.
    await expect(page).toHaveURL(/\/review$/, { timeout: 120_000 });
    await page.goto(voiceover);
    await expect(page.getByText(/^(\d+) of \1 narrated$/)).toBeVisible();
    await expect(page.getByText("Spoken as:").first()).toContainText("Pree ya Nand");
    await expect(page.getByText(/characters, cost not known/).first()).toBeVisible();
    await page.reload(); await expect(page.getByLabel(/^Narration for/).first()).toBeVisible();
    await shot(page, "voiceover");
    await page.setViewportSize({ width: 390, height: 844 }); await fits(page); await shot(page, "voiceover-phone"); await page.setViewportSize({ width: 1440, height: 900 });
  });
  const render = page.getByRole("button", { name: /^Render (video|a new version)$/ });
  await test.step("the render button says exactly what is missing", async () => {
    seed("record", "0,1,3,4");
    await page.goto(review);
    await expect(page.getByText('1 scene needs a recording: scene 3, "Add a new contact".')).toBeVisible();
    await expect(render).toBeDisabled();
    await page.getByLabel("Without a voice").check(); await expect(render).toBeDisabled(); await page.getByLabel("With narration").check();
    await shot(page, "review-missing");
    seed("record", "2");
    await page.reload(); await expect(render).toBeEnabled();
  });
  await test.step("render and watch", async () => {
    await render.click();
    await expect(page.getByRole("region", { name: "Render", exact: true })).toBeVisible();
    await expect(page.getByText("A render is already in progress.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Version 1", exact: true }).first()).toBeVisible({ timeout: 360_000 });
    const video = page.locator("video");
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration), { timeout: 20_000 }).toBeGreaterThan(30);
    expect(await video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight])).toEqual([1920, 1080]);
    await page.getByRole("list", { name: "Jump to a scene" }).getByRole("button").nth(1).click();
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(10);
    await video.evaluate((v: HTMLVideoElement) => v.pause());
    await page.getByText(/^Captions \(\d+\)$/).click();
    await expect(page.getByRole("list", { name: "Captions" })).toContainText("Priya Nand");
    await page.getByText("Script in this version").click();
    await shot(page, "review");
    await page.setViewportSize({ width: 390, height: 844 }); await fits(page); await shot(page, "review-phone"); await page.setViewportSize({ width: 1440, height: 900 });
  });
  const artifact = await page.getByRole("link", { name: "Video, MP4" }).getAttribute("href");
  await test.step("downloads", async () => {
    for (const [name, file] of [["Video, MP4", "brag-render-video.mp4"], ["Captions, SRT", "brag-captions-srt.srt"], ["Storyboard, JSON", "brag-storyboard-json.json"]] as const) {
      const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name }).click()]);
      expect(d.suggestedFilename()).toBe(file); expect(await d.failure()).toBeNull();
    }
  });
  await test.step("funding review needs consent and can be withdrawn", async () => {
    await expect(page.getByText("Submitting isn't an offer or a promise of funding")).toBeVisible();
    await page.getByLabel("Company").fill("Harbor"); await page.getByLabel("Your name").fill("Test Founder");
    await page.getByRole("button", { name: "Submit for review" }).click();
    await expect(page.getByText("Confirm that we may view this video")).toBeVisible();
    await expect(page.getByLabel("Company")).toHaveValue("Harbor");
    await page.getByRole("checkbox", { name: /^AI Venture Holdings may view/ }).check();
    await page.getByRole("button", { name: "Submit for review" }).click();
    await expect(page.getByText("Sent. Nobody has started reviewing it yet.")).toBeVisible();
    await shot(page, "funding");
    await page.getByRole("button", { name: "Withdraw" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
    await expect(page.getByText("You withdrew it, so reviewers can no longer see it.")).toBeVisible();
  });
  await test.step("an edit marks the narration and the video out of date, and keeps both", async () => {
    seed("edit", "0", "Harbor shows every deal in one place, so nothing slips. The dashboard counts your contacts, the deals you won, and the ones in progress.");
    await page.goto(voiceover);
    await expect(page.getByText("The narration was edited after this audio was made.")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Generate 1 scene" })).toBeEnabled();
    await page.goto(review);
    await expect(page.getByText("The script or on-screen text changed", { exact: true })).toBeVisible();
    await expect(page.getByText('1 scene needs current narration: scene 1, "Start with the numbers".')).toBeVisible();
    await expect(page.locator("video")).toBeVisible();
    await shot(page, "review-stale");
  });
  await test.step("other tenants see nothing", async () => {
    const other = await (await browser.newContext()).newPage();
    await signUp(other, user());
    for (const u of [voiceover, review]) { await other.goto(u); await expect(other.getByRole("heading", { name: "Page not found" })).toBeVisible(); }
    expect((await other.request.get(artifact!)).status()).toBe(404);
  });
  expect(errors).toEqual([]);
});
