import { spawn, type ChildProcess } from "node:child_process";
import { expect, test } from "@playwright/test";
import { admin, forgetWorkers, newProject, signUp, watchConsole } from "./planning-helpers.ts";

/** The whole product in one sitting, through the pages only, with the media worker running as its own process. */
const root = new URL("../../..", import.meta.url).pathname;
const footage = `${root}workers/media/src/ingest/fixtures/mediarecorder-plain.webm`;
let worker: ChildProcess;
test.beforeAll(async () => {
  await forgetWorkers();
  worker = spawn(process.execPath, ["--env-file=.env", "--import", "tsx", "workers/media/src/main.ts"], { cwd: root, stdio: process.env.DEBUG_E2E ? "inherit" : "ignore" });
});
test.afterAll(async () => { worker.kill("SIGTERM"); await forgetWorkers(); });

test("address, script, recordings, finished video, funding review", async ({ page, browser }) => {
  test.setTimeout(600_000);
  const errors = watchConsole(page), shot = (n: string) => page.screenshot({ path: `test-results/shots/journey-${n}.png`, fullPage: true });
  await signUp(page);
  const project = await newProject(page, { address: "harbor.demo-app.dev", workflow: "Open contacts and find a client", audience: "Studio owners", cta: "Start free", seconds: 30 });

  await page.goto(`${project}/storyboard`);
  await page.getByRole("button", { name: "Start my outline" }).click();
  const scenes = page.getByRole("list", { name: "Scenes in order" }).getByRole("listitem");
  await expect(scenes.first()).toBeVisible();
  // Two scenes are enough to prove the path.
  for (let n = await scenes.count(); n > 2; n--) await page.getByRole("region", { name: `Scene ${n}`, exact: true }).getByRole("button", { name: /^Delete/ }).click();
  await expect(scenes).toHaveCount(2);
  for (const [i, words] of ["Your clients are spread across three inboxes.", "Here they are in one list."].entries()) {
    const s = page.getByRole("region", { name: `Scene ${i + 1}`, exact: true });
    await s.getByLabel("What the voice says").fill(words);
    await s.getByRole("textbox", { name: "Step 1" }).fill(i ? "Open Contacts" : "Show the dashboard");
  }
  await page.getByRole("button", { name: "Approve script" }).click();
  const ask = page.getByRole("dialog");
  if (await ask.isVisible({ timeout: 3000 }).catch(() => false)) { for (const c of await ask.getByRole("checkbox").all()) await c.check(); await ask.getByRole("button", { name: "Approve script" }).click(); }
  await expect(page).toHaveURL(/\/capture$/);

  for (let i = 0; i < 2; i++) {
    await page.goto(`${project}/capture`);
    // Choosing a file before the page is interactive does nothing, so try until the take appears.
    const use = page.getByRole("button", { name: "Use this take" });
    await expect(async () => { await page.getByLabel("Upload a screen recording").setInputFiles(footage); await expect(use).toBeVisible({ timeout: 2000 }); }).toPass({ timeout: 30_000 });
    await use.click();
    await expect(page.getByLabel(/^Recording of /)).toBeVisible({ timeout: 90_000 });
  }
  await shot("recorded");
  await page.goto(project);
  await expect(page.getByRole("link", { name: /Record your screen ?, done/ })).toBeVisible();

  await page.goto(`${project}/review`);
  await page.getByRole("button", { name: "Make a silent version" }).click();
  await expect(page.getByRole("heading", { name: "Version 1" })).toBeVisible({ timeout: 300_000 });
  await page.getByLabel("Company").fill("Harbor"); await page.getByLabel("Your name").fill("Avery Lund"); await page.getByLabel("Stage").selectOption("revenue");
  await page.getByLabel(/I agree to share this one video/).check();
  await page.getByRole("button", { name: "Submit for funding review" }).click();
  await expect(page.getByText("Nobody has started a review yet", { exact: false })).toBeVisible();
  await shot("submitted");

  // The reviewer sees this video, and only after being appointed.
  const reviewer = await (await browser.newContext()).newPage();
  await signUp(reviewer);
  await reviewer.goto("/submissions"); await expect(reviewer.getByRole("heading", { name: "Page not found" })).toBeVisible();
  const email = (await reviewer.locator("aside p[title]").first().getAttribute("title").catch(() => null)) ?? (await (async () => { await reviewer.goto("/projects"); return reviewer.locator("aside p[title]").first().getAttribute("title"); })());
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  await admin.from("reviewers").insert({ user_id: data.users.find((u) => u.email === email)!.id });
  await reviewer.goto("/submissions");
  const card = reviewer.getByRole("listitem").filter({ has: reviewer.getByRole("heading", { name: "Harbor" }) }).last();
  await expect.poll(() => card.locator("video").evaluate((v) => (v as HTMLVideoElement).videoWidth), { timeout: 20_000 }).toBe(1920);
  await reviewer.screenshot({ path: "test-results/shots/journey-reviewer.png", fullPage: true });
  await card.getByRole("button", { name: "Start review" }).click();
  await page.reload(); await expect(page.getByText("Nobody has started a review yet", { exact: false })).toHaveCount(0);
  await reviewer.goto(project); await expect(reviewer.getByRole("heading", { name: "Page not found" })).toBeVisible();
  expect(errors).toEqual([]);
});
