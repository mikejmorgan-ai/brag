/**
 * Really records: Chromium shares the fixture app's tab, MediaRecorder encodes it, the file goes to private storage and the
 * real queue runner checks it. `channel: "chromium"` selects full Chromium in its new headless mode; the old headless shell
 * can't share a tab. The flag answers the sharing prompt by picking the tab whose title contains "Harbor".
 */
import { expect, test, type Page } from "@playwright/test";
import { APP, scene, setUp, shot, startChecker, startFixtureApp, stopAll } from "./capture-helpers";

test.use({ channel: "chromium", launchOptions: { chromiumSandbox: process.getuid?.() !== 0, args: ["--auto-select-tab-capture-source-by-title=Harbor"] } });
test.describe.configure({ timeout: 150_000 });
test.beforeAll(startFixtureApp);
test.afterAll(stopAll);

/** Opens the cue window, shares, counts down and begins. Returns the floating cue window. */
async function begin(page: Page, name = "Record this scene") {
  const opened = page.context().waitForEvent("page");
  await page.getByRole("button", { name }).click();
  const cues = await opened;
  const choose = cues.getByRole("button", { name: "Choose what to record" }), start = cues.getByRole("button", { name: "Start recording" });
  await expect(choose.or(start)).toBeVisible();
  if (await choose.isVisible()) await choose.click();
  await start.waitFor();
  return { cues, start };
}
async function useContacts(app: Page) {
  await app.waitForTimeout(700); await app.getByRole("link", { name: "Contacts", exact: true }).click();
  await app.waitForTimeout(900); await app.getByRole("link", { name: "Priya Nand" }).click(); await app.waitForTimeout(900);
}

test("record with cues, use the take, get it checked, then change the steps", async ({ page, context }) => {
  const errors: string[] = [];
  // Chromium logs the camera line for any screen share when the page's policy turns cameras off, as Brag's does. The icon is outside this feature.
  const known = /camera is not allowed in this document|favicon\.ico/;
  page.on("console", (m) => { const text = `${m.text()} ${m.location().url}`; if (m.type() === "error" && !known.test(text)) errors.push(text); });
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, projectId, save, url } = await setUp(page);

  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Write your script first" })).toBeVisible();
  const contacts = scene("Find a contact", ["Open Contacts", "Open Priya Nand"], "Every contact is one click away. Open one to see the details.");
  const insights = scene("Read the summary", ["Open Insights"], "Your pipeline, summed up.");
  await save([contacts, insights], false); await page.reload();
  await expect(page.getByRole("heading", { name: "Approve your script first" })).toBeVisible();
  await shot(page, "capture-draft");
  const v = await db.from("storyboard_versions").select("id").eq("project_id", projectId).single();
  await db.rpc("approve_storyboard_version", { p_version_id: v.data!.id }); await page.reload();
  await expect(page.getByText("Before you record")).toBeVisible();
  await expect(page.getByText("It never records your microphone")).toBeVisible();
  await shot(page, "capture-new");

  const app = await context.newPage(); await app.goto(APP); await page.bringToFront();
  const { cues, start } = await begin(page);
  await cues.setViewportSize({ width: 400, height: 560 });
  await cues.screenshot({ path: "test-results/shots/capture-cues-ready.png" });
  await shot(page, "capture-cues-open");
  await app.bringToFront();
  await start.click();
  await expect(cues.getByText("Click into your app now")).toBeVisible();
  await expect(cues.getByRole("timer")).toBeVisible();
  await expect(cues.getByText("Open Contacts", { exact: true })).toBeVisible();
  await cues.getByRole("button", { name: "Next step" }).click();
  await expect(cues.getByText("Step 2 of 2")).toBeVisible();
  await useContacts(app);
  await cues.screenshot({ path: "test-results/shots/capture-cues-recording.png" });
  await cues.getByRole("button", { name: "Stop recording" }).click();

  await expect(page.getByRole("heading", { name: "Watch it back" })).toBeVisible();
  await expect.poll(() => cues.isClosed()).toBe(true);
  // Nothing has left the browser yet.
  expect((await db.storage.from("recordings").list(`${(await db.rpc("ensure_workspace")).data}/${projectId}`)).data).toEqual([]);
  await expect.poll(() => page.getByLabel("Your recording").evaluate((el: HTMLVideoElement) => Number.isFinite(el.duration) && el.duration > 2 && el.currentTime < 0.5)).toBe(true);
  await shot(page, "capture-review");
  await page.getByRole("button", { name: "Use this take" }).click();
  await expect(page.getByText("Your recording is uploaded")).toBeVisible();
  await expect(page.getByText("Checking isn't running right now")).toBeVisible();
  await expect(page.getByText("Your app is still being shared")).toBeVisible();
  await shot(page, "capture-waiting");

  startChecker();
  const footage = page.getByLabel("Recording of Find a contact");
  await expect(footage).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: /1\. Find a contact Ready/ })).toBeVisible();
  // Real playback of the stored file.
  await footage.evaluate((el: HTMLVideoElement) => { el.muted = true; return el.play(); });
  await expect.poll(() => footage.evaluate((el: HTMLVideoElement) => el.currentTime > 0.3 && el.videoWidth === 1920 && el.videoHeight === 1080)).toBe(true);
  await footage.evaluate((el: HTMLVideoElement) => el.pause());
  await shot(page, "capture-ready");
  const runs = await db.from("scene_runs").select("mode,outcome,scene_key").eq("project_id", projectId);
  expect(runs.data).toEqual([{ mode: "guided", outcome: "passed", scene_key: contacts.sceneKey }]);
  const art = await db.from("artifacts").select("duration_ms,metadata").eq("project_id", projectId).single();
  expect(art.data!.duration_ms!).toBeGreaterThan(2000);
  expect((await db.storage.from("recordings").list(`${(await db.rpc("ensure_workspace")).data}/${projectId}`)).data).toEqual([]);

  // Second scene: sharing is still on, so there's nothing to choose. Then every scene is ready.
  await page.getByRole("button", { name: "Next: Read the summary" }).click();
  await app.goto(APP); await page.bringToFront();
  const second = await begin(page); await second.start.click();
  await expect(second.cues.getByRole("timer")).toBeVisible();
  await app.getByRole("link", { name: "Insights" }).click(); await app.getByRole("button", { name: "View summary" }).click();
  await expect(app.getByRole("status")).toBeVisible(); await app.waitForTimeout(1200);
  await second.cues.getByRole("button", { name: "Stop recording" }).click();
  await page.getByRole("button", { name: "Use this take" }).click();
  await expect(page.getByRole("link", { name: "Continue to voiceover" })).toBeVisible({ timeout: 60_000 });
  await shot(page, "capture-all-ready");

  // Changing one scene's steps marks only that scene. Changing its words marks none.
  await save([{ ...contacts, narration: "New words." }, insights]); await page.reload();
  await expect(page.getByRole("button", { name: /1\. Find a contact Ready/ })).toBeVisible();
  await save([{ ...contacts, narration: "New words.", steps: ["Open Contacts", "Open Mateo Ruiz"] }, insights]); await page.reload();
  await expect(page.getByRole("button", { name: /1\. Find a contact Script changed, record again/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /2\. Read the summary Ready/ })).toBeVisible();
  await expect(page.getByText("The steps changed after you recorded this")).toBeVisible();
  await shot(page, "capture-stale");
  expect(errors).toEqual([]);
});

test("sharing stops halfway, the page reloads, the upload drops, and the take survives", async ({ page, context }) => {
  startChecker();
  const { save, url } = await setUp(page);
  await save([scene("Find a contact", ["Open Contacts"], "")]);
  const app = await context.newPage(); await app.goto(APP);
  await page.bringToFront(); await page.goto(url);
  const { cues, start } = await begin(page); await start.click();
  await expect(cues.getByRole("timer")).toBeVisible();
  await useContacts(app);
  // Closing the shared tab ends the track exactly as the browser's own "Stop sharing" button does.
  await app.close();
  await expect(page.getByText("Sharing stopped, so the recording ended there.")).toBeVisible();

  page.on("dialog", (d) => void d.accept());
  await page.reload();
  await expect(page.getByText("A take of this scene is saved in this browser")).toBeVisible();
  await shot(page, "capture-saved-take");
  await page.getByRole("button", { name: "Watch it" }).click();
  await expect(page.getByRole("heading", { name: "Watch it back" })).toBeVisible();
  let drops = 0;
  await page.route("**/upload/resumable/**", (r) => (r.request().method() === "PATCH" ? (drops++, r.abort("connectionreset")) : r.continue()));
  await page.getByRole("button", { name: "Use this take" }).click();
  await expect(page.getByText("The connection dropped during the upload.")).toBeVisible({ timeout: 30_000 });
  expect(drops).toBeGreaterThan(1);
  await shot(page, "capture-upload-failed");
  await page.unroute("**/upload/resumable/**");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel("Recording of Find a contact")).toBeVisible({ timeout: 60_000 });
});

test("upload an existing file; a blank one is rejected with the reason", async ({ page }) => {
  startChecker();
  const { save, url } = await setUp(page);
  await save([scene("Find a contact", ["Open Contacts"], "")]);
  await page.goto(url);
  const pick = page.getByLabel("Upload a screen recording");
  await pick.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByText("Use a MOV, MP4 or WebM screen recording.")).toBeVisible();
  const { execFileSync } = await import("node:child_process");
  const blank = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=white:s=1280x720:r=30:d=4", "-c:v", "libvpx", "-f", "webm", "-"]);
  await pick.setInputFiles({ name: "blank.webm", mimeType: "video/webm", buffer: blank });
  await page.getByRole("button", { name: "Use this take" }).click();
  await expect(page.getByText("This recording is blank.")).toBeVisible({ timeout: 60_000 });
  await shot(page, "capture-failed");
  await pick.setInputFiles("../../workers/media/src/ingest/fixtures/mediarecorder-plain.webm");
  await page.getByRole("button", { name: "Use this take" }).click();
  await expect(page.getByLabel("Recording of Find a contact")).toBeVisible({ timeout: 60_000 });
});
