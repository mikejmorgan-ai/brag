/** Separate from capture.spec.ts because browser flags apply to a whole file. Here the browser refuses to share. */
import { expect, test } from "@playwright/test";
import { scene, setUp, shot } from "./capture-helpers";

test.use({ channel: "chromium", launchOptions: { chromiumSandbox: process.getuid?.() !== 0, args: ["--use-fake-ui-for-media-stream=deny"] } });

test("a refused share explains itself and nothing is recorded", async ({ page }) => {
  const { save, url } = await setUp(page);
  await save([scene("Find a contact", ["Open Contacts"], "")]);
  await page.goto(url);
  const opened = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Record this scene" }).click();
  const cues = await opened;
  const choose = cues.getByRole("button", { name: "Choose what to record" });
  const refused = page.getByText("Nothing is being shared yet");
  await Promise.race([choose.click().catch(() => {}), refused.waitFor()]);
  await expect(refused).toBeVisible();
  await expect(page.getByRole("button", { name: "Record this scene" })).toBeVisible();
  await shot(page, "capture-denied");
});

test("without the floating window, cues stay on the page; whole-screen and length warnings", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, "documentPictureInPicture", { value: undefined }); });
  const { save, url } = await setUp(page);
  await save([scene("Find a contact", ["Open Contacts"], "")]);
  // FIXTURE: a drawn picture stands in for the shared screen, only to reach this page state.
  await page.addInitScript(() => { navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement("canvas"); c.width = 1280; c.height = 720; const g = c.getContext("2d")!; setInterval(() => { g.fillStyle = `hsl(${Date.now() / 20} 60% 50%)`; g.fillRect(0, 0, 1280, 720); }, 50); const s = c.captureStream(30); s.getVideoTracks()[0]!.getSettings = () => ({ displaySurface: "monitor" }); return s; };
    const now = performance.now.bind(performance); let skipped = 0;
    performance.now = () => now() + skipped; Object.assign(window, { fixtureSkip: (ms: number) => { skipped += ms; } }); });
  await page.goto(url);
  await page.getByRole("button", { name: "Record this scene" }).click();
  await expect(page.getByText("Keep your cues in sight")).toBeVisible();
  await expect(page.getByText("You're sharing your whole screen")).toBeVisible();
  await shot(page, "capture-side-by-side");
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open cues in a small window" }).click();
  await expect((await popup).getByRole("button", { name: "Record the whole screen anyway" })).toBeVisible();
  await (await popup).close();
  await page.getByRole("button", { name: "Record the whole screen anyway" }).click();
  await expect(page.getByRole("timer")).toBeVisible();
  // Jump the clock instead of recording for three minutes.
  const skip = (ms: number) => page.evaluate((n) => (window as unknown as { fixtureSkip: (n: number) => void }).fixtureSkip(n), ms);
  await skip(151_000);
  await expect(page.getByText("Recording stops by itself at 3:00.")).toBeVisible();
  await shot(page, "capture-long");
  await skip(30_000);
  await expect(page.getByText("The recording reached the 3-minute limit and stopped.")).toBeVisible();
});

test("a phone can't record but isn't stuck", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator.mediaDevices.constructor.prototype, "getDisplayMedia", { value: undefined, configurable: true }); delete (navigator.mediaDevices.constructor.prototype as { getDisplayMedia?: unknown }).getDisplayMedia; });
  const { save, url } = await setUp(page);
  await save([scene("Find a contact", ["Open Contacts"], "")]);
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(url);
  await expect(page.getByText("This browser can't record a screen")).toBeVisible();
  await expect(page.getByRole("button", { name: "Record this scene" })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "capture-phone");
});
