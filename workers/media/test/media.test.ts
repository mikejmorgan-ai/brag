import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { grayFrames, must, probe, run, start, stillEnds } from "../src/ffmpeg.ts";
import { canvasRenderer } from "../src/render/canvas.ts";
import { planCamera } from "../src/render/camera.ts";
import { checkVideo, type Expected } from "../src/render/qa.ts";
import type { RenderPlan } from "../src/render/renderer.ts";
import { fitScene, isMismatch } from "../src/render/timing.ts";

let dir: string;
const signal = new AbortController().signal, make = (args: string[]) => must("ffmpeg", ["-v", "error", ...args], signal, "test", "test");
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "brag-test-"));
  // A generated test card, not a picture of any app: it only has to move and have the right format.
  await make(["-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=4", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-y", join(dir, "card.mp4")]);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

function plan(file: string): RenderPlan {
  const timing = fitScene({ footageMs: 4000, trimStartMs: 500, trimEndMs: null, narrationMs: null });
  if (isMismatch(timing)) throw new Error("unexpected");
  return { title: "Test card", look: { name: "", background: "#101418", text: "#FFFFFF", accent: "#4C7DFF", openingLine: "", closingLine: "", logo: null }, callToAction: "Go", address: "a.example", silent: true, stamp: null,
    scenes: [{ footage: file, narration: null, timing, camera: planCamera([{ startMs: 1500, endMs: 4000, x: 0, y: 0, width: 0.4, height: 0.4, highlight: true }], timing), onScreenText: ["Label"], cues: [] }] };
}

describe("rendering and checks", () => {
  it("makes a file that passes, and the same check rejects damaged, blank and wrong files", async () => {
    const r = await canvasRenderer.render(plan(join(dir, "card.mp4")), { dir, signal });
    const want: Expected = { durationMs: r.durationMs, frames: r.frames, sceneStartsMs: r.sceneStartsMs, contentEndMs: r.sceneStartsMs[0]! + 3500, silent: true, narrated: false, captions: 0, captionProblems: [] };
    const failed = async (file: string, w = want) => (await checkVideo(file, w, signal)).checks.filter((c) => !c.passed).map((c) => c.id);
    expect(await failed(r.file)).toEqual([]);

    const whole = await readFile(r.file), cut = join(dir, "cut.mp4");
    await writeFile(cut, whole.subarray(0, Math.floor(whole.length * 0.6)));
    expect(await failed(cut)).toContain("decodes");
    const blank = join(dir, "blank.mp4");
    await make(["-f", "lavfi", "-i", `color=c=0x101418:s=1920x1080:r=30:d=${r.frames / 30}`, "-f", "lavfi", "-i", "anullsrc=r=48000", "-shortest", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-movflags", "+faststart", "-y", blank]);
    expect(await failed(blank)).toContain("not_blank");
    expect(await failed(r.file, { ...want, durationMs: want.durationMs + 5000 })).toContain("duration");
    expect(await failed(r.file, { ...want, narrated: true })).toEqual(expect.arrayContaining(["loudness", "captions"]));
    await writeFile(join(dir, "junk.mp4"), "not a video");
    expect(await failed(join(dir, "junk.mp4"))).toEqual(["playable"]);
  });
  it("canceling stops FFmpeg promptly and reports the cancellation", async () => {
    const stop = new AbortController(), began = Date.now();
    const work = canvasRenderer.render(plan(join(dir, "card.mp4")), { dir, signal: stop.signal, onStage: async () => { setTimeout(() => stop.abort(new Error("canceled")), 300); } });
    await expect(work).rejects.toThrow("canceled");
    expect(Date.now() - began).toBeLessThan(20_000);
    const mine = (await readdir("/proc")).filter((p) => /^\d+$/.test(p));
    const left = (await Promise.all(mine.map((p) => readFile(`/proc/${p}/cmdline`, "utf8").catch(() => "")))).filter((c) => c.startsWith("ffmpeg") && c.includes(dir));
    expect(left).toEqual([]);
  });
  it("moves between scenes that stop before their recordings end", async () => {
    const one = plan(join(dir, "card.mp4")), timing = fitScene({ footageMs: 4000, trimStartMs: 0, trimEndMs: 1500, narrationMs: null });
    if (isMismatch(timing)) throw new Error("unexpected");
    const s = { ...one.scenes[0]!, timing, camera: planCamera([], timing), onScreenText: [] };
    const r = await canvasRenderer.render({ ...one, scenes: [s, s] }, { dir, signal });
    expect(r.sceneStartsMs[1]! - r.sceneStartsMs[0]!).toBe(1500);
  });
  it("an already canceled job never starts a process", () => { const a = AbortSignal.abort(new Error("canceled")); expect(() => start("ffmpeg", ["-version"], a)).toThrow("canceled"); });
  it("doesn't follow addresses inside a media file", async () => {
    const list = join(dir, "list.m3u8");
    await writeFile(list, "#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n#EXT-X-ENDLIST\n");
    expect(await probe(list, signal)).toBeNull();
    expect((await run("ffprobe", ["-v", "error", "-protocol_whitelist", "file,pipe", "http://127.0.0.1:9/x.mp4"], signal)).ok).toBe(false);
  });
  it("finds still ends without mistaking small changes, such as typing, for stillness", async () => {
    const file = join(dir, "typing.mp4");
    // A white page where a caret-sized mark appears at 1.0 s and another at 2.0 s of 4.
    await make(["-f", "lavfi", "-i", "color=c=white:s=1920x1080:r=30:d=4", "-vf", "drawbox=x=400:y=300:w=12:h=20:color=black:t=fill:enable='gte(t,1)',drawbox=x=430:y=300:w=12:h=20:color=black:t=fill:enable='gte(t,2)'", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-y", file]);
    const s = stillEnds(await grayFrames(file, 10, signal), 10, 4000);
    expect(s.headMs).toBeGreaterThan(700); expect(s.headMs).toBeLessThanOrEqual(1000); expect(s.tailMs).toBeGreaterThan(1700); expect(s.tailMs).toBeLessThanOrEqual(2100);
  });
});
