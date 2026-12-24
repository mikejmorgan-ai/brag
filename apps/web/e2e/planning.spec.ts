import { expect, test, type Page } from "@playwright/test";
import { admin, forgetWorkers, newProject, shot, signUp, watchConsole } from "./planning-helpers.ts";

const scene = (page: Page, n: number) => page.getByRole("region", { name: `Scene ${n}`, exact: true });
const say = (page: Page, n: number) => scene(page, n).getByLabel("What the voice says");
const order = (page: Page) => page.getByRole("list", { name: "Scenes in order" }).getByRole("listitem");
const WORDS = [
  "You sent the invoice three weeks ago, and you still don't know whether anyone opened it.", "This is the invoice list, with everything you're owed at the top.",
  "Pick the client, add the hours, and the total works itself out.", "One button sends it, with a link your client can pay from.",
  "Two minutes later the invoice is marked as paid, and nobody had to chase it.",
];
test.beforeEach(forgetWorkers);

test("with no AI: from a new project to an approved script, then an edit withdraws approval", async ({ page }) => {
  const errors = watchConsole(page);
  await signUp(page);
  const project = await newProject(page, { address: "app.northline.com", workflow: "Create an invoice, send it, and see it marked as paid", audience: "Owners of small service firms", cta: "Start your free trial" });

  await page.goto(`${project}/map`);
  await expect(page.getByRole("button", { name: "Write it myself" })).toBeVisible(); await expect(page.getByText("Brag can't look at apps right now.")).toBeVisible();
  await shot(page, "map-empty");
  await page.goto(`${project}/storyboard`);
  await expect(page.getByText("This outline comes from your answers, not from AI.")).toBeVisible(); await expect(page.getByRole("button", { name: "Get ideas" })).toHaveCount(0);
  await shot(page, "start");
  await page.getByRole("button", { name: "Start my outline" }).click();
  await expect(order(page)).toHaveCount(6);
  await expect(scene(page, 1).getByText("the problem owners of small service firms have without your app")).toBeVisible();
  await expect(say(page, 1)).toHaveValue(""); await expect(say(page, 6)).toHaveValue("Start your free trial at northline.com.");
  await shot(page, "outline");

  // Unfilled prompts stop approval, and each is explained where it is.
  await page.getByRole("button", { name: "Approve script" }).click();
  await expect(page.getByText("A few things need your attention")).toBeVisible(); await expect(say(page, 1)).toBeFocused();
  await expect(page).toHaveURL(/\/storyboard$/); await shot(page, "refused");

  for (const [i, text] of WORDS.entries()) await say(page, i + 1).fill(text);
  await scene(page, 2).getByRole("textbox", { name: "Step 1" }).fill("Open Invoices");
  await scene(page, 2).getByRole("textbox", { name: "Step 1" }).press("Enter"); await page.keyboard.type("Point at the unpaid total");
  await expect(scene(page, 2).getByRole("textbox", { name: "Step 2" })).toHaveValue("Point at the unpaid total");
  await say(page, 1).fill(""); await expect(scene(page, 1).getByText("Fill in:")).toBeVisible(); await say(page, 1).fill(WORDS[0]!);
  await expect(page.getByText("Nothing left to fill in.")).toBeVisible();

  // Leaving with unsaved edits asks first.
  page.once("dialog", (d) => { expect(d.message()).toContain("Leave without saving?"); void d.dismiss(); });
  await page.getByRole("link", { name: "Settings" }).click(); await expect(page).toHaveURL(/\/storyboard$/);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  await page.reload(); await expect(say(page, 3)).toHaveValue(WORDS[2]!);

  await page.getByRole("button", { name: "Approve script" }).click();
  const dialog = page.getByRole("dialog"); await expect(dialog.getByRole("checkbox")).toHaveCount(1); await shot(page, "confirm");
  await expect(dialog.getByRole("button", { name: "Approve script" })).toBeDisabled();
  await dialog.getByRole("checkbox").check(); await dialog.getByRole("button", { name: "Approve script" }).click();
  await expect(page).toHaveURL(/\/capture$/);

  await page.goto(`${project}/storyboard`);
  await expect(page.getByText("Your script is approved")).toBeVisible(); await expect(page.getByRole("link", { name: "Record your screen" })).toBeVisible();
  await shot(page, "approved");
  await say(page, 2).fill("Everything you're owed, oldest first."); await expect(page.getByText("Saving will withdraw your approval")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Approve script" })).toBeVisible(); await expect(page.getByText("Your script is approved")).toHaveCount(0);
  const { data } = await admin.from("storyboard_versions").select("status,origin").eq("project_id", project.split("/").at(-1)!).order("version");
  expect(data).toEqual([{ status: "superseded", origin: "user" }, { status: "superseded", origin: "user" }, { status: "draft", origin: "user" }]);
  expect(errors).toEqual([]);
});

test("reorder by mouse and keyboard, add, duplicate, delete, and restore an earlier version", async ({ page }) => {
  await signUp(page);
  const project = await newProject(page, { address: "app.northline.com", workflow: "Add a lead then move it to Won", cta: "Start free" });
  await page.goto(`${project}/storyboard`); await page.getByRole("button", { name: "Start my outline" }).click();
  await expect(order(page)).toHaveText([/The problem/, /Where it starts/, /Add a lead/, /Move it to Won/, /The result/, /What to do next/]);

  const up = page.getByRole("button", { name: "Move scene 4 up" }); await up.focus(); await page.keyboard.press("Enter");
  await expect(order(page).nth(2)).toHaveText(/Move it to Won/); await expect(page.getByRole("button", { name: "Move scene 3 up" })).toBeFocused();
  await order(page).nth(2).dragTo(order(page).nth(3)); await expect(order(page).nth(3)).toHaveText(/Move it to Won/);

  await page.getByRole("button", { name: "Duplicate scene 3" }).click(); await expect(order(page).nth(3)).toHaveText(/Add a lead \(copy\)/);
  await page.getByRole("button", { name: "Delete scene 4" }).click(); await expect(order(page)).toHaveCount(6);
  await page.getByRole("button", { name: "Undo" }).click(); await expect(order(page)).toHaveCount(7); await page.getByRole("button", { name: "Delete scene 4" }).click();
  await page.getByRole("button", { name: "Add scene" }).click(); await expect(order(page).nth(6)).toHaveText(/New scene/);
  await scene(page, 1).getByLabel("Scene 1 title").fill("Leads get lost");
  await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();

  await page.getByText("Earlier versions (1)").click(); await page.getByRole("link", { name: "View version 1" }).click();
  await expect(page.getByText("You're looking at version 1")).toBeVisible(); await shot(page, "old-version");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(order(page)).toHaveCount(6); await expect(scene(page, 1).getByLabel("Scene 1 title")).toHaveValue("The problem");
  await expect(page.getByText("Earlier versions (2)")).toBeVisible();
});

test("a newer version saved elsewhere doesn't cost anyone their edits", async ({ page, context }) => {
  await signUp(page);
  const project = await newProject(page, { address: "app.northline.com", workflow: "Add a lead then move it to Won" });
  await page.goto(`${project}/storyboard`); await page.getByRole("button", { name: "Start my outline" }).click(); await expect(order(page)).toHaveCount(6);
  const other = await context.newPage(); await other.goto(`${project}/storyboard`);
  await say(other, 1).fill("From the other tab."); await other.getByRole("button", { name: "Save", exact: true }).click(); await expect(other.getByRole("button", { name: "Saved" })).toBeVisible();
  await say(page, 2).fill("From this tab."); await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("A newer version was saved while you were editing")).toBeVisible(); await expect(say(page, 2)).toHaveValue("From this tab."); await shot(page, "newer");
  await page.getByRole("button", { name: "Keep mine" }).click(); await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  await page.reload(); await expect(say(page, 2)).toHaveValue("From this tab."); await expect(page.getByText("Earlier versions (2)")).toBeVisible();

  // Going back in the browser can't be stopped, so the edits are offered again.
  await say(page, 3).fill("Typed, then gone."); await page.evaluate(() => { history.pushState(null, "", location.href); }); 
  page.once("dialog", (d) => void d.accept()); await page.goto(`${project}/storyboard`);
  await page.getByRole("button", { name: "Bring them back" }).click(); await expect(say(page, 3)).toHaveValue("Typed, then gone.");
});

test("small screens", async ({ page }) => {
  await signUp(page); const project = await newProject(page, { address: "app.northline.com", workflow: "Add a lead then move it to Won" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${project}/storyboard`); await page.getByRole("button", { name: "Start my outline" }).click(); await expect(order(page)).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390); await shot(page, "phone");
});
