import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

const answer = `1. PITCH
One line: Harbor keeps contacts in one place.
2. PROJECT
Project name: Harbor contacts
Your app's web address: https://app.harbor.com
Who is it for? Owners of small firms
What should the video show?: Open contacts, click Add, save
Features to emphasize:
- Fast add
Tone: Friendly
3. BRAND KIT
Brand kit name: Harbor
Accent color: #1658CD
Background color: #FAFAF7
Text color: #1B2B6B
4. SCRIPT AND RECORDING GUIDE
Scene 1: The problem
Start at: https://app.harbor.com/
Steps to follow:
1. Show the home page
Narration: "Contacts get lost."
Scene 2: The result
Start at: https://app.harbor.com/contacts
Steps to follow:
1. Rest on the list
Narration: "Every contact, one place."`;

test("copy the prompt, bring the answer back, and speak a vision", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  // FIXTURE: a stand-in for the browser's speech recognition, which needs a real microphone and an online service.
  await page.addInitScript(() => {
    class Fake {
      onresult: ((e: unknown) => void) | null = null; onend: (() => void) | null = null;
      start() { setTimeout(() => this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "Show how fast adding a contact is. No billing pages." }], { isFinal: true })] }), 100); }
      stop() { this.onend?.(); }
    }
    Object.assign(window, { SpeechRecognition: Fake, webkitSpeechRecognition: Fake });
  });
  await page.goto("/signup");
  await page.getByLabel("Email").fill(`e2e-${randomUUID()}@brag.test`);
  await page.getByLabel("Password").fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.goto("/projects/new");

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy the prompt" }).click();
  await expect(page.getByText("Copied. Paste it into your AI.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("4. SCRIPT AND RECORDING GUIDE");

  await page.getByLabel("Upload your AI's answer").setInputFiles({ name: "harbor.md", mimeType: "text/markdown", buffer: Buffer.from(answer) });
  await expect(page.getByText(/Filled in the project details, your brand, a 2-scene script/)).toBeVisible();
  await expect(page.getByLabel("Your app's web address")).toHaveValue("https://app.harbor.com");
  await expect(page.getByLabel("Project name")).toHaveValue("Harbor contacts");

  await page.getByRole("button", { name: "Record my vision" }).click();
  await expect(page.getByLabel("Your vision, in your words")).toHaveValue(/No billing pages\./);
  await page.getByRole("button", { name: "Stop recording" }).click();
  await page.getByRole("button", { name: "Brag, surprise me" }).click();
  await page.screenshot({ path: "test-results/shots/brief-new.png", fullPage: true });
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page).toHaveURL(/\/storyboard$/);
  await expect(page.getByText("Version 1", { exact: false }).first()).toBeVisible();
  await page.screenshot({ path: "test-results/shots/brief-script.png", fullPage: true });

  await page.goto(page.url().replace(/\/storyboard$/, ""));
  await expect(page.getByLabel("Your vision, in your words")).toHaveValue(/No billing pages\./);
  await expect(page.getByRole("button", { name: "Brag, surprise me" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Brand", { exact: true })).not.toHaveValue("");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  expect(errors).toEqual([]);
});
