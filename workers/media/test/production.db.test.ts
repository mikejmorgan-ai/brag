import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderManifest, renderQa, type JobKind, type SceneSpec } from "@brag/contracts";
import { loadArtifact, Runner } from "@brag/jobs";
import { admin, createTenant, deleteTenant, type Tenant } from "../../../tests/helpers.ts";
import type { Renderer } from "../src/compose/types.ts";
import { loudness, probe } from "../src/media/probe.ts";
import { children, run } from "../src/media/run.ts";
import { renderVideoHandler } from "../src/render/handler.ts";
import { FixtureTtsProvider } from "../src/voice/fixture.ts";
import { previewVoiceHandler, synthesizeVoiceHandler } from "../src/voice/handlers.ts";
import { demoScenes, saveApproved, seedBrand, seedRecordings } from "./seed.ts";
import { footage } from "./footage.ts";

const provider = () => new FixtureTtsProvider(), signal = () => AbortSignal.timeout(120_000);
const worker = (renderer?: Renderer, tts: () => FixtureTtsProvider | null = provider) => new Runner({ db: admin, leaseSeconds: 5, handlers: { synthesize_voice: synthesizeVoiceHandler({ provider: tts }), preview_voice: previewVoiceHandler({ provider: tts }), render_video: renderVideoHandler({ renderer }) } });
const tempDirs = async () => (await readdir(tmpdir())).filter((n) => n.startsWith("brag-media-"));

let t: Tenant, other: Tenant, scenes: SceneSpec[], version: string;
const enqueue = async (kind: JobKind, payload: object = {}, sceneKey?: string, v = version, who = t) => {
  const r = await who.db.rpc("enqueue_job", { p_project_id: who.projectId, p_kind: kind, p_idempotency_key: randomUUID(), p_payload: payload as never, p_storyboard_version_id: kind === "preview_voice" ? undefined : v, p_scene_key: sceneKey });
  if (r.error) throw new Error(r.error.message);
  return r.data;
};
const job = async (id: string) => (await admin.from("jobs").select().eq("id", id).single()).data!;
const go = async (kind: JobKind, payload: object = {}, sceneKey?: string, w = worker()) => { const id = await enqueue(kind, payload, sceneKey); await w.runOnce(); return job(id); };
const setVoice = (voice_id: string) => t.db.from("project_briefs").update({ voice_id }).eq("project_id", t.projectId);
const voiceAll = async () => { for (const s of scenes) expect((await go("synthesize_voice", { voiceId: "fixture-beep-low" }, s.sceneKey)).status).toBe("completed"); };

beforeAll(async () => { await footage(); [t, other] = [await createTenant(), await createTenant()]; await seedBrand(t); scenes = demoScenes(); version = await saveApproved(t, scenes); }, 300_000);
afterAll(async () => { await deleteTenant(t); await deleteTenant(other); });

describe("production, from recordings to a finished video", () => {
  it("stops with the exact scenes that are missing", async () => {
    await seedRecordings(t, admin, version, scenes, (i) => i !== 2);
    expect(await go("render_video")).toMatchObject({ status: "blocked", blocked_code: "missing_captures", error: { message: 'These scenes need a recording: Scene 3, "Add a new contact".' } });
    await seedRecordings(t, admin, version, scenes, (i) => i === 2);
    expect(await go("render_video")).toMatchObject({ status: "blocked", blocked_code: "voice_not_selected" });
  });
  it("is blocked, not faked, without a voice provider", async () => {
    expect(await go("synthesize_voice", { voiceId: "x" }, scenes[0]!.sceneKey, worker(undefined, () => null))).toMatchObject({ status: "blocked", blocked_code: "missing_tts_credentials", result: null });
  });
  it("delivers the voice list and a real sample through preview_voice", async () => {
    const j = await go("preview_voice", { voiceId: "default" });
    expect(j.status).toBe("completed");
    const a = (await t.db.from("artifacts").select().eq("job_id", j.id).single()).data!;
    expect(a).toMatchObject({ kind: "voice_preview", metadata: { voiceId: "fixture-beep-low", voices: [{ id: "fixture-beep-low" }, { id: "fixture-beep-high" }] } });
    expect(a.duration_ms).toBeGreaterThan(2000);
    expect(await go("preview_voice", { voiceId: "gone" })).toMatchObject({ status: "failed", error: { code: "tts_voice_unavailable" } });
  });
  it("narrates one scene at a time and records exactly what was sent", async () => {
    await setVoice("fixture-beep-low"); await voiceAll();
    const seg = (await t.db.from("voiceover_segments").select("*,artifacts!voiceover_segments_artifact_id_workspace_id_fkey(duration_ms)").eq("scene_key", scenes[1]!.sceneKey).single()).data!;
    expect(seg.input_text).toContain("Pree ya Nand");
    expect(seg).toMatchObject({ provider: "fixture", voice_id: "fixture-beep-low", alignment_source: "provider", estimated_cost_usd: null, characters: seg.input_text.length });
    const words = (seg.alignment as { words: { text: string; endMs: number }[] }).words;
    expect(words.map((w) => w.text).join(" ")).toBe(scenes[1]!.narration);
    expect(words.at(-1)!.endMs).toBeLessThanOrEqual(seg.duration_ms); expect(seg.duration_ms).toBe(seg.artifacts!.duration_ms);
  });
  it("renders, checks and saves a tight video from long takes", async () => {
    const id = await enqueue("render_video"), began = Date.now();
    await worker().runOnce();
    const wall = (Date.now() - began) / 1000, j = await job(id);
    const events = (await t.db.from("job_events").select("message").eq("job_id", id).order("id")).data!.map((e) => e.message);
    expect(j, events.join("\n")).toMatchObject({ status: "completed" });
    const r = (await t.db.from("renders").select().eq("job_id", id).single()).data!;
    expect(renderManifest.parse(r.manifest)).toMatchObject({ storyboardVersionId: version, silent: false, brandRevision: 1 });
    expect(renderQa.parse(r.qa)).toMatchObject({ passed: true }); expect(r.version).toBe(1);

    const dir = await mkdtemp(join(tmpdir(), "brag-check-")), files: Record<string, string> = {};
    for (const [name, artifact] of Object.entries({ "video.mp4": r.video_artifact_id, "poster.jpg": r.poster_artifact_id, "captions.srt": r.srt_artifact_id, "captions.vtt": r.vtt_artifact_id, "script.txt": r.script_artifact_id, "storyboard.json": r.storyboard_artifact_id })) {
      files[name] = join(dir, name); await writeFile(files[name], (await loadArtifact(admin, j, artifact!)).body);
    }
    const p = await probe(files["video.mp4"]!, signal());
    expect(p).toMatchObject({ video: { codec: "h264", width: 1920, height: 1080, fps: 30 }, audio: { codec: "aac" } });
    // The words set the length: the recordings' waiting is gone, and only the two cards and short breaths between scenes are added.
    const spoken = (await t.db.from("voiceover_segments").select("duration_ms").eq("storyboard_version_id", version)).data!.reduce((n, v) => n + v.duration_ms, 0);
    expect(p.durationMs).toBeGreaterThan(spoken); expect(p.durationMs).toBeLessThan(spoken + 12_000);
    expect((await loudness(files["video.mp4"]!, signal())).integrated).toBeCloseTo(-16, 0);
    // Rendering has to stay far inside the 1800 second job limit.
    console.log(`RENDER ${(p.durationMs / 1000).toFixed(1)} s of video in ${wall.toFixed(1)} s, ${(p.bytes / 1e6).toFixed(1)} MB`);
    expect(wall).toBeLessThan(600);

    // Frames come from the recordings: the app's own dark green sidebar is on screen in every scene, the brand's gradient on the opening.
    const pixel = async (at: number, x: number, y: number) => [...(await run("ffmpeg", ["-v", "error", "-nostdin", "-ss", String(at), "-i", files["video.mp4"]!, "-frames:v", "1", "-vf", `crop=2:2:${x}:${y},scale=1:1,format=rgb24`, "-f", "rawvideo", "-"], { signal: signal() })).stdout];
    const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 14);
    expect(near(await pixel(1.5, 960, 1040), [0, 0, 0])).toBe(false);
    const meta = (await t.db.from("artifacts").select("metadata").eq("id", r.video_artifact_id).single()).data!.metadata as { sceneStartsMs: number[] };
    expect(meta.sceneStartsMs).toHaveLength(5);
    for (const ms of meta.sceneStartsMs) expect(near(await pixel(ms / 1000 + 0.35, 210, 700), [0x16, 0x3a, 0x3a])).toBe(true);

    const { readFile } = await import("node:fs/promises");
    expect(await readFile(files["captions.srt"]!, "utf8")).toMatch(/^1\n00:00:0\d,\d{3} --> /); expect(await readFile(files["captions.vtt"]!, "utf8")).toContain("Priya Nand");
    expect(await readFile(files["script.txt"]!, "utf8")).toContain("1. Start with the numbers"); expect(JSON.parse(await readFile(files["storyboard.json"]!, "utf8")).scenes).toHaveLength(5);
    if (process.env.BRAG_SAMPLE_DIR) { await mkdir(process.env.BRAG_SAMPLE_DIR, { recursive: true }); for (const [n, f] of Object.entries(files)) await writeFile(join(process.env.BRAG_SAMPLE_DIR, n), await readFile(f)); }
    await rm(dir, { recursive: true });
    expect(children.size).toBe(0); expect(await tempDirs()).toEqual([]);
  }, 600_000);
  it("keeps a finished video private to its own workspace", async () => {
    const r = (await admin.from("renders").select("id,video_artifact_id,artifacts!renders_video_artifact_id_workspace_id_fkey(path)").eq("project_id", t.projectId).single()).data!;
    expect((await other.db.from("renders").select("id").eq("id", r.id)).data).toEqual([]);
    expect((await other.db.from("artifacts").select("id").eq("id", r.video_artifact_id)).data).toEqual([]);
    expect((await other.db.storage.from("artifacts").download(r.artifacts!.path)).error).not.toBeNull();
    expect((await other.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "render_video", p_idempotency_key: randomUUID(), p_storyboard_version_id: version })).error?.message).toBe("forbidden");
    // A worker job in another project can't load it either, even by its exact ID.
    await expect(loadArtifact(admin, { ...(await job((await admin.from("jobs").select("id").eq("project_id", t.projectId).limit(1).single()).data!.id)), workspace_id: other.workspaceId, project_id: other.projectId }, r.video_artifact_id)).rejects.toMatchObject({ code: "artifact_missing" });
  });
  it("won't use a file that belongs to another project in the same workspace", async () => {
    const p2 = (await t.db.from("projects").insert({ workspace_id: t.workspaceId, name: "Second" }).select().single()).data!;
    await t.db.from("project_briefs").insert({ project_id: p2.id, workspace_id: t.workspaceId });
    const mine = { ...t, projectId: p2.id }, v2 = await saveApproved(mine, scenes);
    const theirs = (await admin.from("scene_runs").select().eq("project_id", t.projectId)).data!;
    await admin.from("scene_runs").insert(theirs.map(({ id: _id, ...r }) => ({ ...r, project_id: p2.id, storyboard_version_id: v2 })));
    const id = await enqueue("render_video", { silent: true }, undefined, v2, mine);
    await worker().runOnce();
    expect(await job(id)).toMatchObject({ status: "blocked", blocked_code: "missing_captures" });
  });
  it("cancels without leaving processes, temp files, media or a render", async () => {
    const before = (await admin.from("artifacts").select("id", { count: "exact", head: true }).eq("project_id", t.projectId)).count;
    const id = await enqueue("render_video", { silent: true });
    const running = worker().runOnce();
    await expect.poll(async () => children.size, { timeout: 30_000, interval: 50 }).toBeGreaterThan(1);
    const pids = [...children].map((c) => c.pid!);
    await t.db.rpc("cancel_job", { p_job_id: id });
    await running;
    expect(await job(id)).toMatchObject({ status: "canceled", result: null });
    await expect.poll(() => children.size, { timeout: 5000 }).toBe(0);
    await expect.poll(tempDirs, { timeout: 5000 }).toEqual([]);
    for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow();
    expect((await admin.from("artifacts").select("id", { count: "exact", head: true }).eq("project_id", t.projectId)).count).toBe(before);
    expect((await admin.from("renders").select("id").eq("job_id", id)).data).toEqual([]);
  }, 90_000);
  it("a video that fails its checks never becomes a render", async () => {
    const broken: Renderer = { id: "broken", async render(c, o) {
      const videoPath = join(c.workDir, "video.mp4");
      await run("ffmpeg", ["-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=white:s=1920x1080:r=30:d=8", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "8", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", videoPath], o);
      await t.db.from("project_briefs").update({ call_to_action: "Changed meanwhile" }).eq("project_id", t.projectId);
      return { videoPath, frames: 240, sceneStarts: [], decoded: [{ expected: 100, got: 10 }], boxes: [], cues: [], poster: { jpeg: new Uint8Array([1]), scene: 0, detail: 0 }, seconds: 1 };
    } };
    const j = await go("render_video", {}, undefined, worker(broken));
    await t.db.from("project_briefs").update({ call_to_action: "Start free" }).eq("project_id", t.projectId);
    expect(j).toMatchObject({ status: "failed", error: { code: "qa_failed" }, attempt: 1 });
    const failed = (await t.db.from("job_events").select("message").eq("job_id", j.id).like("message", "Check failed%").order("id")).data!.map((e) => /\((\w+)\)/.exec(e.message)![1]);
    expect(failed).toEqual(["duration", "media", "blank", "text", "sound", "manifest"]);
    expect((await admin.from("artifacts").select("id").eq("job_id", j.id)).data).toEqual([]); expect(await tempDirs()).toEqual([]);
  }, 60_000);
  it("changing one scene's words asks for that scene's narration only", async () => {
    const edited = scenes.map((s, i) => (i === 3 ? { ...s, narration: "Jordan is on the list now." } : s));
    version = await saveApproved(t, edited, version);
    expect(await go("render_video")).toMatchObject({ blocked_code: "missing_narration", error: { message: 'These scenes need current narration: Scene 4, "See it in the list".' } });
    await setVoice("fixture-beep-high");
    expect((await go("render_video")).error).toMatchObject({ message: expect.stringMatching(/Scene 1.*Scene 2.*Scene 3.*Scene 4.*Scene 5/) });
    await setVoice("fixture-beep-low");
  });
  it("reports narration that can't fit its footage, with the scene and the numbers", async () => {
    scenes = scenes.map((s, i) => (i === 3 ? { ...s, narration: "Back in the list you can see that the new contact is there. ".repeat(6).trim() } : s));
    version = await saveApproved(t, scenes, version);
    expect((await go("synthesize_voice", { voiceId: "fixture-beep-low" }, scenes[3]!.sceneKey)).status).toBe("completed");
    expect(await go("render_video")).toMatchObject({ status: "blocked", blocked_code: "timing_mismatch", error: { message: expect.stringMatching(/^Scene 4, "See it in the list": the narration runs [\d.]+ seconds and the footage runs [\d.]+ seconds\. Shorten the narration or record at least [\d.]+ seconds more\.$/) } });
  });
});
