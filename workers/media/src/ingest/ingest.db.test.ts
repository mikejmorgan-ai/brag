import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SceneSpec } from "@brag/contracts";
import { Runner } from "@brag/jobs";
import { admin, createTenant, deleteTenant, saveBoard, scene, type Tenant } from "../../../../tests/helpers.ts";
import { processRecordingHandler, removeAbandonedUploads } from "./index.ts";

let t: Tenant, dir: string, spec: SceneSpec, version: string;
const fixture = (n: string) => new URL(`./fixtures/${n}`, import.meta.url).pathname;
const guided = (over: Partial<SceneSpec> = {}) => scene({ mode: "guided", steps: ["Open Contacts"], actions: [], completion: [], ...over });
/** Makes a real media file. `src` is an ffmpeg lavfi source. */
function make(name: string, src: string, args: string[] = ["-c:v", "libvpx", "-deadline", "realtime", "-b:v", "4M"]) {
  const file = join(dir, name);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", src, ...args, file]);
  return file;
}
async function approve(s: SceneSpec, parent: string | null) {
  const v = await saveBoard(t, [s], parent);
  if (v.error) throw v.error;
  const a = await t.db.rpc("approve_storyboard_version", { p_version_id: v.data });
  if (a.error) throw a.error;
  return v.data;
}
async function upload(body: Uint8Array, ext = "webm", owner = t) {
  const path = `${owner.workspaceId}/${owner.projectId}/${randomUUID()}.${ext}`;
  const { error } = await owner.db.storage.from("recordings").upload(path, body, { contentType: ext === "mov" ? "video/quicktime" : `video/${ext}` });
  if (error) throw error;
  return path;
}
async function enqueue(uploadPath: string) {
  const { data, error } = await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "process_recording", p_idempotency_key: randomUUID(), p_payload: { uploadPath }, p_storyboard_version_id: version, p_scene_key: spec.sceneKey });
  if (error) throw error;
  return data;
}
const runner = () => new Runner({ db: admin, handlers: { process_recording: processRecordingHandler } });
const job = async (id: string) => (await admin.from("jobs").select().eq("id", id).single()).data!;
const exists = async (path: string) => !(await admin.storage.from("recordings").info(path)).error;
const runsOf = async (id: string) => (await admin.from("scene_runs").select().eq("job_id", id)).data!;
const leftovers = () => readdirSync(tmpdir()).filter((n) => n.startsWith("brag-ingest-"));
async function process(file: string) {
  const path = await upload(readFileSync(file), file.split(".").pop()!);
  const id = await enqueue(path);
  await runner().runOnce();
  return { id, path, job: await job(id) };
}
/** Checks everything a finished recording promises, by reading the stored file back. */
async function expectReady(r: Awaited<ReturnType<typeof process>>) {
  expect(r.job).toMatchObject({ status: "completed", error: null });
  const [run] = await runsOf(r.id);
  const hash = (await admin.from("scenes").select("capture_hash").eq("storyboard_version_id", version).single()).data!.capture_hash;
  expect(run).toMatchObject({ mode: "guided", outcome: "passed", timeline: [], capture_hash: hash, scene_key: spec.sceneKey });
  const art = (await admin.from("artifacts").select().eq("id", run!.video_artifact_id!).single()).data!;
  expect(art).toMatchObject({ kind: "scene_video", width: 1920, height: 1080, mime_type: "video/mp4" });
  const file = join(dir, `${r.id}.mp4`);
  writeFileSync(file, Buffer.from(await (await admin.storage.from("artifacts").download(art.path)).data!.arrayBuffer()));
  const p = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_streams", "-show_format", "-of", "json", file]).toString()) as { streams: Record<string, unknown>[]; format: { duration: string; tags?: Record<string, string> } };
  expect(p.streams).toHaveLength(1);
  expect(p.streams[0]).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p", width: 1920, height: 1080, r_frame_rate: "30/1", avg_frame_rate: "30/1", sample_aspect_ratio: "1:1" });
  expect(JSON.stringify(p.format.tags ?? {})).not.toContain("private");
  expect(Number(p.streams[0]!.nb_read_frames) / 30).toBeCloseTo(art.duration_ms! / 1000, 1);
  expect(await exists(r.path)).toBe(false);
  return { art, file, seconds: art.duration_ms! / 1000, picture: (art.metadata as { picture: { x: number; y: number; width: number; height: number } }).picture };
}
async function expectRejected(file: string, code: string) {
  const r = await process(file);
  expect(r.job).toMatchObject({ status: "failed", attempt: 1, error: { code } });
  expect(await runsOf(r.id)).toEqual([]);
  expect((await admin.from("artifacts").select("id").eq("job_id", r.id)).data).toEqual([]);
  expect(await exists(r.path)).toBe(false);
}
/** RGB of one pixel, to prove where the picture and the bars are. */
const pixel = (file: string, x: number, y: number) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", "1", "-i", file, "-frames:v", "1", "-vf", `crop=2:2:${x}:${y},scale=1:1`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"])];

beforeAll(async () => {
  t = await createTenant(); dir = mkdtempSync(join(tmpdir(), "fixture-media-"));
  spec = guided(); version = await approve(spec, null);
});
afterAll(async () => { await deleteTenant(t); rmSync(dir, { recursive: true, force: true }); });

describe("recordings that pass", () => {
  it("a real browser recording: no duration, uneven frame times", async () => {
    const src = fixture("mediarecorder-plain.webm");
    const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_format", "-show_entries", "packet=pts_time", "-of", "json", src]).toString()) as { packets: { pts_time: string }[]; format: { duration?: string } };
    expect(probe.format.duration).toBeUndefined();
    const at = probe.packets.map((p) => Number(p.pts_time)), gaps = at.slice(1).map((x, i) => x - at[i]!);
    expect(Math.max(...gaps)).toBeGreaterThan(2 * Math.min(...gaps));
    const { seconds, picture } = await expectReady(await process(src));
    expect(Math.abs(seconds - at.at(-1)!)).toBeLessThan(0.15);
    expect(picture).toEqual({ x: 96, y: 0, width: 1728, height: 1080 });
  });
  it("a window resized during the recording", async () => { await expectReady(await process(fixture("mediarecorder-resized.webm"))); });
  it("a recording cut off at a saved piece still works", async () => {
    // The first three one-second pieces of the plain fixture, as if the tab had closed.
    const cut = join(dir, "cut.webm"); writeFileSync(cut, readFileSync(fixture("mediarecorder-plain.webm")).subarray(0, 11387 + 37704 + 11835));
    await expectReady(await process(cut));
  });
  it("sound and private details are removed", async () => {
    const f = join(dir, "sound.mp4");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=3", "-f", "lavfi", "-i", "sine=d=3", "-metadata", "title=private title", "-metadata", "comment=private note", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", f]);
    const { art } = await expectReady(await process(f));
    expect(art.metadata).toMatchObject({ source: { audioRemoved: true, codec: "h264" } });
  });
  it("a Mac-style .mov", async () => { await expectReady(await process(make("mac.mov", "testsrc2=s=2880x1800:r=30:d=3", ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]))); });
  it("odd sizes fit without cropping", async () => {
    const { picture } = await expectReady(await process(make("odd.webm", "testsrc2=s=1367x771:r=25:d=3")));
    expect(picture.width / picture.height).toBeCloseTo(1367 / 771, 1);
  });
  it("portrait is letterboxed, not stretched", async () => {
    const r = await expectReady(await process(make("tall.webm", "color=red:s=600x1000:r=30:d=3[a];color=white:s=60x60:r=30:d=3[b];[a][b]overlay=x='mod(t*200,500)':y=700,format=yuv420p")));
    expect(r.picture).toEqual({ x: 636, y: 0, width: 648, height: 1080 });
    const bar = pixel(r.file, 300, 540), middle = pixel(r.file, 700, 200);
    expect(Math.max(...bar)).toBeLessThan(40);
    expect(middle[0]).toBeGreaterThan(200); expect(middle[1]).toBeLessThan(40);
  });
});

describe("recordings that are rejected, with a reason and nothing saved", () => {
  it("not a video", async () => { const f = join(dir, "text.webm"); writeFileSync(f, "#EXTM3U\nfile:///etc/passwd\n"); await expectRejected(f, "recording_unreadable"); });
  it("damaged halfway", async () => {
    const b = readFileSync(make("whole.webm", "testsrc2=s=1280x720:r=30:d=4"));
    for (let i = Math.floor(b.length / 3); i < b.length * 0.8; i += 7) b[i] = (b[i]! * 31 + i) & 0xff;
    const f = join(dir, "damaged.webm"); writeFileSync(f, b); await expectRejected(f, "recording_unreadable");
  });
  it("sound only", async () => { await expectRejected(make("audio.webm", "sine=d=4", ["-c:a", "libopus"]), "recording_no_video"); });
  it("blank", async () => { await expectRejected(make("blank.webm", "color=white:s=1280x720:r=30:d=4"), "recording_blank"); });
  it("blank inside letterbox bars", async () => { await expectRejected(make("blank-tall.webm", "color=white:s=600x1000:r=30:d=4"), "recording_blank"); });
  it("one still picture", async () => { await expectRejected(make("still.webm", "smptebars=s=1280x720:r=30:d=6"), "recording_frozen"); });
  it("too short", async () => { await expectRejected(make("short.webm", "testsrc2=s=1280x720:r=30:d=1"), "recording_too_short"); });
  it("too long", async () => { await expectRejected(make("long.webm", "testsrc2=s=640x360:r=5:d=190"), "recording_too_long"); });
  it("too long, when the file doesn't say so", async () => {
    await expectRejected(make("long-live.webm", "testsrc2=s=640x360:r=5:d=190", ["-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-live", "1"]), "recording_too_long");
  });
  it("tiny", async () => { await expectRejected(make("tiny.webm", "testsrc2=s=320x180:r=30:d=3"), "recording_too_small"); });
});

describe("ownership and approval", () => {
  it("won't open or delete another workspace's file", async () => {
    const other = await createTenant();
    try {
      const theirs = await upload(readFileSync(fixture("mediarecorder-plain.webm")), "webm", other);
      expect((await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "process_recording", p_idempotency_key: randomUUID(), p_payload: { uploadPath: theirs }, p_storyboard_version_id: version, p_scene_key: spec.sceneKey })).error?.message).toBe("forbidden");
      // Even if a bad path reached the queue, the worker checks again.
      for (const bad of [theirs, `${t.workspaceId}/${t.projectId}/../../${theirs}`, `${t.workspaceId}/${t.projectId}/notes.webm`]) {
        const id = await enqueue(`${t.workspaceId}/${t.projectId}/${randomUUID()}.webm`);
        await admin.from("jobs").update({ payload: { uploadPath: bad } }).eq("id", id);
        await runner().runOnce();
        expect(await job(id)).toMatchObject({ status: "failed", error: { code: "recording_not_yours" } });
        expect(await runsOf(id)).toEqual([]);
      }
      expect(await exists(theirs)).toBe(true);
    } finally { await deleteTenant(other); }
  });
  it("a missing upload fails plainly", async () => {
    const id = await enqueue(`${t.workspaceId}/${t.projectId}/${randomUUID()}.webm`);
    await runner().runOnce();
    expect(await job(id)).toMatchObject({ status: "failed", error: { code: "recording_missing" } });
  });
  it("an outdated script stops the recording from counting", async () => {
    const path = await upload(readFileSync(fixture("mediarecorder-plain.webm")));
    const id = await enqueue(path);
    const old = version;
    version = await approve(spec = { ...spec, steps: ["Open Contacts", "Open Priya Nand"] }, old);
    expect((await job(id)).status).toBe("canceled");
    // Force the old job back into the queue to prove the worker's own check.
    await admin.from("jobs").update({ status: "queued", cancel_requested_at: null, finished_at: null }).eq("id", id);
    await runner().runOnce();
    expect(await job(id)).toMatchObject({ status: "failed", error: { code: "script_changed" } });
    expect(await runsOf(id)).toEqual([]);
    expect(await exists(path)).toBe(false);
  });
});

describe("cancel and cleanup", () => {
  it("cancel stops the work and leaves no run, upload or temporary files", async () => {
    const path = await upload(readFileSync(make("big.webm", "testsrc2=s=1280x720:r=30:d=30", ["-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "8M"])));
    const id = await enqueue(path);
    const working = new Runner({ db: admin, handlers: { process_recording: async (ctx) => {
      const log = ctx.log;
      return processRecordingHandler({ ...ctx, log: async (type, ...rest) => { await log(type, ...rest); if (type === "recording.preparing") await t.db.rpc("cancel_job", { p_job_id: id }); } });
    } }, leaseSeconds: 5 }).runOnce();
    await working;
    expect((await job(id)).status).toBe("canceled");
    await expect.poll(() => exists(path), { timeout: 10_000 }).toBe(false);
    expect(await runsOf(id)).toEqual([]);
    expect((await admin.from("artifacts").select("id").eq("job_id", id)).data).toEqual([]);
    expect(leftovers()).toEqual([]);
  }, 150_000);
  it("removes only old uploads that nothing needs", async () => {
    const body = readFileSync(fixture("mediarecorder-plain.webm"));
    const [abandoned, waiting] = [await upload(body), await upload(body)];
    const id = await enqueue(waiting);
    await removeAbandonedUploads(admin);
    expect(await exists(abandoned)).toBe(true);
    await removeAbandonedUploads(admin, 24 * 3600_000, Date.now() + 25 * 3600_000);
    expect(await exists(abandoned)).toBe(false); expect(await exists(waiting)).toBe(true);
    await t.db.rpc("cancel_job", { p_job_id: id });
    await removeAbandonedUploads(admin, 24 * 3600_000, Date.now() + 25 * 3600_000);
    expect(await exists(waiting)).toBe(false);
  });
});
