import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/${name}.png`, fullPage: true });
async function signUp(page: Page) {
  await page.goto("/signup");
  await page.getByLabel("Email").fill(`e2e-${randomUUID()}@brag.test`);
  await page.getByLabel("Password").fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
}

test("create, edit and reopen a project; other tenants can't open it", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/projects"); await expect(page).toHaveURL(/\/login$/);
  await signUp(page);
  await expect(page.getByRole("heading", { name: "Make your first walkthrough" })).toBeVisible();
  await shot(page, "empty");

  await page.goto("/brand");
  await page.getByLabel("Name").fill("Northline");
  await page.getByLabel("Opening line").fill("Meet Northline");
  await page.getByRole("button", { name: "Create brand kit" }).click();
  await expect(page.locator("summary", { hasText: "Northline" })).toBeVisible();
  await shot(page, "brand");

  await page.goto("/projects/new");
  await page.getByText("Let your AI gather this for you").click();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy prompt" }).click();
  await expect(page.getByText("Copied", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("4. SCRIPT AND RECORDING GUIDE");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Enter your app's web address")).toBeVisible();
  await page.getByLabel("Your app's web address").fill("http://169.254.169.254/latest");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Only https:// addresses are supported.")).toBeVisible();
  await page.getByLabel("Your app's web address").fill("app.northline.com/home");
  await page.getByLabel("Who is it for?").fill("Studio owners");
  await shot(page, "new");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "northline.com" })).toBeVisible();
  await page.getByText("More options").click();
  await page.getByLabel("Brand kit").selectOption({ label: "Northline" });
  const url = page.url();

  await page.getByLabel("What should the video show?").fill("Send a proposal");
  await page.getByLabel("Target length").fill("120");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.goto("/projects");
  await page.getByRole("link", { name: "northline.com" }).click();
  await expect(page.getByLabel("What should the video show?")).toHaveValue("Send a proposal");
  await page.getByText("More options").click();
  await expect(page.getByLabel("Target length")).toHaveValue("120");
  await shot(page, "project");
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByText("No worker is online. Jobs will wait in the queue.").first()).toBeVisible();
  await shot(page, "settings");

  const other = await (await browser.newContext()).newPage();
  await signUp(other); await other.goto(url);
  await expect(other.getByRole("heading", { name: "Page not found" })).toBeVisible();

  await page.goto(url);
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("heading", { name: "Make your first walkthrough" })).toBeVisible();
  expect(errors).toEqual([]);
});
test("landing and small screens", async ({ page }) => {
  await page.goto("/"); await shot(page, "landing");
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "landing-phone");
});
