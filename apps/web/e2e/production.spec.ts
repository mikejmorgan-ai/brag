import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { Tenant } from "../../../tests/helpers";

// Uses the local database, the real worker process and a real recording of the fixture app. No voice key exists here.
const root = resolve(import.meta.dirname, "../../..");
process.loadEnvFile(join(root, ".env"));
test.use({ actionTimeout: 20_000 });
let dir: string, clip: string, worker: ChildProcess | null = null;
const load = async () => ({ ...(await import("../../../tests/helpers")), ...(await import("../../../workers/media/test/project")), ...(await import("../../../workers/media/test/fixture-voice")) });
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/production-${name}.png`, fullPage: true });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  dir = await mkdtemp(join(tmpdir(), "brag-e2e-"));
  const { recordFixture } = await import("../../../workers/media/test/record-fixture");
  clip = await recordFixture(dir, "contacts", "/", async (p) => { await p.getByRole("link", { name: "Contacts", exact: true }).click(); await p.waitForTimeout(1800); await p.getByRole("link", { name: "Priya Nand" }).click(); await p.waitForTimeout(1000); });
});
test.afterEach(() => { worker?.kill("SIGTERM"); worker = null; });
test.afterAll(() => rm(dir, { recursive: true, force: true }));

function startWorker() {
  const env = { ...process.env, ELEVENLABS_API_KEY: "", BRAG_TTS_MODEL: "" };
  worker = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], { cwd: join(root, "workers/media"), env, stdio: "ignore" });
}
async function newProject(page: Page): Promise<Tenant> {
  const { admin, anon } = await load(), email = `e2e-${randomUUID()}@brag.test`, password = `pw-${randomUUID()}`;
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  const db = anon(), s = await db.auth.signInWithPassword({ email, password });
  const workspaceId = (await db.rpc("ensure_workspace")).data!;
  const kit = await db.from("brand_kits").insert({ workspace_id: workspaceId, name: "Harbor", primary_color: "#5FD0A0", background_color: "#10201E", text_color: "#F3F7F5", opening_line: "Meet Harbor", closing_line: "Keep every client in view" }).select("id").single();
  const p = await db.from("projects").insert({ workspace_id: workspaceId, name: "Harbor", brand_kit_id: kit.data!.id }).select("id").single();
  const b = await db.from("project_briefs").insert({ project_id: p.data!.id, workspace_id: workspaceId, application_url: "https://harbor.example/", call_to_action: "Start free" });
  if (b.error) throw new Error(b.error.message);
  expect(admin).toBeTruthy();
  return { db, userId: s.data.user!.id, workspaceId, projectId: p.data!.id };
}

test("from recordings to a silent video, export, funding review and withdrawal", async ({ page }) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const { addRecording, approve, guided } = await load(), t = await newProject(page), base = `/projects/${t.projectId}`;
  await page.goto(`${base}/voiceover`); await expect(page.getByRole("heading", { name: "Write your script first" })).toBeVisible(); await shot(page, "voice-empty");
  const s = guided({ title: "See every client", narration: "Every client is in one list. Open one to see their details.", onScreenText: ["Every client in one place"] });
  const v = await approve(t, [s]);
  startWorker();

  // No voice key: the page says so and offers the silent version.
  await expect(async () => { await page.goto(`${base}/voiceover`); await expect(page.getByText("No voice provider is connected", { exact: false })).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 40_000 });
  await shot(page, "voice-blocked");
  await page.getByRole("link", { name: "Continue to the silent version" }).click();
  await expect(page.getByText("Scene 1 needs a recording")).toBeVisible();
  await shot(page, "review-unrecorded");
  const run = await addRecording(t, v, s.sceneKey, clip);
  await page.reload();

  // Trim and focus, by mouse and by number.
  await page.locator("summary", { hasText: "See every client" }).click();
  await page.getByLabel("Start, seconds").fill("0.3");
  await page.getByLabel("Position in the recording").fill("1518");
  await page.getByRole("button", { name: "Add a focus area here" }).click();
  const stage = (await page.getByLabel("Recording of See every client").boundingBox())!;
  await page.mouse.move(stage.x + stage.width * 0.14, stage.y + stage.height * 0.03); await page.mouse.down();
  await page.mouse.move(stage.x + stage.width * 0.6, stage.y + stage.height * 0.35, { steps: 5 }); await page.mouse.up();
  await expect(page.getByLabel("Width %")).toHaveValue("46");
  await page.getByLabel("Height %").fill("40"); await page.getByLabel("Until, seconds").fill("3"); await page.getByLabel("Outline this area").check();
  await shot(page, "focus-editor");
  await page.getByRole("button", { name: "Save framing" }).click();
  await expect(page.getByRole("button", { name: "Save framing" })).toBeDisabled();
  await expect.poll(async () => (await t.db.from("scene_framing").select("trim_start_ms,focus").eq("scene_run_id", run).single()).data).toMatchObject({ trim_start_ms: 300, focus: [{ width: expect.closeTo(0.46, 1), height: 0.4, endMs: 3000, highlight: true }] });

  await page.getByRole("button", { name: "Make a silent version" }).click();
  await expect(page.getByRole("heading", { name: "Making your video" })).toBeVisible();
  await shot(page, "rendering");
  await expect(page.getByRole("heading", { name: "Version 1" })).toBeVisible({ timeout: 400_000 });
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
  await expect.poll(() => page.getByLabel("Finished video, version 1").evaluate((e) => (e as HTMLVideoElement).videoWidth), { timeout: 20_000 }).toBe(1920);
  const file = await page.request.get((await page.getByRole("link", { name: /^Video/ }).getAttribute("href"))!);
  expect(file.status()).toBe(200); expect((await file.body()).subarray(4, 8).toString()).toBe("ftyp");
  await expect(page.getByRole("link", { name: /^Captions/ })).toHaveCount(0);

  // Funding review: nothing is shared without the box, and it can be taken back.
  await expect(page.getByLabel("Website")).toHaveValue("https://harbor.example/");
  await expect(page.getByLabel(/I agree to share this one video/)).not.toBeChecked();
  await page.getByLabel("Company").fill("Harbor"); await page.getByLabel("Your name").fill("Avery Lund"); await page.getByLabel("Stage").selectOption("revenue");
  await shot(page, "finished");
  await page.getByRole("button", { name: "Submit for funding review" }).click();
  await expect(page.getByText("Confirm that we may view this video")).toBeVisible();
  expect((await t.db.from("funding_submissions").select("id")).data).toEqual([]);
  await page.getByLabel(/I agree to share this one video/).check();
  await page.getByRole("button", { name: "Submit for funding review" }).click();
  await expect(page.getByText("Nobody has started a review yet", { exact: false })).toBeVisible();
  await shot(page, "submitted");
  await page.getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await expect(page.getByText("Withdrawn", { exact: true })).toBeVisible();
  expect((await t.db.from("funding_submissions").select("status").single()).data).toEqual({ status: "withdrawn" });

  // A new trim makes the video out of date, says why, and takes the form away.
  await page.getByLabel("Start, seconds").fill("0.6");
  await page.getByRole("button", { name: "Save framing" }).click();
  await expect(page.getByText("its trim or focus areas changed", { exact: false })).toBeVisible();
  await expect(page.getByText("This video is out of date. Make an updated one to submit it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit for funding review" })).toHaveCount(0);

  // A script edit warns first, then withdraws approval.
  await page.getByRole("button", { name: "Edit script" }).click();
  await page.getByLabel("Script").fill("Every client is in one list.");
  await expect(page.getByText("Saving withdraws your script's approval", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Save script" }).click();
  await expect(page.getByText("Approve your script to continue")).toBeVisible();
  await shot(page, "stale");
  expect((await t.db.from("storyboard_versions").select("status").order("version")).data).toEqual([{ status: "superseded" }, { status: "draft" }]);
  await page.setViewportSize({ width: 390, height: 844 }); await page.reload();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "phone");
  expect(errors).toEqual([]);
});

test("with a voice: samples, script audio, captions and stale narration", async ({ page }) => {
  test.setTimeout(600_000);
  const { addRecording, approve, guided, runJob, fixtureVoice } = await load(), t = await newProject(page), base = `/projects/${t.projectId}`;
  const s = guided({ title: "See every client", narration: "Every client is in one list. Open one to see their details." }), long = guided({ title: "Too much to say", narration: "This scene says far more than the recording shows. ".repeat(6).trim() });
  const v = await approve(t, [s, long]);
  for (const x of [s, long]) await addRecording(t, v, x.sceneKey, clip);
  await runJob(t, "preview_voice", { voiceId: "any" }, undefined, undefined, fixtureVoice);
  await page.goto(`${base}/voiceover`);
  await page.getByLabel("Voice", { exact: true }).selectOption("fixture-kal");
  await expect.poll(async () => (await t.db.from("project_briefs").select("voice_id").single()).data?.voice_id).toBe("fixture-kal");
  for (const x of [s, long]) await runJob(t, "synthesize_voice", { voiceId: "fixture-kal" }, v, x.sceneKey, fixtureVoice);
  await page.reload();
  await expect(page.getByText("The voice and recording fit together.")).toBeVisible();
  await expect(page.getByText(/Scene 2, “Too much to say”: the narration runs .* seconds longer/)).toBeVisible();
  await expect(page.getByText("Fixture voice, test only").first()).toBeVisible();
  await shot(page, "voice-ready");
  await page.goto(`${base}/review`);
  await expect(page.getByText("doesn't fit the voice yet", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Make the video", exact: true })).toHaveCount(0);

  const short = { ...long, narration: "Their page has everything." }, v2 = await approve(t, [s, short], v);
  await runJob(t, "synthesize_voice", { voiceId: "fixture-kal" }, v2, short.sceneKey, fixtureVoice);
  const done = await runJob(t, "render_video", { silent: false }, v2, undefined, fixtureVoice);
  expect(done.error).toBeNull();
  await page.goto(`${base}/review`);
  await expect(page.getByRole("heading", { name: "Captions" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Every client is in one list\./ })).toBeVisible();
  await expect(page.getByText("A video with a test voice can't be submitted.")).toBeVisible();
  await shot(page, "narrated");
  await page.goto(`${base}/voiceover`);
  await page.getByLabel("Voice", { exact: true }).selectOption("fixture-slt");
  await expect(page.getByText("A different voice is selected now.").first()).toBeVisible();
  await shot(page, "voice-stale");
});
