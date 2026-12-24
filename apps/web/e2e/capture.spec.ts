import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { sceneSpec, type Database } from "@brag/contracts";
import { startDemoApp } from "../../../fixtures/demo-app/server.ts";

/**
 * Records the fixture app through Chromium's real getDisplayMedia. The flag only answers the sharing dialog, by tab title.
 * New headless mode (channel "chromium") is needed: the headless shell has no tab capture.
 */
const args = ["--auto-select-tab-capture-source-by-title=Harbor"];
test.use({ channel: "chromium", launchOptions: { args, chromiumSandbox: process.getuid?.() !== 0 } });
test.describe.configure({ timeout: 120_000 });

const root = resolve(import.meta.dirname, "../../.."), env = Object.fromEntries(readFileSync(join(root, "apps/web/.env.local"), "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const newDb = () => createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/capture-${name}.png`, fullPage: true });
let worker: ChildProcess, app: Awaited<ReturnType<typeof startDemoApp>>, dir: string;
test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "brag-e2e-"));
  app = await startDemoApp();
  worker = spawn(process.execPath, ["--env-file=.env", "--import", "tsx", "workers/media/src/ingest/test-worker.ts"], { cwd: root, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, NODE_ENV: "test" } });
  await new Promise<void>((ok) => worker.stdout!.on("data", (b: Buffer) => { if (String(b).includes("worker online")) ok(); }));
});
test.afterAll(async () => { worker?.kill("SIGTERM"); await app?.close(); rmSync(dir, { recursive: true, force: true }); });

const guided = (title: string, steps: string[], path: string, over = {}) => sceneSpec.parse({
  sceneKey: randomUUID(), title, goal: `Show ${title.toLowerCase()}`, steps, start: { url: `${app.origin}${path}` }, estimatedSeconds: 6, narration: "Every contact is here, with the company and stage beside each name.", ...over });
async function setup(page: Page, approve = true) {
  const email = `e2e-${randomUUID()}@brag.test`, password = `pw-${randomUUID()}`, db = newDb();
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  expect((await db.auth.signInWithPassword({ email, password })).error).toBeNull();
  const workspace = (await db.rpc("ensure_workspace")).data!;
  const project = (await db.from("projects").insert({ workspace_id: workspace, name: "Harbor tour" }).select().single()).data!.id;
  await db.from("project_briefs").insert({ project_id: project, workspace_id: workspace, application_url: "https://harbor.example/" });
  const scenes = [guided("Open contacts", ["Click Contacts in the menu", "Point at the first contact", "Open Avery Lund"], "/"), guided("See the pipeline summary", ["Click View summary"], "/insights")];
  const save = async (list: typeof scenes, parent: string | null) => (await db.rpc("save_storyboard_version", { p_project_id: project, p_parent_id: parent as string, p_storyboard: { title: "Tour", conceptId: null, scenes: list } })).data!;
  const url = `/projects/${project}/capture`;
  const version = approve ? await save(scenes, null) : "";
  if (approve) await db.rpc("approve_storyboard_version", { p_version_id: version });
  return { db, project, scenes, save, version, url };
}
const recorder = (page: Page) => page.getByRole("region", { name: /^Record (this scene|again)$/ });
const scenes = (page: Page) => page.getByRole("navigation", { name: "Scenes" });

test("records the app with cues, checks the take, frames it and notices script changes", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(`${m.text()} ${m.location().url}`); }); page.on("pageerror", (e) => errors.push(String(e)));
  const s = await setup(page, false);
  await page.goto(s.url); await expect(page.getByRole("heading", { name: "No script yet" })).toBeVisible();
  const v1 = await s.save(s.scenes, null);
  await page.reload(); await expect(page.getByRole("heading", { name: "Approve your script first" })).toBeVisible(); await shot(page, "not-approved");
  await s.db.rpc("approve_storyboard_version", { p_version_id: v1 });
  await page.reload(); await expect(scenes(page).getByText("Not recorded")).toHaveCount(2); await shot(page, "ready");

  const [harbor] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: app.origin }).click()]);
  await harbor.waitForLoadState(); await page.bringToFront();
  const [cues] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Open cue window" }).click()]);
  await expect(cues.getByText("Point at the first contact")).toBeVisible();

  await recorder(page).getByRole("button", { name: "Start recording" }).click();
  await expect(cues.getByText("Recording starts in")).toBeVisible();
  await expect(cues.getByText("Step 1 of 3")).toBeVisible();
  await expect(cues.getByRole("button", { name: "Stop recording" })).toBeVisible();
  const began = Date.now();
  await cues.screenshot({ path: "test-results/shots/capture-cues.png" }); await shot(page, "recording");
  await harbor.getByRole("link", { name: "Contacts", exact: true }).click(); await harbor.waitForTimeout(900);
  await cues.keyboard.press("ArrowRight"); await expect(cues.getByText("Step 2 of 3")).toBeVisible();
  await cues.keyboard.press("ArrowRight"); await expect(cues.getByText("Step 3 of 3")).toBeVisible();
  await harbor.getByRole("link", { name: "Avery Lund" }).click();
  // Nothing moves from here on. The take must still last until Stop.
  await harbor.waitForTimeout(3000);
  await cues.getByRole("button", { name: "Stop recording" }).click();
  const wall = Date.now() - began;

  await expect(recorder(page).getByRole("heading", { name: "Check your take" })).toBeVisible();
  const preview = page.getByLabel("Preview of your unsaved take");
  await expect.poll(() => preview.evaluate((v: HTMLVideoElement) => v.readyState >= 2 && v.videoWidth)).toBeTruthy();
  await shot(page, "review");
  // Leaving would lose the take, so both kinds of navigation ask first.
  const asked: string[] = [];
  page.once("dialog", (d) => { asked.push(d.message()); void d.dismiss(); });
  await scenes(page).getByText("See the pipeline summary").click();
  expect(asked[0]).toMatch(/isn't saved/); await expect(preview).toBeVisible();

  await page.getByRole("button", { name: "Use this take" }).click();
  await expect(page.getByRole("heading", { name: "Current take" })).toBeVisible({ timeout: 60_000 });
  await expect(scenes(page).getByText("Recorded", { exact: true })).toHaveCount(1);
  const run = (await s.db.from("scene_runs").select().eq("project_id", s.project).single()).data!;
  expect(run).toMatchObject({ mode: "guided", outcome: "passed", timeline: [], scene_key: s.scenes[0]!.sceneKey });
  const artifact = (await s.db.from("artifacts").select().eq("id", run.video_artifact_id!).single()).data!;
  expect(artifact).toMatchObject({ kind: "scene_video", width: 1920, height: 1080 }); expect(artifact.verified_at).not.toBeNull();
  expect(Math.abs(artifact.duration_ms! - wall)).toBeLessThan(700);
  const [ws, project] = artifact.path.split("/");
  expect((await s.db.storage.from("recordings").list(`${ws}/${project}`)).data).toEqual([]);

  // The saved file really shows Harbor: its dark green menu on the left and light page on the right, from first frame to last.
  const file = join(dir, "scene.mp4");
  writeFileSync(file, Buffer.from(await (await s.db.storage.from("artifacts").download(artifact.path)).data!.arrayBuffer()));
  const colors = (t: number) => [...execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-vf", "crop=1600:900:160:90,scale=16:9:flags=area,format=rgb24", "-f", "rawvideo", "pipe:1"])];
  for (const t of [0.3, artifact.duration_ms! / 1000 - 0.3]) {
    const c = colors(t), left = c.slice(16 * 3 * 7, 16 * 3 * 7 + 3), right = c.slice(16 * 3 * 7 + 42, 16 * 3 * 7 + 45);
    expect(left[1]! - left[0]!).toBeGreaterThan(15); expect(left[0]!).toBeLessThan(70); expect(Math.min(...right)).toBeGreaterThan(200);
  }

  const video = page.getByTestId("picture").locator("video");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState >= 2 && v.videoWidth)).toBe(1920);
  // Framing: draw one area, type another, then save and reload.
  const stage = page.getByTestId("stage"); await stage.scrollIntoViewIfNeeded();
  const b = (await stage.boundingBox())!;
  await page.mouse.move(b.x + b.width * 0.1, b.y + b.height * 0.1); await page.mouse.down(); await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5, { steps: 5 }); await page.mouse.up();
  const areas = page.getByRole("list", { name: "Focus areas" }).getByRole("listitem");
  await expect(areas).toHaveCount(1); await expect(areas.first().getByLabel(/^Width in/)).toHaveValue(/^(39|40)/);
  await areas.first().getByLabel(/^To in/).fill("1.5"); await areas.first().getByLabel("Outline this area").check();
  await page.getByLabel("Position in the take").fill("2000"); await page.getByRole("button", { name: "Add focus area" }).click();
  await expect(areas).toHaveCount(2); await areas.nth(1).getByLabel(/^From in/).fill("1");
  await expect(areas.nth(1).getByText(/overlaps another one/)).toBeVisible(); await expect(page.getByRole("button", { name: "Save framing" })).toBeDisabled();
  await areas.nth(1).getByLabel(/^From in/).fill("2"); await areas.nth(1).getByLabel(/^Left in/).fill("50");
  await page.getByLabel(/^Start at in/).fill("0.3");
  await shot(page, "framing");
  await page.getByRole("button", { name: "Save framing" }).click(); await expect(page.getByText("Framing saved")).toBeVisible();
  await page.getByRole("button", { name: "Preview framing" }).click();
  await expect(page.getByTestId("picture")).toHaveAttribute("style", /scale\(2\.\d+\)/); await page.waitForTimeout(600); await shot(page, "preview");
  await page.reload(); await expect(page.getByLabel(/^Start at in/)).toHaveValue("0.3"); await expect(areas).toHaveCount(2);
  expect((await s.db.from("scene_framing").select().eq("scene_run_id", run.id).single()).data).toMatchObject({ trim_start_ms: 300, trim_end_ms: null, focus: [{ endMs: 1500, highlight: true }, { startMs: 2000, x: 0.5, width: 0.5 }] });

  // New steps need a new recording. Old footage is kept and playable. A new script version starts unapproved.
  const v2 = await s.save([{ ...s.scenes[0]!, steps: ["Click Contacts"] }, s.scenes[1]!], v1);
  await s.db.rpc("approve_storyboard_version", { p_version_id: v2 });
  await page.goto(`${s.url}?scene=${s.scenes[0]!.sceneKey}`);
  await expect(scenes(page).getByText("Out of date")).toBeVisible(); await expect(page.getByRole("heading", { name: "Current take" })).toHaveCount(0);
  await page.getByRole("button", { name: "Play take 1" }).click();
  await expect.poll(() => page.getByLabel("Take 1", { exact: true }).evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1920);
  await shot(page, "stale");
  // Neither comes from this feature: the app has no favicon, and Chromium checks the camera policy on every sharing request.
  expect(errors.filter((e) => !/favicon\.ico$|camera is not allowed in this document/.test(e))).toEqual([]);
});

test("sharing that ends early, too-short takes, retakes and a whole screen", async ({ page, context }) => {
  const s = await setup(page); await page.goto(s.url);
  const start = () => recorder(page).getByRole("button", { name: /^(Start recording|Record again)$/ }).click();
  let harbor = await context.newPage(); await harbor.goto(`${app.origin}/contacts`); await page.bringToFront();
  await start(); await recorder(page).getByRole("button", { name: "Cancel" }).click(); await expect(recorder(page).getByRole("button", { name: "Start recording" })).toBeVisible();
  await start(); await recorder(page).getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByText("under a second long")).toBeVisible();

  await start(); await expect(recorder(page).getByText("Step 1 of 3")).toBeVisible(); await expect(recorder(page).getByRole("button", { name: "Next step" })).toBeFocused();
  await page.keyboard.press("ArrowRight"); await expect(recorder(page).getByText("Step 2 of 3")).toBeVisible();
  await page.waitForTimeout(1600); await harbor.close();
  await expect(page.getByText("Recording ended because sharing stopped")).toBeVisible();
  // The flag can't press Cancel in the sharing dialog, so this one call answers the way Chromium does. The take in hand must survive it.
  await page.evaluate(() => { const d = navigator.mediaDevices; d.getDisplayMedia = async () => { delete (d as Partial<MediaDevices>).getDisplayMedia; throw new DOMException("Permission denied", "NotAllowedError"); }; });
  await start(); await expect(page.getByText("Nothing was shared")).toBeVisible(); await expect(page.getByText("Your earlier take is still here.")).toBeVisible({ timeout: 15_000 });
  await recorder(page).getByRole("button", { name: "Discard" }).click();

  // The flag picks tabs only. Only the reported surface is changed here; the stream is real.
  harbor = await context.newPage(); await harbor.goto(`${app.origin}/contacts`); await page.bringToFront();
  await page.evaluate(() => { const get = MediaStreamTrack.prototype.getSettings; MediaStreamTrack.prototype.getSettings = function () { return { ...get.call(this), displaySurface: "monitor" }; }; });
  await start(); await expect(page.getByText("You're sharing your whole screen")).toBeVisible(); await shot(page, "whole-screen");
  await page.getByRole("button", { name: "Record the whole screen" }).click(); await expect(recorder(page).getByText("Step 1 of 3")).toBeVisible();
  await expect(recorder(page).getByRole("button", { name: "Stop recording" })).toBeVisible(); await page.waitForTimeout(1500);
  await recorder(page).getByRole("button", { name: "Stop recording" }).click(); await expect(page.getByText("You recorded your whole screen")).toBeVisible();
});

test("uploads a file, survives a dropped connection, and explains a bad one", async ({ page }) => {
  const make = (name: string, ...a: string[]) => { execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...a, join(dir, name)]); return join(dir, name); };
  const good = make("clip.mp4", "-f", "lavfi", "-i", "testsrc2=size=1280x720:duration=3", "-f", "lavfi", "-i", "sine=duration=3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac");
  const blank = make("blank.webm", "-f", "lavfi", "-i", "color=black:size=640x360:duration=3", "-c:v", "libvpx");
  const s = await setup(page); await page.goto(s.url);
  const file = page.locator("input[type=file]");
  writeFileSync(join(dir, "notes.webm"), "not a video at all"); await file.setInputFiles(join(dir, "notes.webm"));
  await expect(page.getByText("That file isn't a WebM or MP4 video")).toBeVisible();

  await file.setInputFiles(blank); await page.getByRole("button", { name: "Use this take" }).click();
  await expect(scenes(page).getByText("Didn't pass")).toBeVisible({ timeout: 30_000 }); await expect(page.getByText(/The recording is blank/).first()).toBeVisible(); await shot(page, "failed");

  let dropped = 0;
  await page.route("**/upload/resumable/*", (r) => (r.request().method() === "PATCH" && dropped++ === 0 ? r.abort("connectionreset") : r.continue()));
  await file.setInputFiles(good); await expect(page.getByText("clip.mp4")).toBeVisible(); await expect(page.getByText("0:03 long")).toBeVisible();
  await page.getByRole("button", { name: "Use this take" }).click();
  await expect(page.getByRole("heading", { name: "Current take" })).toBeVisible({ timeout: 40_000 });
  expect(dropped).toBeGreaterThan(1); await expect(page.getByText("Its sound was removed.")).toBeVisible();
  await page.getByRole("link", { name: "Next: See the pipeline summary" }).click(); await expect(page.getByRole("heading", { name: "2. See the pipeline summary" })).toBeVisible();
});

test("a browser that can't record still offers upload, and the page fits a phone", async ({ page }) => {
  await page.addInitScript(() => { delete (MediaDevices.prototype as Partial<MediaDevices>).getDisplayMedia; });
  const s = await setup(page); await page.setViewportSize({ width: 390, height: 844 }); await page.goto(s.url);
  await expect(page.getByText("Recording isn't available here")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start recording" })).toHaveCount(0); await expect(page.getByText("Upload a video file")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "phone");
});
