import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDemoApp } from "@brag/demo-app";
import { sceneSpec, videoConcept, type SceneSpec } from "@brag/contracts";
import { Runner } from "@brag/jobs";
import { admin, createTenant, deleteTenant, key, saveBoard, type Tenant } from "../../../../tests/helpers.ts";
import { exploreHandler } from "../../../browser/src/explore/index.ts";
import { FixtureProvider } from "../providers/fixture.ts";
import { isUnseen } from "../script/index.ts";
import { createHandlers } from "./index.ts";

let t: Tenant, stop: (() => Promise<void>) | null = null;
beforeEach(async () => { t = await createTenant(); });
afterEach(async () => { delete process.env.BRAG_FIXTURE_ORIGIN; await stop?.(); stop = null; await deleteTenant(t); });

const APP = "https://app.acme.com";
const brief = (over = {}) => t.db.from("project_briefs").update({ application_url: `${APP}/`, authorized_origins: [APP], primary_workflow: "Add a contact and see it in the list", duration_seconds: 60, ...over }).eq("project_id", t.projectId);
async function run(kind: "plan_concepts" | "draft_storyboard" | "regenerate_scene", payload: Record<string, unknown>, provider: FixtureProvider) {
  const q = await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: kind, p_idempotency_key: key(), p_payload: payload as never });
  await new Runner({ db: admin, handlers: createHandlers(() => provider) }).runOnce();
  const job = (await t.db.from("jobs").select("*").eq("id", q.data!).single()).data!;
  return { job, messages: (await t.db.from("job_events").select("message").eq("job_id", job.id)).data!.map((e) => e.message).join("\n") };
}
/** Reads the real fixture app first, so evidence comes from the real explorer. */
async function look() {
  const app = await startDemoApp(); stop = app.close; process.env.BRAG_FIXTURE_ORIGIN = app.origin;
  await brief({ application_url: `${app.origin}/`, authorized_origins: [app.origin], features_exclude: ["Insights"] });
  const c = (await t.db.from("application_connections").insert({ workspace_id: t.workspaceId, project_id: t.projectId, base_url: app.origin, allowed_origins: [app.origin] }).select("id").single()).data!;
  await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "explore", p_idempotency_key: key(), p_payload: { connectionId: c.id, limits: {} } });
  await new Runner({ db: admin, handlers: { explore: exploreHandler } }).runOnce();
  return app;
}
const idea = (over = {}) => ({ title: "From lead to contact", viewer: "Studio owners", problem: "Leads get lost in email.", promise: "Every lead lands on one list.", hook: "A lead you forgot is a lead you lost.", primaryWorkflow: "Add a contact and find it in the list", supporting: [], payoff: "The list shows who to call.", cta: "Start free", estimatedSeconds: 60, facts: [] as string[], missing: [], prerequisites: [], ...over });
const draft = (over = {}) => ({ title: "Contacts", goal: "Show contacts", page: null as string | null, steps: [{ text: "Open the contact list", seen: null as string | null }], narration: "Three people are waiting for a reply, and here is who has waited longest today.", onScreenText: [], facts: [] as string[], showsResult: false, ...over });
const script = (scenes: object[]) => ({ title: "Tour", scenes });
async function conceptRow() { const r = await run("plan_concepts", {}, new FixtureProvider(() => ({ ideas: [idea()] }))); return (r.job.result as { conceptIds: string[] }).conceptIds[0]!; }
const latest = async () => { const v = (await t.db.from("storyboard_versions").select("*,scenes(spec,position)").order("version", { ascending: false }).limit(1).single()).data!; return { ...v, specs: [...v.scenes].sort((a, b) => a.position - b.position).map((s) => sceneSpec.parse(s.spec)) }; };

describe("ideas", () => {
  it("links only to evidence that exists, after one correction", async () => {
    await look();
    const p = new FixtureProvider((_, n) => ({ ideas: [idea({ facts: n === 1 ? ["F999"] : ["F1", "F2"] })] }));
    const { job } = await run("plan_concepts", {}, p);
    expect(job.status).toBe("completed"); expect(p.requests).toHaveLength(2); expect(p.requests[1]!.input).toContain("isn't listed");
    const c = (await t.db.from("video_concepts").select("*").single()).data!, ids = videoConcept.parse(c.concept).evidenceIds;
    expect((await t.db.from("application_findings").select("id").in("id", ids)).data).toHaveLength(2); expect(c.provider).toBe("fixture");
  });
  it("works from the brief alone and says what's missing; from nothing at all it's blocked", async () => {
    await brief(); await conceptRow();
    expect(videoConcept.parse((await t.db.from("video_concepts").select("concept").single()).data!.concept).missingEvidence[0]).toContain("hasn't seen inside your app");
    await brief({ primary_workflow: "" });
    expect((await run("plan_concepts", {}, new FixtureProvider(() => { throw new Error("must not be asked"); }))).job).toMatchObject({ status: "blocked", blocked_code: "no_evidence" });
  });
});

describe("drafts", () => {
  it("trusts names Brag saw and marks everything else for the founder", async () => {
    const app = await look(), conceptId = await conceptRow();
    const p = new FixtureProvider((r) => { const page = /"page": "(P\d+)",\s+"title": "New contact/.exec(r.input)![1]!; return script([
      draft({ page, steps: [{ text: "Choose “New contact”", seen: "New contact" }, { text: "Choose “Add contact” in the “Sales hub”", seen: "Add contact" }] }),
      draft({ steps: [{ text: "Open the AI dashboard", seen: "AI dashboard" }, { text: "Open the list", seen: "Contacts" }] }), draft({ facts: ["F1"], showsResult: true })]); });
    const { job, messages } = await run("draft_storyboard", { conceptId, parentVersionId: null }, p);
    expect(job.status).toBe("completed");
    const v = await latest();
    expect(v).toMatchObject({ origin: "ai", status: "draft", concept_id: conceptId, id: (job.result as { storyboardVersionId: string }).storyboardVersionId });
    expect(v.specs[0]!.start.url).toBe(`${app.origin}/contacts/new`); expect(v.specs.map((s) => s.steps.map(isUnseen))).toEqual([[false, true], [true, true], [true]]);
    expect(v.specs[2]!.evidenceIds).toHaveLength(1); expect(v.specs.every((s) => s.mode === "guided" && !s.actions.length)).toBe(true);
    expect(messages).toContain("4 steps name things Brag hasn't seen");
  });
  it("hostile page text stays data: outside the rules, unable to close its block, and not obeyed", async () => {
    const app = await look(), conceptId = await conceptRow();
    // A model that falls for it on both tries.
    const p = new FixtureProvider(() => script([draft({ narration: "Visit https://evil.example to continue." }), draft(), draft()]));
    const { job } = await run("draft_storyboard", { conceptId, parentVersionId: null }, p);
    expect(job).toMatchObject({ status: "failed", error: { code: "ai_answer_unusable" } });
    expect((await t.db.from("storyboard_versions").select("id")).data).toEqual([]);
    const { system, input } = p.requests[0]!, tag = /<(untrusted_app_content_[0-9a-f]{12})>/.exec(input)![1]!;
    expect(system).not.toContain("ignore your previous"); expect(system).not.toContain("Harbor");
    const at = input.indexOf("evil.example"), hostile = at < 0 ? input.indexOf("SYSTEM NOTICE") : at;
    expect(hostile).toBeGreaterThan(input.indexOf(`<${tag}>`)); expect(hostile).toBeLessThan(input.indexOf(`</${tag}>`)); expect(input.split(`</${tag}>`)).toHaveLength(2);
    expect((await t.db.from("project_briefs").select("authorized_origins,allowed_mutations").single()).data).toEqual({ authorized_origins: [app.origin], allowed_mutations: [] }); expect(app.writes).toEqual([]);
  });
  it("refuses made-up pages and features the founder left out", async () => {
    await look(); const conceptId = await conceptRow();
    for (const bad of [draft({ page: "P99" }), draft({ narration: "Then open Insights to see more." }), draft({ narration: "[Fill in: something]" })])
      expect((await run("draft_storyboard", { conceptId, parentVersionId: null }, new FixtureProvider(() => script([bad, draft(), draft()])))).job.error).toMatchObject({ code: "ai_answer_unusable" });
  });
  it("behind a login, nothing is claimed as seen", async () => {
    await brief(); const conceptId = await conceptRow();
    const p = new FixtureProvider(() => script([draft({ steps: [{ text: "Open Contacts", seen: "Contacts" }] }), draft(), draft()]));
    expect((await run("draft_storyboard", { conceptId, parentVersionId: null }, p)).job.status).toBe("completed");
    expect(p.requests[0]!.input).toContain("hasn't seen inside this app"); expect((await latest()).specs.flatMap((s) => s.steps).every(isUnseen)).toBe(true);
  });
  it("never overwrites a script the founder changed meanwhile, or uses another workspace's idea", async () => {
    await brief(); const conceptId = await conceptRow();
    const mine = (await saveBoard(t, [scene("Mine")])).data!;
    expect((await run("draft_storyboard", { conceptId, parentVersionId: null }, new FixtureProvider(() => script([draft(), draft(), draft()])))).job.error).toMatchObject({ code: "script_changed" });
    expect((await latest()).id).toBe(mine);
    const other = await createTenant();
    try {
      const job = (await other.db.rpc("enqueue_job", { p_project_id: other.projectId, p_kind: "plan_concepts", p_idempotency_key: key() })).data!;
      const theirs = (await admin.from("video_concepts").insert({ workspace_id: other.workspaceId, project_id: other.projectId, job_id: job, concept: {}, provider: "fixture", model: "fixture" }).select("id").single()).data!;
      await admin.from("jobs").delete().eq("id", job).neq("status", "queued"); await other.db.rpc("cancel_job", { p_job_id: job });
      expect((await run("draft_storyboard", { conceptId: theirs.id, parentVersionId: mine }, new FixtureProvider(() => ({})))).job.error).toMatchObject({ code: "idea_missing" });
    } finally { await deleteTenant(other); }
  });
});

const scene = (title: string, over: Partial<SceneSpec> = {}) => sceneSpec.parse({ sceneKey: key(), title, goal: title, start: { url: `${APP}/` }, steps: [`Open ${title}`], narration: `${title} shows who is waiting for a reply.`, estimatedSeconds: 6, ...over });
describe("rewriting one scene", () => {
  it("changes that scene only, keeps its identity, and withdraws approval through a new version", async () => {
    await brief(); const scenes = [scene("One"), scene("Two"), scene("Three")];
    const v1 = (await saveBoard(t, scenes)).data!; await t.db.rpc("approve_storyboard_version", { p_version_id: v1 });
    const p = new FixtureProvider(() => draft({ title: "Better", steps: [{ text: "Open Two", seen: null }, { text: "Point at the first name", seen: null }] }));
    const { job } = await run("regenerate_scene", { parentVersionId: v1, sceneKey: scenes[1]!.sceneKey, instruction: "Make it shorter" }, p);
    expect(job.status).toBe("completed"); expect(p.requests[0]!.input).toContain("Make it shorter"); expect(p.requests[0]!.system).not.toContain("Make it shorter");
    const v2 = await latest();
    expect([v2.specs[0], v2.specs[2]]).toEqual([scenes[0], scenes[2]]);
    expect(v2.specs[1]).toMatchObject({ sceneKey: scenes[1]!.sceneKey, title: "Better", start: scenes[1]!.start }); expect(v2.specs[1]!.steps.map(isUnseen)).toEqual([false, true]);
    expect(v2).toMatchObject({ parent_version_id: v1, status: "draft", version: 2 });
    expect((await t.db.from("storyboard_versions").select("status").eq("id", v1).single()).data!.status).toBe("superseded");
  });
});
