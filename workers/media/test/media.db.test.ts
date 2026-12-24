import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { admin, createTenant, deleteTenant, type Tenant } from "../../../tests/helpers.ts";
import { calls, fixtureVoice } from "./fixture-voice.ts";
import { addRecording, approve, enqueue, getJob, guided, runJob, worker } from "./project.ts";
import { recordFixture } from "./record-fixture.ts";

let dir: string, clip: string, t: Tenant;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brag-footage-"));
  clip = await recordFixture(dir, "contacts", "/", async (p) => { await p.getByRole("link", { name: "Contacts", exact: true }).click(); await p.waitForTimeout(1500); await p.getByRole("link", { name: "Priya Nand" }).click(); await p.waitForTimeout(800); });
});
afterAll(() => rm(dir, { recursive: true, force: true }));
beforeEach(async () => { t = await createTenant(); calls.length = 0; });
afterEach(async () => { await deleteTenant(t); });

const narration = "Every client is listed in Harbor. Open one to see their details.";
const voice = { voiceId: "fixture-kal" };
async function ready(over = {}) {
  const s = guided({ title: "Open contacts", narration, onScreenText: ["Every client"], ...over });
  await t.db.from("project_briefs").update({ voice_id: voice.voiceId, application_url: "https://harbor.example/", call_to_action: "Start free", pronunciations: [{ from: "Harbor", to: "Har bor" }] }).eq("project_id", t.projectId);
  return { s, v: await approve(t, [s]) };
}

describe("voice", () => {
  it("without a key, voice work is blocked with the reason and stores nothing", async () => {
    const { s, v } = await ready();
    expect(await runJob(t, "synthesize_voice", voice, v, s.sceneKey)).toMatchObject({ status: "blocked", blocked_code: "missing_tts_credentials", result: null });
    expect(await runJob(t, "preview_voice", { voiceId: "any" }, undefined, undefined, undefined, { ELEVENLABS_API_KEY: "k" })).toMatchObject({ status: "blocked", blocked_code: "model_not_configured" });
    expect((await t.db.from("voiceover_segments").select("id")).data).toEqual([]);
    const status = (await t.db.rpc("worker_status")).data!;
    expect(status.some((x) => x.kind === "synthesize_voice" && x.unavailable_reason)).toBe(true);
  });
  it("stores the exact spoken text, settings and written-word times, and never pays twice", async () => {
    const { s, v } = await ready();
    const first = await runJob(t, "synthesize_voice", voice, v, s.sceneKey, fixtureVoice);
    expect(first.status).toBe("completed");
    const { data: seg } = await t.db.from("voiceover_segments").select("*").single();
    expect(seg).toMatchObject({ input_text: narration.replace("Harbor", "Har bor"), provider: "fixture", provider_config: { fixture: true }, estimated_cost_usd: null, alignment_source: "provider" });
    expect((seg!.alignment as { words: { text: string }[] }).words.map((w) => w.text).join(" ")).toBe(narration);
    const again = await runJob(t, "synthesize_voice", voice, v, s.sceneKey, fixtureVoice);
    expect(again).toMatchObject({ status: "completed", result: { segmentId: seg!.id } });
    expect(calls).toHaveLength(1);
    await runJob(t, "synthesize_voice", { voiceId: "fixture-slt" }, v, s.sceneKey, fixtureVoice);
    expect(calls).toHaveLength(2);
  });
  it("publishes the voice list with a sample, only to that workspace", async () => {
    expect((await runJob(t, "preview_voice", { voiceId: "any" }, undefined, undefined, fixtureVoice)).status).toBe("completed");
    const { data } = await t.db.from("artifacts").select("metadata").eq("kind", "voice_preview").single();
    expect(data!.metadata).toMatchObject({ voiceId: "fixture-kal", voices: [{ id: "fixture-kal" }, { id: "fixture-slt" }] });
    const other = await createTenant();
    expect((await other.db.from("artifacts").select("id")).data).toEqual([]);
    await deleteTenant(other);
  });
  it("the fixture voice is refused in production, and so is anything it made", async () => {
    const { s, v } = await ready(), env = { NODE_ENV: "production" };
    expect((await runJob(t, "synthesize_voice", voice, v, s.sceneKey, fixtureVoice, env)).status).toBe("blocked");
    await runJob(t, "synthesize_voice", voice, v, s.sceneKey, fixtureVoice);
    await addRecording(t, v, s.sceneKey, clip);
    expect(await runJob(t, "render_video", { silent: false }, v, undefined, undefined, env)).toMatchObject({ status: "blocked", blocked_code: "missing_narration" });
  });
});

describe("video", () => {
  it("renders narrated and silent videos from current inputs, with real captions only", async () => {
    const { s, v } = await ready();
    expect(await runJob(t, "render_video", { silent: true }, v)).toMatchObject({ status: "blocked", blocked_code: "missing_captures" });
    await addRecording(t, v, s.sceneKey, clip, { focus: [{ startMs: 1200, endMs: 2300, x: 0.13, y: 0, width: 0.5, height: 0.4, highlight: true }] });
    expect(await runJob(t, "render_video", { silent: false }, v)).toMatchObject({ status: "blocked", blocked_code: "missing_narration", error: { message: expect.stringContaining("Open contacts") } });
    await runJob(t, "synthesize_voice", voice, v, s.sceneKey, fixtureVoice);

    const loud = await runJob(t, "render_video", { silent: false }, v);
    expect(loud.error).toBeNull(); expect(loud.status).toBe("completed");
    const { data: r } = await t.db.from("renders").select("*").single();
    expect(r!.qa).toMatchObject({ passed: true });
    expect(r!.manifest).toMatchObject({ silent: false, storyboardVersionId: v, scenes: [{ framing: { focus: [{ highlight: true }] } }] });
    const files = (await t.db.from("artifacts").select("id,kind,metadata").eq("job_id", loud.id)).data!;
    expect(files.map((f) => f.kind).sort()).toEqual(["captions_srt", "captions_vtt", "render_poster", "render_video", "script_text", "storyboard_json"]);
    expect(files.find((f) => f.kind === "render_video")!.metadata).toMatchObject({ fixtureVoice: true, silent: false, endCard: { callToAction: "Start free", address: "harbor.example" } });

    const quiet = await runJob(t, "render_video", { silent: true }, v);
    const { data: q } = await t.db.from("renders").select("*").eq("job_id", quiet.id).single();
    expect(q).toMatchObject({ version: 2, srt_artifact_id: null, vtt_artifact_id: null, manifest: { silent: true, scenes: [{ voiceSegmentId: null }] } });
    expect((await readdir(tmpdir())).filter((f) => f.startsWith("brag-media-"))).toEqual([]);
  }, 300_000);
  it("blocks when words and footage can't fit, naming the scene, the amount and the choices", async () => {
    const { s, v } = await ready({ narration: `${narration} `.repeat(5).trim() });
    await addRecording(t, v, s.sceneKey, clip);
    await runJob(t, "synthesize_voice", voice, v, s.sceneKey, fixtureVoice);
    expect(await runJob(t, "render_video", { silent: false }, v)).toMatchObject({ status: "blocked", blocked_code: "timing_mismatch", error: { message: expect.stringMatching(/Scene 1, “Open contacts”.*seconds longer.*Shorten.*record it again/) } });
  });
  it("never reads another workspace's files", async () => {
    const other = await createTenant();
    try {
      const os = guided({ title: "Theirs" }), ov = await approve(other, [os]);
      const theirs = await addRecording(other, ov, os.sceneKey, clip);
      const art = (await admin.from("scene_runs").select("video_artifact_id").eq("id", theirs).single()).data!.video_artifact_id;
      const { s, v } = await ready();
      const mine = await addRecording(t, v, s.sceneKey, clip);
      // The database itself refuses a recording that points at another workspace's file.
      expect((await admin.from("scene_runs").update({ video_artifact_id: art }).eq("id", mine)).error).not.toBeNull();
      expect((await admin.from("projects").update({ brand_kit_id: null }).eq("id", t.projectId)).error).toBeNull();
      expect((await other.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "render_video", p_idempotency_key: crypto.randomUUID(), p_storyboard_version_id: v })).error?.message).toBe("forbidden");
      // Same workspace, different project: the file still isn't this project's.
      const p2 = await t.db.from("projects").insert({ workspace_id: t.workspaceId, name: "Second" }).select("id").single();
      await t.db.from("project_briefs").insert({ project_id: p2.data!.id, workspace_id: t.workspaceId });
      const t2 = { ...t, projectId: p2.data!.id }, s2 = guided({ title: "Mine" }), v2 = await approve(t2, [s2]);
      const r2 = await addRecording(t2, v2, s2.sceneKey, clip);
      const first = (await admin.from("scene_runs").select("video_artifact_id").eq("id", mine).single()).data!.video_artifact_id;
      await admin.from("scene_runs").update({ video_artifact_id: first }).eq("id", r2);
      expect(await runJob(t2, "render_video", { silent: true }, v2)).toMatchObject({ status: "failed", error: { code: "artifact_missing" } });
    } finally { await deleteTenant(other); }
  });
  it("canceling a render leaves no video, no files and no process", async () => {
    const { s, v } = await ready();
    await addRecording(t, v, s.sceneKey, clip);
    const id = await enqueue(t, "render_video", { silent: true }, v), w = worker(["render_video"]);
    const running = w.runOnce();
    while (!(await t.db.from("job_events").select("id").eq("job_id", id).eq("type", "render.stage")).data?.length) await new Promise((r) => setTimeout(r, 100));
    await t.db.rpc("cancel_job", { p_job_id: id });
    await running;
    expect((await getJob(id)).status).toBe("canceled");
    await new Promise((r) => setTimeout(r, 1000));
    expect((await t.db.from("renders").select("id")).data).toEqual([]);
    expect((await readdir(tmpdir())).filter((f) => f.startsWith("brag-media-"))).toEqual([]);
  });
});
