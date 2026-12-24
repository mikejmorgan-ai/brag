import { open } from "node:fs/promises";
import type { RenderQa } from "@brag/contracts";
import { grayFrames, probe, run, SAFE_INPUT } from "../ffmpeg.ts";
import { LOUDNESS } from "./audio.ts";
import { FRAME, VIDEO } from "./layout.ts";
import { LIMITS } from "./renderer.ts";

export interface Expected { durationMs: number; frames: number; sceneStartsMs: readonly number[]; contentEndMs: number; silent: boolean; narrated: boolean; captionProblems: readonly string[]; captions: number }
const BLANK_MS = 2500, LOOK_FPS = 4;
const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** True when the index comes before the media, so playback can start before the whole file has arrived. */
async function startsFast(file: string): Promise<boolean> {
  const h = await open(file, "r");
  try {
    const b = Buffer.alloc(16);
    for (let at = 0, i = 0; i < 20; i++) {
      if ((await h.read(b, 0, 16, at)).bytesRead < 8) return false;
      const name = b.toString("latin1", 4, 8);
      if (name === "moov") return true;
      if (name === "mdat") return false;
      const size = b.readUInt32BE(0);
      at += size === 1 ? Number(b.readBigUInt64BE(8)) : size || Infinity;
    }
    return false;
  } finally { await h.close(); }
}

/** Checks the finished file itself, not what the renderer says it did. */
export async function checkVideo(file: string, want: Expected, signal: AbortSignal): Promise<RenderQa> {
  const checks: RenderQa["checks"] = [];
  const check = (id: string, passed: boolean, detail: string) => { checks.push({ id, passed, detail }); return passed; };
  const done = () => ({ passed: checks.every((c) => c.passed), checks });

  const p = await probe(file, signal);
  if (!check("playable", !!p?.video && !!p.audio, p ? "Has a picture track and a sound track." : "The file can't be read as video.") || !p?.video || !p.audio) return done();
  check("picture_format", p.video.codec === "h264" && p.video.pixels === "yuv420p" && p.video.width === VIDEO.width && p.video.height === VIDEO.height && Math.abs(p.video.fps - VIDEO.fps) < 0.01, `${p.video.codec} ${p.video.width} × ${p.video.height}, ${p.video.fps.toFixed(0)} frames a second, ${p.video.pixels}`);
  check("sound_format", p.audio.codec === "aac", p.audio.codec);
  check("duration", Math.abs(p.durationMs - want.durationMs) <= 150, `${(p.durationMs / 1000).toFixed(1)} s, planned ${(want.durationMs / 1000).toFixed(1)} s`);
  check("size", p.bytes > 0 && p.bytes < LIMITS.outputBytes, `${(p.bytes / 1024 / 1024).toFixed(1)} MB`);
  check("fast_start", await startsFast(file), "The index is at the front of the file.");

  // Decodes every frame. A truncated or damaged file fails here even when its header looks right.
  const d = await run("ffmpeg", ["-v", "error", "-xerror", ...SAFE_INPUT, "-i", file, "-map", "0:v", "-map", "0:a", "-f", "null", "-progress", "pipe:1", "-"], signal);
  const decoded = Number([...d.stdout.toString().matchAll(/^frame=(\d+)/gm)].at(-1)?.[1] ?? 0);
  if (!check("decodes", d.ok && !d.stderr.trim() && Math.abs(decoded - want.frames) <= 1, `${decoded} of ${want.frames} frames decoded.`)) return done();

  const size = { width: 320, height: 180 }, g = await grayFrames(file, LOOK_FPS, signal, size), f = want.silent ? FRAME.silent : FRAME.narrated, k = size.width / VIDEO.width;
  const spread = (px: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
    let n = 0, sum = 0, sq = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = px[y * size.width + x]!; n++; sum += v; sq += v * v; }
    return Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
  };
  let from = -1, blank = "";
  const contentStart = want.sceneStartsMs[0] ?? 0;
  for (let i = 0; i <= g.frames && !blank; i++) {
    const ms = (i / LOOK_FPS) * 1000, film = ms >= contentStart + 500 && ms < want.contentEndMs;
    const flat = i < g.frames && (film ? spread(g.at(i), Math.ceil((f.x + 24) * k), Math.ceil((f.y + 24) * k), Math.floor((f.x + f.width - 24) * k), Math.floor((f.y + f.height - 24) * k)) : spread(g.at(i), 0, 0, size.width, size.height)) < 1.2;
    if (flat && from < 0) from = ms;
    if (!flat && from >= 0) { if (ms - from >= BLANK_MS) blank = `The picture is empty from ${clock(from)} to ${clock(ms)}.`; from = -1; }
  }
  check("not_blank", !blank, blank || "No empty stretches.");

  if (want.narrated) {
    const r = await run("ffmpeg", ["-v", "info", "-nostats", ...SAFE_INPUT, "-i", file, "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"], signal), tail = r.stderr.slice(r.stderr.lastIndexOf("Summary:"));
    const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(tail)?.[1] ?? NaN), peak = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(tail)?.[1] ?? NaN);
    check("loudness", Math.abs(lufs - LOUDNESS.lufs) <= 2 && peak <= -0.5, `${lufs} LUFS, peak ${peak} dB`);
    check("captions", want.captions > 0 && want.captionProblems.length === 0, want.captionProblems[0] ?? `${want.captions} lines, all inside the safe area and off the recording.`);
  } else check("silent", true, want.silent ? "Rendered without narration or captions, as requested." : "No narration.");
  return done();
}
