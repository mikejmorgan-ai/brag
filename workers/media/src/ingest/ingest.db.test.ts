import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { Runner } from "@brag/jobs";
import { admin, anon, createTenant, deleteTenant, key, saveBoard, scene, type Tenant } from "../../../../tests/helpers.ts";
import { at, browserWebm, cleanup, flat, mp4WithAudio, partlyBlank, text, video } from "./fixtures.ts";
import { createProcessRecordingHandler, ownUploadPath, processRecordingHandler } from "./index.ts";

let t: Tenant, version: string, sceneKey: string, hash: string;
beforeEach(async () => {
  t = await createTenant();
  const s = scene({ mode: "guided", steps: ["Open contacts", "Point at the list"], actions: [], completion: [] });
  sceneKey = s.sceneKey;
  version = (await saveBoard(t, [s])).data!;
  await t.db.rpc("approve_storyboard_version", { p_version_id: version });
  hash = (await t.db.from("scenes").select("capture_hash").eq("storyboard_version_id", version).single()).data!.capture_hash;
});
afterEach(async () => {
  for (const bucket of ["recordings", "artifacts"]) {
    const { data } = await admin.from("artifacts").select("path").eq("workspace_id", t.workspaceId);
    const left = (await admin.storage.from("recordings").list(`${t.workspaceId}/${t.projectId}`)).data ?? [];
    const paths = bucket === "artifacts" ? (data ?? []).map((a) => a.path) : left.map((f) => `${t.workspaceId}/${t.projectId}/${f.name}`);
    if (paths.length) await admin.storage.from(bucket).remove(paths);
  }
  await deleteTenant(t);
});
afterAll(cleanup);

const upload = async (file: string, type = "video/webm") => {
  const path = `${t.workspaceId}/${t.projectId}/${randomUUID()}.${type.split("/")[1]}`;
  const r = await t.db.storage.from("recordings").upload(path, readFileSync(file), { contentType: type });
  expect(r.error).toBeNull();
  return path;
};
const enqueue = async (uploadPath: string) => {
  const r = await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "process_recording", p_idempotency_key: key(), p_payload: { uploadPath }, p_storyboard_version_id: version, p_scene_key: sceneKey });
  expect(r.error).toBeNull();
  return r.data!;
};
const work = (handler = processRecordingHandler) => new Runner({ db: admin, handlers: { process_recording: handler } }).runOnce();
const job = async (id: string) => (await t.db.from("jobs").select().eq("id", id).single()).data!;
const runs = async () => (await t.db.from("scene_runs").select().eq("project_id", t.projectId)).data!;
const exists = async (path: string) => (await admin.storage.from("recordings").download(path)).error === null;
const temp = () => readdirSync(tmpdir()).filter((n) => /^brag-ingest-(?!test-)/.test(n));

describe("process_recording", () => {
  it("turns a browser recording into a verified scene and deletes the upload", async () => {
    const path = await upload(browserWebm());
    const id = await enqueue(path);
    await work();
    const j = await job(id);
    expect(j).toMatchObject({ status: "completed", error: null });
    const [r] = await runs();
    expect(r).toMatchObject({ job_id: id, mode: "guided", outcome: "passed", capture_hash: hash, scene_key: sceneKey, storyboard_version_id: version, timeline: [], failure: null });
    const a = (await t.db.from("artifacts").select().eq("id", r!.video_artifact_id!).single()).data!;
    expect(a).toMatchObject({ kind: "scene_video", mime_type: "video/mp4", width: 1920, height: 1080, scene_key: sceneKey, metadata: { mode: "guided", source: { width: 1280, height: 720, codec: "vp8", container: "webm", hadAudio: false }, blankSpans: [] } });
    expect(a.verified_at).not.toBeNull();
    expect(j.result).toEqual({ sceneRunId: r!.id, artifactId: a.id });
    const saved = await t.db.storage.from("artifacts").download(a.path);
    writeFileSync(at("back.mp4"), Buffer.from(await saved.data!.arrayBuffer()));
    const seconds = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", at("back.mp4")], { encoding: "utf8" }));
    expect(Math.abs(seconds * 1000 - a.duration_ms!)).toBeLessThan(5);
    expect(await exists(path)).toBe(false);
    expect(temp()).toEqual([]);
  });
  it("accepts MP4 with sound and says it was dropped; flags a blank stretch without failing", async () => {
    await enqueue(await upload(mp4WithAudio(), "video/mp4")); await work();
    const gap = await enqueue(await upload(partlyBlank())); await work();
    const rows = await runs();
    expect(rows.map((r) => r.outcome)).toEqual(["passed", "passed"]);
    const meta = (await t.db.from("artifacts").select("metadata").eq("project_id", t.projectId).order("created_at")).data!.map((a) => a.metadata as { source: { hadAudio: boolean }; blankSpans: unknown[] });
    expect(meta[0]!.source.hadAudio).toBe(true); expect(meta[0]!.blankSpans).toEqual([]); expect(meta[1]!.blankSpans).toHaveLength(1);
    expect((await t.db.from("job_events").select("type").eq("job_id", gap).eq("level", "warn")).data).toEqual([{ type: "recording.blank_parts" }]);
  });
  it("records a rejection once, with a plain reason, and removes the bad upload", async () => {
    for (const [file, code, message] of [[text(), "recording_invalid", /isn't a WebM or MP4/], [flat("off.webm", "black"), "recording_blank", /blank/], [video("blip.webm", "640x360", 0.3), "recording_invalid", /under a second/]] as const) {
      const path = await upload(file), id = await enqueue(path);
      await work();
      const j = await job(id);
      expect(j.status).toBe("failed"); expect(j.attempt).toBe(1);
      expect(j.error).toMatchObject({ code, message: expect.stringMatching(message) });
      const r = (await runs()).filter((x) => x.job_id === id);
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ outcome: "failed", video_artifact_id: null, capture_hash: hash, failure: { code: "recording_invalid", message: expect.stringMatching(message) } });
      expect(await exists(path)).toBe(false);
    }
    expect((await admin.from("artifacts").select("id").eq("project_id", t.projectId)).data).toEqual([]);
    expect(temp()).toEqual([]);
  });
  it("is blocked, and keeps the upload, when FFmpeg is missing", async () => {
    const path = await upload(browserWebm()), id = await enqueue(path);
    await work(createProcessRecordingHandler({ ffmpeg: "brag-no-ffmpeg", ffprobe: "brag-no-ffprobe" }));
    expect(await job(id)).toMatchObject({ status: "blocked", blocked_code: "ffmpeg_unavailable" });
    expect(await exists(path)).toBe(true); expect(await runs()).toEqual([]);
    // The same upload can be checked once FFmpeg is back.
    const again = await enqueue(path); await work();
    expect((await job(again)).status).toBe("completed");
  });
  it("stops when the founder cancels, saves nothing and cleans up", async () => {
    const path = await upload(video("steady.webm", "1920x1080", 20)), id = await enqueue(path);
    const running = work();
    await expect.poll(async () => (await t.db.from("job_events").select("type").eq("job_id", id).eq("type", "recording.probed")).data!.length, { timeout: 20_000 }).toBe(1);
    await t.db.rpc("cancel_job", { p_job_id: id });
    await running;
    expect((await job(id)).status).toBe("canceled");
    await expect.poll(temp).toEqual([]);
    expect(await runs()).toEqual([]); expect((await admin.from("artifacts").select("id").eq("project_id", t.projectId)).data).toEqual([]);
  });
  it("reports finished work instead of repeating it after a lost attempt", async () => {
    const id = await enqueue(await upload(browserWebm())); await work();
    const before = await job(id);
    await admin.from("jobs").update({ status: "queued", result: null, finished_at: null }).eq("id", id);
    await work();
    expect((await job(id)).result).toEqual(before.result);
    expect(await runs()).toHaveLength(1);
  });
  it("fails plainly when the upload is gone", async () => {
    const id = await enqueue(`${t.workspaceId}/${t.projectId}/${randomUUID()}.webm`); await work();
    expect(await job(id)).toMatchObject({ status: "failed", error: { code: "recording_missing" } });
  });
});

describe("whose file it is", () => {
  it("only accepts this project's own upload path", () => {
    const j = { workspace_id: "w", project_id: "p" };
    expect(ownUploadPath(j, "w/p/a-1.webm")).toBe("w/p/a-1.webm");
    for (const bad of ["w/p/../x.webm", "w/p/a/b.webm", "w/q/a.webm", "x/p/a.webm", "w/p/a.mkv", "/w/p/a.webm", "w/p/a.webm?x", "w/p/%2e%2e.webm", "https://e.example/a.webm", "w/p/", ""])
      expect(() => ownUploadPath(j, bad), bad).toThrow("doesn't belong");
  });
  it("a path that slips past the queue's prefix check is still refused", async () => {
    const other = await createTenant();
    const id = await enqueue(`${t.workspaceId}/${t.projectId}/../../${other.workspaceId}/${other.projectId}/x.webm`); await work();
    expect(await job(id)).toMatchObject({ status: "failed", error: { code: "invalid_upload" } });
    await deleteTenant(other);
  });
  it("uploads are private: other tenants and visitors can't add, read, list or replace them", async () => {
    const other = await createTenant(), file = browserWebm(), path = await upload(file);
    const dir = `${t.workspaceId}/${t.projectId}`, body = readFileSync(file), type = { contentType: "video/webm" };
    for (const db of [other.db, anon()]) {
      expect((await db.storage.from("recordings").upload(`${dir}/${randomUUID()}.webm`, body, type)).error).not.toBeNull();
      expect((await db.storage.from("recordings").download(path)).error).not.toBeNull();
      expect((await db.storage.from("recordings").createSignedUrl(path, 60)).error).not.toBeNull();
      expect((await db.storage.from("recordings").list(dir)).data ?? []).toEqual([]);
      await db.storage.from("recordings").remove([path]);
    }
    expect((await t.db.storage.from("recordings").upload(path, body, { ...type, upsert: true })).error).not.toBeNull();
    expect((await t.db.storage.from("recordings").upload(`${dir}/${randomUUID()}.webm`, "hello", { contentType: "text/plain" })).error).not.toBeNull();
    expect(await exists(path)).toBe(true);
    await deleteTenant(other);
  });
  it("a viewer can't upload or start work", async () => {
    await admin.from("workspace_members").update({ role: "viewer" }).eq("user_id", t.userId);
    const path = `${t.workspaceId}/${t.projectId}/${randomUUID()}.webm`;
    expect((await t.db.storage.from("recordings").upload(path, readFileSync(browserWebm()), { contentType: "video/webm" })).error).not.toBeNull();
    expect((await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "process_recording", p_idempotency_key: key(), p_payload: { uploadPath: path }, p_storyboard_version_id: version, p_scene_key: sceneKey })).error?.message).toBe("forbidden");
  });
});
