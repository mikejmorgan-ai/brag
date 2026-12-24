import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobError } from "@brag/contracts";

/** Always an argument array and never a shell. Children get no credentials and can only open local files and pipes. */
export const SAFE_INPUT = ["-protocol_whitelist", "file,pipe"] as const;
const env: NodeJS.ProcessEnv = { NODE_ENV: "production", PATH: process.env.PATH, HOME: "/tmp", LANG: "C.UTF-8" };

export interface Child {
  process: ChildProcess;
  /** Ends the process and drops unread output, which would otherwise keep `done` waiting. */
  stop(): void;
  /** Settles once the process has exited, however it ended. */ done: Promise<{ code: number | null; stderr: string }>;
}
export function start(command: "ffmpeg" | "ffprobe", args: readonly string[], signal: AbortSignal): Child {
  signal.throwIfAborted();
  const process = spawn(command, args, { env, stdio: ["pipe", "pipe", "pipe"], shell: false });
  let stderr = "";
  process.stderr.on("data", (d: Buffer) => { stderr = (stderr + d.toString()).slice(-20_000); });
  // A reader that exits early closes the pipe; the exit code reports the real problem.
  process.stdin.on("error", () => {});
  const stop = () => { process.kill("SIGKILL"); process.stdout.destroy(); };
  signal.addEventListener("abort", stop, { once: true });
  const done = new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
    process.once("error", reject);
    process.once("close", (code) => resolve({ code, stderr }));
  }).finally(() => signal.removeEventListener("abort", stop));
  done.catch(() => {});
  return { process, done, stop };
}

export async function run(command: "ffmpeg" | "ffprobe", args: readonly string[], signal: AbortSignal, options: { stdin?: Uint8Array; maxBytes?: number } = {}) {
  const child = start(command, args, signal), out: Buffer[] = [];
  let size = 0, over = false;
  child.process.stdout!.on("data", (d: Buffer) => { size += d.length; if (size > (options.maxBytes ?? 64 * 1024 * 1024)) { over = true; child.stop(); } else out.push(d); });
  child.process.stdin!.end(options.stdin);
  const { code, stderr } = await child.done;
  signal.throwIfAborted();
  if (over) throw new JobError("media_too_large", "A media file was larger than Brag can process.");
  return { ok: code === 0, stdout: Buffer.concat(out), stderr };
}
export async function must(command: "ffmpeg" | "ffprobe", args: readonly string[], signal: AbortSignal, code: string, message: string, options: { stdin?: Uint8Array; maxBytes?: number } = {}) {
  const r = await run(command, args, signal, options);
  // FFmpeg's own words go to the operator's log, never to the user.
  if (!r.ok) { console.error(JSON.stringify({ level: "error", msg: `${command} failed`, code, detail: r.stderr.slice(-1500) })); throw new JobError(code, message); }
  return r;
}

export async function haveFfmpeg(): Promise<boolean> {
  const s = AbortSignal.timeout(10_000);
  try { return (await run("ffmpeg", ["-version"], s)).ok && (await run("ffprobe", ["-version"], s)).ok; } catch { return false; }
}

/** A private directory that is removed however the work ends. */
export async function withTemp<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "brag-media-"));
  try { return await work(dir); } finally { await rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
}

export interface Probe { durationMs: number; bytes: number; video: { codec: string; width: number; height: number; pixels: string; fps: number } | null; audio: { codec: string; sampleRate: number } | null }
export async function probe(file: string, signal: AbortSignal): Promise<Probe | null> {
  const r = await run("ffprobe", ["-v", "error", ...SAFE_INPUT, "-print_format", "json", "-show_format", "-show_streams", file], signal);
  if (!r.ok) return null;
  const p = JSON.parse(r.stdout.toString()) as { format?: { duration?: string; size?: string }; streams?: { codec_type: string; codec_name: string; width?: number; height?: number; pix_fmt?: string; avg_frame_rate?: string; sample_rate?: string }[] };
  const v = p.streams?.find((s) => s.codec_type === "video"), a = p.streams?.find((s) => s.codec_type === "audio");
  const [n = 0, d = 1] = (v?.avg_frame_rate ?? "0/1").split("/").map(Number);
  return { durationMs: Math.round(Number(p.format?.duration ?? 0) * 1000), bytes: Number(p.format?.size ?? 0),
    video: v ? { codec: v.codec_name, width: v.width ?? 0, height: v.height ?? 0, pixels: v.pix_fmt ?? "", fps: d ? n / d : 0 } : null,
    audio: a ? { codec: a.codec_name, sampleRate: Number(a.sample_rate ?? 0) } : null };
}

const GRID = { width: 480, height: 270 };
export type Grid = { width: number; height: number; at: (frame: number) => Uint8Array; frames: number };
/** Small grayscale copies of a recording, enough to see whether anything changed and where there is detail. */
export async function grayFrames(file: string, fps: number, signal: AbortSignal, size = GRID): Promise<Grid> {
  const r = await must("ffmpeg", ["-v", "error", ...SAFE_INPUT, "-i", file, "-an", "-vf", `fps=${fps},scale=${size.width}:${size.height}:flags=area`, "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"],
    signal, "recording_unreadable", "A video file couldn't be read.", { maxBytes: 400 * 1024 * 1024 });
  const n = size.width * size.height;
  return { ...size, frames: Math.floor(r.stdout.length / n), at: (i) => r.stdout.subarray(i * n, (i + 1) * n) };
}

/**
 * How long the picture stays unchanged at each end. Compares every pixel instead of a whole-frame average, because
 * an average misses someone typing.
 */
export function stillEnds(g: Grid, fps: number, durationMs: number): { headMs: number; tailMs: number } {
  const moved = (a: Uint8Array, b: Uint8Array) => { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > 10 && ++n >= 2) return true; return false; };
  let head = 1, tail = g.frames - 1;
  while (head < g.frames && !moved(g.at(head - 1), g.at(head))) head++;
  if (head >= g.frames) return { headMs: 0, tailMs: Math.max(0, durationMs) }; // Nothing moves at all: keep the start.
  while (tail > head && !moved(g.at(tail - 1), g.at(tail))) tail--;
  return { headMs: Math.max(0, Math.round(((head - 1) / fps) * 1000)), tailMs: Math.max(0, Math.round(durationMs - (tail / fps) * 1000)) };
}
