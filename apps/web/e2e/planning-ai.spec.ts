import { expect, test } from "@playwright/test";
import { Runner } from "@brag/jobs";
import { FixtureProvider } from "../../../workers/ai/src/providers/fixture.ts";
import { createHandlers } from "../../../workers/ai/src/handlers/index.ts";
import { admin, forgetWorkers, newProject, shot, signUp } from "./planning-helpers.ts";

/** FIXTURE: canned answers stand in for an AI provider. The worker, checks, database and pages are real. */
const fixtureIdea = (title: string) => ({ title, viewer: "Studio owners", problem: "Leads get lost in email.", promise: "Every lead lands on one list.", hook: "The lead you forgot is the one your competitor called.", primaryWorkflow: "Add a lead and find it on the list",
  supporting: [], payoff: "The list shows who to call first.", cta: "Start free", estimatedSeconds: 60, facts: [], missing: [], prerequisites: ["Two or three made-up leads"] });
const fixtureScene = (title: string, narration: string, showsResult = false) => ({ title, goal: title, page: null, steps: [{ text: `Show ${title.toLowerCase()}`, seen: null }], narration, onScreenText: [], facts: [], showsResult });
const provider = new FixtureProvider(({ schemaName }) => schemaName === "video_ideas" ? { ideas: [fixtureIdea("Never lose a lead"), fixtureIdea("From inbox to call list"), fixtureIdea("Who to call first")] }
  : schemaName === "video_script" ? { title: "Never lose a lead", scenes: [fixtureScene("The inbox", "Somewhere in this inbox is a client who has been waiting since Monday."), fixtureScene("The new lead", "Type a name and a company, and the lead is on the list before the kettle boils."), fixtureScene("The call list", "The one who has waited longest is at the top, so you always know who to call.", true)] }
  : fixtureScene("The new lead, shorter", "A name, a company, and that lead has a place to live."));

let runner: Runner, running: Promise<void>;
test.beforeAll(async () => { await forgetWorkers(); runner = new Runner({ db: admin, handlers: createHandlers(() => provider), pollMs: 300 }); running = runner.run(); });
test.afterAll(async () => { runner.stop(); await running; await forgetWorkers(); });

test("with AI: pick an idea, get a full draft, confirm its steps, rewrite one scene", async ({ page }) => {
  await signUp(page);
  const project = await newProject(page, { address: "app.northline.com", workflow: "Add a lead and find it on the list" });
  await page.goto(`${project}/storyboard`);
  await expect(page.getByRole("button", { name: "Write it myself" })).toBeVisible(); await shot(page, "ai-start");
  await page.getByRole("button", { name: "Get ideas" }).click();
  await expect(page.getByRole("button", { name: "Write this script" })).toHaveCount(3, { timeout: 20_000 }); await shot(page, "ideas");
  await page.getByRole("button", { name: "Write this script" }).first().click();
  const scenes = page.getByRole("list", { name: "Scenes in order" }).getByRole("listitem"); await expect(scenes).toHaveCount(3, { timeout: 20_000 });

  // Nothing in this app was seen, so every step waits for the founder.
  await expect(page.getByText("Brag hasn't seen this in your app.")).toHaveCount(3); await shot(page, "draft");
  await page.getByRole("button", { name: "Approve script" }).click(); await expect(page.getByText("A few things need your attention")).toBeVisible();
  for (let n = 3; n > 0; n--) await page.getByRole("button", { name: "It's right" }).first().click();

  const second = page.getByRole("region", { name: "Scene 2", exact: true });
  await second.getByRole("button", { name: "Rewrite with AI" }).click(); await second.getByLabel("What should change?").fill("Shorter"); await second.getByRole("button", { name: "Rewrite this scene" }).click();
  await expect(second.getByLabel("Scene 2 title")).toHaveValue("The new lead, shorter", { timeout: 20_000 });
  await expect(page.getByRole("region", { name: "Scene 1", exact: true }).getByLabel("Scene 1 title")).toHaveValue("The inbox"); await expect(page.getByText("Brag hasn't seen this in your app.")).toHaveCount(1);
  await second.getByRole("button", { name: "It's right" }).click();
  await page.getByRole("button", { name: "Approve script" }).click(); await page.getByRole("dialog").getByRole("checkbox").check(); await page.getByRole("dialog").getByRole("button", { name: "Approve script" }).click();
  await expect(page).toHaveURL(/\/capture$/);
});
