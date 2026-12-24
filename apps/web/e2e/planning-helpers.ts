import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@brag/contracts";

const env = new URL("../../../.env", import.meta.url).pathname;
if (existsSync(env)) process.loadEnvFile(env);
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(process.env.SUPABASE_URL ?? "")) throw new Error("These tests need the local stack.");
export const admin = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
/** Workers are listed for 45 seconds after they stop, which would make a finished test's worker look online. */
export const forgetWorkers = async () => { await admin.from("workers").delete().neq("id", ""); };

export const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/planning-${name}.png`, fullPage: true });
export async function signUp(page: Page, base = "") {
  await page.goto(`${base}/signup`);
  await page.getByLabel("Email").fill(`e2e-${randomUUID()}@brag.test`);
  await page.getByLabel("Password").fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
}
export async function newProject(page: Page, o: { address: string; workflow: string; audience?: string; cta?: string; seconds?: number }, base = ""): Promise<string> {
  await page.goto(`${base}/projects/new`);
  await page.getByLabel("Your app's web address").fill(o.address);
  await page.getByLabel("What should the video show?").fill(o.workflow);
  await page.getByLabel("Who is it for?").fill(o.audience ?? "");
  await page.getByText("More options").click();
  await page.getByLabel("Call to action").fill(o.cta ?? "");
  await page.getByLabel("Target length").fill(String(o.seconds ?? 60));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  return page.url();
}
/** Fails the test on anything the browser complains about, including hydration mismatches. */
export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}
