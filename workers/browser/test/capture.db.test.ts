import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDemoApp } from "@brag/demo-app";
import { timeline, type SceneSpec } from "@brag/contracts";
import { loadArtifact, Runner } from "@brag/jobs";
import { admin, createTenant, deleteTenant, key, saveBoard, scene, type Tenant } from "../../../tests/helpers.ts";
import { createCaptureHandler, createRehearseHandler } from "../src/index.ts";

let t: Tenant, app: Awaited<ReturnType<typeof startDemoApp>>;
beforeEach(async () => { t = await createTenant(); app = await startDemoApp(); process.env.BRAG_FIXTURE_ORIGIN = app.origin; });
afterEach(async () => { await deleteTenant(t); await app.close(); delete process.env.BRAG_FIXTURE_ORIGIN; });

const textbox = (name: string) => ({ by: "label" as const, text: name, exact: true });
const button = (name: string) => ({ by: "role" as const, role: "button" as const, name, exact: true });
const addContact = (over: Partial<SceneSpec> = {}) => scene({
  title: "Add a contact", start: { url: `${app.origin}/contacts/new`, state: "" },
  preconditions: [{ kind: "assertVisible", target: { by: "role", role: "heading", name: "New contact", exact: true }, timeoutMs: 3000 }],
  actions: [
    { kind: "fill", target: textbox("Full name"), value: "Jordan Vale" },
    { kind: "fill", target: textbox("Company"), value: "Juniper Freight" },
    { kind: "select", target: textbox("Stage"), option: "Proposal" },
    { kind: "click", target: button("Add contact") },
  ],
  completion: [{ kind: "assertText", target: { by: "role", role: "status", name: "Contact added", exact: false }, text: "Contact added", match: "contains", timeoutMs: 5000 }],
  ...over,
});

async function run(spec: SceneSpec, { kind = "capture_scene" as "capture_scene" | "rehearse_scene", allow = ["Add contact"] } = {}) {
  const brief = await t.db.from("project_briefs").update({
    application_url: `${app.origin}/`, authorized_origins: [app.origin],
    allowed_mutations: allow.map((label) => ({ label, origin: app.origin, reset: "Restart the test app" })),
  }).eq("project_id", t.projectId);
  expect(brief.error).toBeNull();
  const version = (await saveBoard(t, [spec])).data!;
  expect((await t.db.rpc("approve_storyboard_version", { p_version_id: version })).error).toBeNull();
  const id = (await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: kind, p_idempotency_key: key(), p_storyboard_version_id: version, p_scene_key: spec.sceneKey })).data!;
  await new Runner({ db: admin, handlers: { capture_scene: createCaptureHandler(), rehearse_scene: createRehearseHandler() } }).runOnce();
  const job = (await t.db.from("jobs").select().eq("id", id).single()).data!;
  const runs = (await t.db.from("scene_runs").select().eq("job_id", id)).data!;
  return { job, runs };
}

describe("automated capture of the fixture app", () => {
  it("performs the approved steps, checks the result and saves real footage for that scene", async () => {
    const spec = addContact();
    const { job, runs } = await run(spec);
    expect(job).toMatchObject({ status: "completed" });
    expect(app.writes).toEqual(["POST /contacts"]);
    expect(runs).toMatchObject([{ mode: "capture", outcome: "passed", scene_key: spec.sceneKey }]);
    const video = await loadArtifact(admin, job, runs[0]!.video_artifact_id!);
    expect(video.row).toMatchObject({ kind: "scene_video", mime_type: "video/mp4", width: 1920, height: 1080 });
    expect(video.row.duration_ms).toBeGreaterThan(3000);
    const events = timeline.parse(runs[0]!.timeline);
    const actions = events.filter((e) => e.type === "action");
    expect(actions.map((e) => e.kind)).toEqual(["fill", "fill", "select", "click"]);
    expect(actions.every((e) => e.point && e.box && e.endMs <= video.row.duration_ms! + 500)).toBe(true);
    expect(events.filter((e) => e.type === "assertion")).toMatchObject([{ passed: true }]);
  });

  it("rehearses without recording", async () => {
    const { job, runs } = await run(addContact(), { kind: "rehearse_scene" });
    expect(job).toMatchObject({ status: "completed" });
    expect(runs).toMatchObject([{ mode: "rehearsal", outcome: "passed", video_artifact_id: null }]);
  });

  it("never clicks a control the user did not authorize", async () => {
    const { job, runs } = await run(addContact(), { allow: [] });
    expect(job).toMatchObject({ status: "failed", error: { code: "action_not_authorized" } });
    expect(app.writes).toEqual([]);
    expect(runs).toMatchObject([{ outcome: "failed", video_artifact_id: null, failure: { code: "action_not_authorized", actionIndex: 3 } }]);
    expect(runs[0]!.failure_artifact_id).not.toBeNull();
  });

  it("does not pass a take whose expected result never appears", async () => {
    const { job, runs } = await run(addContact({ completion: [{ kind: "assertVisible", target: { by: "text", text: "Invoice sent", exact: true }, timeoutMs: 500 }] }));
    expect(job).toMatchObject({ status: "failed", error: { code: "assertion_failed" } });
    expect(runs).toMatchObject([{ outcome: "failed", video_artifact_id: null }]);
  });

  it("stops before acting when the starting state is wrong", async () => {
    const { job } = await run(addContact({ preconditions: [{ kind: "assertVisible", target: { by: "text", text: "Empty workspace", exact: true }, timeoutMs: 500 }] }));
    expect(job).toMatchObject({ status: "failed", error: { code: "precondition_failed" } });
    expect(app.writes).toEqual([]);
  });

  it("refuses an ambiguous control", async () => {
    const ambiguous = await run(addContact({ start: { url: `${app.origin}/team`, state: "" }, preconditions: [], actions: [{ kind: "click", target: button("Details") }] }));
    expect(ambiguous.job).toMatchObject({ status: "failed", error: { code: "locator_ambiguous" } });
    expect(app.writes).toEqual([]);
  });

  it("blocks a scene that asks for masking instead of recording it unblurred", async () => {
    const masked = await run(addContact({ maskSelectors: [{ by: "testId", id: "email" }] }));
    expect(masked.job).toMatchObject({ status: "failed", error: { code: "mask_unverified" } });
    expect(app.writes).toEqual([]);
  });

  it("stops at a sign-in form instead of typing into it", async () => {
    const http = await import("node:http");
    const server = http.createServer((_, res) => { res.setHeader("content-type", "text/html"); res.end(`<h1>Welcome</h1><form><label>Email<input name="e"></label><label>Password<input type="password"></label></form>`); });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const demo = app; app = { ...demo, origin }; process.env.BRAG_FIXTURE_ORIGIN = origin;
    const { job } = await run(addContact({ start: { url: `${origin}/`, state: "" } }));
    app = demo; server.closeAllConnections(); server.close();
    expect(job).toMatchObject({ status: "blocked", blocked_code: "demo_login_required" });
  });

  it("is closed to accounts that weren't invited", async () => {
    const open = t;
    t = await createTenant({ free: true });
    const version = (await saveBoard(t, [addContact()])).data!;
    await t.db.rpc("approve_storyboard_version", { p_version_id: version });
    const refused = await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "capture_scene", p_idempotency_key: key(), p_storyboard_version_id: version, p_scene_key: (await t.db.from("scenes").select("scene_key").single()).data!.scene_key });
    expect(refused.error?.message).toBe("automation_invite_only");
    await deleteTenant(t);
    t = open;
  });

  describe("with a demo sign-in", () => {
    const login = { email: "demo@harbor.example", password: `pw-${key()}` };
    let open: typeof app;
    beforeEach(async () => { open = app; app = await startDemoApp(0, login); process.env.BRAG_FIXTURE_ORIGIN = app.origin; });
    afterEach(async () => { await app.close(); app = open; });

    const save = async (password: string) => {
      await t.db.from("project_briefs").update({ authorized_origins: [app.origin] }).eq("project_id", t.projectId);
      const c = await t.db.from("application_connections").insert({ workspace_id: t.workspaceId, project_id: t.projectId, base_url: `${app.origin}/`, allowed_origins: [app.origin] });
      expect(c.error).toBeNull();
      return t.db.rpc("set_demo_login", { p_project_id: t.projectId, p_login_url: `${app.origin}/login`, p_username: login.email, p_password: password });
    };

    it("signs in off camera and records the signed-in app without keeping the password anywhere readable", async () => {
      expect((await save(login.password)).error).toBeNull();
      const { job, runs } = await run(addContact());
      expect(job).toMatchObject({ status: "completed" });
      expect(runs).toMatchObject([{ mode: "capture", outcome: "passed" }]);
      expect(app.writes).toEqual(["POST /contacts"]);
      const events = (await t.db.from("job_events").select().eq("job_id", job.id)).data;
      expect(JSON.stringify([job, runs, events])).not.toContain(login.password);
      expect((await t.db.rpc("read_demo_login", { p_project_id: t.projectId })).error).not.toBeNull();
      expect((await t.db.rpc("demo_login_info", { p_project_id: t.projectId })).data).toMatchObject([{ username: login.email }]);
    });

    it("stops with a plain reason when the password is wrong", async () => {
      expect((await save("not-the-password")).error).toBeNull();
      const { job, runs } = await run(addContact());
      expect(job).toMatchObject({ status: "blocked", blocked_code: "demo_login_failed" });
      expect(runs).toEqual([]);
      expect(app.writes).toEqual([]);
    });

    it("keeps one workspace from saving, reading or removing another's sign-in", async () => {
      expect((await save(login.password)).error).toBeNull();
      const other = await createTenant();
      const args = { p_project_id: t.projectId, p_login_url: `${app.origin}/login`, p_username: "x", p_password: "y" };
      expect((await other.db.rpc("set_demo_login", args)).error).not.toBeNull();
      expect((await other.db.rpc("remove_demo_login", { p_project_id: t.projectId })).error).not.toBeNull();
      expect((await other.db.rpc("demo_login_info", { p_project_id: t.projectId })).data).toEqual([]);
      expect((await t.db.rpc("set_demo_login", { ...args, p_login_url: "https://elsewhere.example/login" })).error).not.toBeNull();
      await deleteTenant(other);
    });
  });
});
