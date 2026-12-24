import { mkdtempSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BlockedError } from "@brag/contracts";
import { recordingUnavailable } from "./index.ts";
import { at, browserWebm, cleanup, damaged, flat, mp4WithAudio, partlyBlank, resized, soundOnly, text, video, work } from "./fixtures.ts";
import { normalize, probe, RejectedRecording } from "./media.ts";
import { run } from "./run.ts";
import { RECORDING } from "./limits.ts";
import * as web from "../../../../apps/web/src/features/capture/limits.ts";

const tools = { ffmpeg: "ffmpeg", ffprobe: "ffprobe" };
const base = () => ({ signal: new AbortController().signal, cwd: mkdtempSync(join(work, "run-")) });
const convert = async (path: string) => { const b = base(), source = await probe(tools, path, b); return { source, out: await normalize(tools, path, source, b) }; };
const rejects = (path: string, message: RegExp) => expect(probe(tools, path, base())).rejects.toSatisfy((e) => e instanceof RejectedRecording && message.test(e.message));
const show = (path: string, entries: string) => execFileSync("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "csv=p=0", path], { encoding: "utf8" }).trim();
/** Average brightness of one small area of the frame at a given time. */
const luma = (path: string, x: number, y: number, t = 1) => {
  const b = execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-ss", String(t), "-i", path, "-frames:v", "1", "-vf", `crop=16:16:${x}:${y},format=gray`, "-f", "rawvideo", "pipe:1"]);
  return b.reduce((a, v) => a + v, 0) / b.length;
};
afterAll(cleanup);

describe("probe and normalize", () => {
  it("turns an uneven browser WebM without a duration into constant 30 fps H.264", async () => {
    const path = browserWebm();
    expect(show(path, "format=duration")).toBe("N/A");
    const { source, out } = await convert(path);
    expect(source).toMatchObject({ container: "webm", codec: "vp8", width: 1280, height: 720, hadAudio: false });
    expect(source.durationMs).toBeGreaterThan(3800);
    expect(Math.abs(out.durationMs - source.durationMs)).toBeLessThan(150);
    expect(show(out.path, "stream=codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate")).toBe("h264,1920,1080,yuv420p,30/1,30/1");
    const times = show(out.path, "packet=pts_time").split("\n").map(Number).sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeCloseTo(1 / 30, 3);
  });
  it("doesn't add time to a take that ends on a still screen", async () => {
    // Nothing moved after the first second, so the browser sent about one frame a second.
    const { source, out } = await convert(browserWebm("still.webm", "640x360", "lt(n,30)+eq(n,60)+eq(n,89)"));
    expect(source.durationMs).toBeGreaterThan(2900); expect(source.durationMs).toBeLessThan(3000);
    expect(Math.abs(out.durationMs - source.durationMs)).toBeLessThan(70);
  });
  it("removes sound", async () => {
    const { source, out } = await convert(mp4WithAudio());
    expect(source).toMatchObject({ container: "mp4", codec: "h264", hadAudio: true });
    expect(show(out.path, "stream=codec_type")).toBe("video");
  });
  it("fits a narrow picture between bars without stretching it", async () => {
    // A white square in the middle must still be square afterwards.
    const { source, out } = await convert(video("narrow.webm", "600x900", 2, 30, "drawbox=color=gray:t=fill,drawbox=x=200:y=350:w=200:h=200:color=white:t=fill"));
    expect(source).toMatchObject({ width: 600, height: 900 });
    expect(luma(out.path, 20, 500)).toBeLessThan(20); // Bar on the left.
    expect(luma(out.path, 1880, 500)).toBeLessThan(20); // And on the right.
    // 900 → 1080 is ×1.2, so the square is 240 × 240 around the center.
    for (const [dx, dy] of [[-110, 0], [95, 0], [0, -110], [0, 95]] as const) expect(luma(out.path, 960 + dx, 540 + dy)).toBeGreaterThan(200);
    for (const [dx, dy] of [[-145, 0], [130, 0], [0, -145], [0, 130]] as const) expect(luma(out.path, 960 + dx, 540 + dy)).toBeLessThan(160);
  });
  it("keeps going when the shared window changes size", async () => {
    const { out } = await convert(resized());
    expect(out.durationMs).toBeGreaterThan(3500);
    expect(show(out.path, "stream=width,height")).toBe("1920,1080");
    // 16:9 fills the frame at first; 4:3 has bars.
    expect(luma(out.path, 20, 500, 1)).toBeGreaterThan(30);
    expect(luma(out.path, 20, 500, 3)).toBeLessThan(20);
  });
  it("finds fully blank footage of any shade, and blank stretches", async () => {
    for (const c of ["black", "white", "0x336699"]) expect((await convert(flat(`${c}.webm`, c))).out.blankShare).toBe(1);
    const { out } = await convert(partlyBlank());
    expect(out.blankShare).toBeLessThan(0.6);
    expect(out.blank).toHaveLength(1);
    expect(Math.abs(out.blank[0]!.startMs - 2000)).toBeLessThanOrEqual(500); expect(Math.abs(out.blank[0]!.endMs - 4000)).toBeLessThanOrEqual(500);
    expect((await convert(browserWebm("busy.webm"))).out.blank).toEqual([]);
  });
});

describe("rejections", () => {
  it("text, playlists and files without video", async () => {
    await rejects(text(), /isn't a WebM or MP4/);
    writeFileSync(at("list.mp4"), "#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:1/a.ts\n"); await rejects(at("list.mp4"), /isn't a WebM or MP4/);
    writeFileSync(at("empty.webm"), ""); await rejects(at("empty.webm"), /isn't a WebM or MP4/);
    writeFileSync(at("header.webm"), Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(500, 7)])); await rejects(at("header.webm"), /couldn't be read/);
    await rejects(soundOnly(), /no video/);
  });
  it("damaged footage", async () => { await expect(convert(damaged())).rejects.toBeInstanceOf(RejectedRecording); });
  it("too short, too long, too small", async () => {
    await rejects(video("blink.webm", "640x360", 0.4), /under a second/);
    await rejects(video("long.mp4", "320x240", 320, 1), /longer than 5 minutes/);
    await rejects(video("tiny.webm", "128x96"), /too small/);
  });
  it("too large, and codecs that aren't for screen recordings", async () => {
    await rejects(video("huge.mp4", "8000x200", 1.5, 5), /larger than Brag can handle/);
    execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:duration=2", "-c:v", "mpeg4", at("old.mp4")]);
    await rejects(at("old.mp4"), /can't read|couldn't be read/);
  });
});

describe("child processes", () => {
  it("reports missing FFmpeg as blocked", async () => {
    await expect(run("brag-no-such-ffmpeg", [], { ...base(), timeoutMs: 1000 })).rejects.toSatisfy((e) => e instanceof BlockedError && e.code === "ffmpeg_unavailable");
    expect(await recordingUnavailable({ ffmpeg: "brag-no-such-ffmpeg", ffprobe: "ffprobe" })).toBe("ffmpeg_unavailable");
    expect(await recordingUnavailable()).toBeNull();
  });
  it("stops at the timeout, on abort and past the output cap", async () => {
    const forever = ["-f", "lavfi", "-i", "testsrc2=size=1920x1080", "-f", "null", "-"];
    await expect(run("ffmpeg", forever, { ...base(), timeoutMs: 300 })).rejects.toThrow(/300 ms limit/);
    const stop = new AbortController(); setTimeout(() => stop.abort(new Error("canceled")), 200);
    await expect(run("ffmpeg", forever, { ...base(), signal: stop.signal, timeoutMs: 20_000 })).rejects.toThrow("canceled");
    await expect(run("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2", "-f", "rawvideo", "pipe:1"], { ...base(), timeoutMs: 20_000, maxOutput: 1000 })).rejects.toThrow(/too much output/);
  });
  it("passes arguments literally and keeps the worker's environment away from the child", async () => {
    process.env.BRAG_TEST_VALUE = "hidden";
    const out = await run("env", [], { ...base(), timeoutMs: 5000 });
    delete process.env.BRAG_TEST_VALUE;
    expect(out).not.toContain("hidden");
    expect(await run("echo", ["$(id) && echo two; echo three"], { ...base(), timeoutMs: 5000 })).toBe("$(id) && echo two; echo three\n");
  });
});
it("the web app checks for the same limits before uploading", () => {
  expect(web.RECORDING).toEqual({ maxBytes: RECORDING.maxBytes, minMs: RECORDING.minMs, stopMs: RECORDING.stopMs });
});
