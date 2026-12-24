import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";
import { sceneSpec, type Database, type SceneSpec } from "@brag/contracts";

const root = new URL("../../..", import.meta.url).pathname;
if (existsSync(`${root}apps/web/.env.local`)) process.loadEnvFile(`${root}apps/web/.env.local`);
export const APP = "http://127.0.0.1:4630";
export const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/${name}.png`, fullPage: true });
const kids: ChildProcess[] = [];
let checking = false;
function start(args: string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, ["--import", "tsx", ...args], { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "inherit"] });
  kids.push(child);
}
/** FIXTURE app to record, on its own port. */
export async function startFixtureApp() {
  start(["fixtures/demo-app/main.ts"], { PORT: "4630" });
  await expect.poll(() => fetch(APP).then((r) => r.ok, () => false), { timeout: 20_000 }).toBe(true);
}
/** The real queue runner with the real recording check. */
export const startChecker = () => { if (!checking) start(["--env-file=.env", "workers/media/src/ingest/fixture-worker.ts"]); checking = true; };
export const stopAll = () => { for (const k of kids.splice(0)) k.kill(); checking = false; };

export const scene = (title: string, steps: string[], narration: string, over: Partial<SceneSpec> = {}): SceneSpec =>
  sceneSpec.parse({ sceneKey: randomUUID(), title, goal: `Show ${title.toLowerCase()}`, start: { url: `${APP}/`, state: "Signed in, on the dashboard" }, steps, narration, estimatedSeconds: 8, ...over });

/** Signs up in the browser, then saves a script as that same user through the same database functions the app uses. */
export async function setUp(page: Page) {
  const email = `e2e-${randomUUID()}@brag.test`, password = `pw-${randomUUID()}`;
  await page.goto("/signup");
  await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.goto("/projects/new");
  await page.getByLabel("Your app's web address").fill("app.northline.com");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  const projectId = page.url().split("/").at(-1)!;
  const db = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
  const signedIn = await db.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  let version: string | null = null;
  const save = async (scenes: SceneSpec[], approve = true) => {
    const v = await db.rpc("save_storyboard_version", { p_project_id: projectId, p_parent_id: version as string, p_storyboard: { title: "Tour", conceptId: null, scenes } });
    if (v.error) throw v.error;
    version = v.data;
    if (approve) { const a = await db.rpc("approve_storyboard_version", { p_version_id: version }); if (a.error) throw a.error; }
  };
  return { db, projectId, save, url: `/projects/${projectId}/capture` };
}
