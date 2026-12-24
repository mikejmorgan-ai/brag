import { open } from "node:fs/promises";
import { CAPTURE_VIEWPORT, JobError, type Box } from "@brag/contracts";
import { run, ToolError } from "./tools.ts";

export const FPS = 30;
export const LIMITS = {
  bytes: 500 * 1024 * 1024, outputBytes: 480 * 1024 * 1024,
  minSeconds: 2, maxSeconds: 185,
  /** A narrow phone-shaped window is fine; a sliver or a thumbnail isn't. */
  minLongSide: 640, minShortSide: 320, maxSide: 7680, maxPixels: 7680 * 4320 / 1.5,
  streams: 8,
} as const;
const { width: W, height: H } = CAPTURE_VIEWPORT;
const CODECS = new Set(["h264", "hevc", "vp8", "vp9", "av1"]);

const reject = (code: string, message: string) => new JobError(`recording_${code}`, message);
const unreadable = () => reject("unreadable", "This file couldn't be read as a video. It may be damaged or cut off. Record the scene again, or upload a WebM or MP4 file.");

export interface Source { demuxer: "matroska" | "mov"; stream: number; codec: string; width: number; height: number; sar: number; hadAudio: boolean }
export interface Checked { width: number; height: number; durationMs: number; frames: number; bytes: number }

/** The container is decided by the file's own first bytes, never by its name or the type the browser claimed. */
async function sniff(file: string): Promise<Source["demuxer"]> {
  const f = await open(file);
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(12), 0, 12, 0);
    if (bytesRead === 12 && buffer.readUInt32BE(0) === 0x1a45dfa3) return "matroska";
    if (bytesRead === 12 && buffer.toString("latin1", 4, 8) === "ftyp") return "mov";
  } finally { await f.close(); }
  throw unreadable();
}
/** One fixed demuxer and local files only, so a crafted file can't make ffmpeg open anything else. */
const input = (demuxer: string, file: string) => ["-protocol_whitelist", "file", "-f", demuxer, "-i", `file:${file}`];

interface ProbeStream { index: number; codec_type?: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string; r_frame_rate?: string; nb_read_frames?: string;
  sample_aspect_ratio?: string; disposition?: { attached_pic?: number }; side_data_list?: { rotation?: number }[] }
interface Probe { streams?: ProbeStream[]; format?: { duration?: string } }
async function probe(args: string[], signal: AbortSignal): Promise<Probe> {
  return JSON.parse(await run("ffprobe", ["-v", "error", "-of", "json", "-show_format", "-show_streams", ...args], { signal, timeoutMs: 60_000 })) as Probe;
}

/** Reads what the file really contains. Nothing the browser said about it is used. */
export async function inspect(file: string, signal: AbortSignal): Promise<Source> {
  const demuxer = await sniff(file);
  let info: Probe;
  try { info = await probe(input(demuxer, file), signal); }
  catch (e) { if (e instanceof ToolError) throw unreadable(); throw e; }
  const streams = info.streams ?? [];
  if (streams.length > LIMITS.streams) throw unreadable();
  const v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  if (!v) throw reject("no_video", "This file has no picture in it. Record the scene again and share a tab or window.");
  if (!v.codec_name || !CODECS.has(v.codec_name) || !v.width || !v.height) throw unreadable();
  const turned = Math.abs(v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
  const [width, height] = turned ? [v.height, v.width] : [v.width, v.height];
  if (Math.max(width, height) > LIMITS.maxSide || width * height > LIMITS.maxPixels) throw reject("too_large", `This recording is ${width} × ${height}, which is larger than Brag can process. Record at 4K or smaller.`);
  if (Math.max(width, height) < LIMITS.minLongSide || Math.min(width, height) < LIMITS.minShortSide)
    throw reject("too_small", `This recording is only ${width} × ${height}, so viewers couldn't read it. Make the window larger and record again.`);
  // Often missing from browser recordings. When present and too long, there's no reason to decode it.
  if (Number(info.format?.duration) > LIMITS.maxSeconds) throw tooLong();
  await measure(demuxer, file, v.index, signal);
  const [a, b] = (v.sample_aspect_ratio ?? "1:1").split(":").map(Number);
  const sar = a && b ? a / b : 1;
  return { demuxer, stream: v.index, codec: v.codec_name, width, height, sar: sar > 0.2 && sar < 5 ? sar : 1, hadAudio: streams.some((s) => s.codec_type === "audio") };
}
/** Real length from frame times, without decoding. A missing or false length in the file's header doesn't matter. */
async function measure(demuxer: string, file: string, stream: number, signal: AbortSignal) {
  let first = Infinity, end = -Infinity, rest = "";
  try {
    await run("ffprobe", ["-v", "error", "-select_streams", String(stream), "-show_entries", "packet=pts_time", "-of", "csv=p=0", ...input(demuxer, file)], { signal, timeoutMs: 60_000, onData: (b) => {
      const lines = (rest + b.toString("latin1")).split("\n");
      rest = lines.pop()!.slice(0, 100);
      for (const l of lines) { const at = parseFloat(l); if (at < first) first = at; if (at > end) end = at; }
    } });
  } catch (e) { if (e instanceof ToolError) throw unreadable(); throw e; }
  if (end - first > LIMITS.maxSeconds) throw tooLong();
}
const tooLong = () => reject("too_long", "This recording is longer than 3 minutes. Split the scene, or record a shorter take.");

/** Where the picture sits inside the 1920 × 1080 frame. Everything outside it is plain letterboxing. */
export function pictureBox(s: Pick<Source, "width" | "height" | "sar">): Box {
  const scale = Math.min(W / (s.width * s.sar), H / s.height);
  const even = (n: number, max: number) => Math.min(max, Math.round(n / 2) * 2);
  const width = even(s.width * s.sar * scale, W), height = even(s.height * scale, H);
  return { x: (W - width) / 2, y: (H - height) / 2, width, height };
}

/** ffmpeg skips damaged parts and still exits cleanly, so its messages decide. A recording that merely stops early is fine. */
const cutShort = (line: string) => line.includes("File ended prematurely");

/**
 * Any accepted recording in; 1920 × 1080, constant 30 fps, H.264, video only out. Frames are repeated or dropped to
 * hold the recording's own timing, because browsers write a frame only when something changes. The picture is
 * fitted, never cropped or stretched. crf 10 keeps small interface text crisp through a later zoom and re-encode.
 */
export async function normalize(file: string, output: string, s: Source, signal: AbortSignal) {
  const scale = `scale=w=${W}:h=${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int`;
  const filters = [...(s.sar === 1 ? [] : [`scale=w=trunc(iw*${s.sar.toFixed(6)}/2)*2:h=ih`]), scale,
    `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=0x0F1216`, "setsar=1", "format=yuv420p"];
  try {
    await run("ffmpeg", ["-hide_banner", "-nostdin", "-loglevel", "error", "-xerror", "-max_pixels", String(LIMITS.maxPixels), ...input(s.demuxer, file),
      "-map", `0:${s.stream}`, "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
      "-vf", filters.join(","), "-fps_mode", "cfr", "-r", String(FPS), "-t", String(LIMITS.maxSeconds + 1),
      "-c:v", "libx264", "-preset", "superfast", "-crf", "10", "-g", String(FPS), "-pix_fmt", "yuv420p",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-fflags", "+bitexact", "-fs", String(LIMITS.outputBytes), "-movflags", "+faststart", "-f", "mp4", "-y", output], { signal, timeoutMs: 210_000, strict: cutShort });
  } catch (e) { if (e instanceof ToolError) throw unreadable(); throw e; }
}

const GW = 480, GH = 270, SAMPLES_PER_SECOND = 5;

/** Decodes every frame of the finished file and looks at the picture. Throws a plain reason, or returns measured facts. */
export async function verify(file: string, bytes: number, picture: Box, signal: AbortSignal): Promise<Checked> {
  const bad = () => new JobError("recording_check_failed", "The recording couldn't be prepared correctly.", true);
  let info: Probe;
  // Two small gray pictures at a time are enough to tell a page from an empty screen, and movement from a still.
  let held: Buffer = Buffer.alloc(0), last: Buffer | undefined, samples = 0, blank = 0, changed = 0;
  const look = (g: Buffer) => {
    let lo = 255, hi = 0, moved = 0;
    for (let i = 0; i < g.length; i++) {
      const p = g[i]!;
      if (p < lo) lo = p;
      if (p > hi) hi = p;
      if (last && Math.abs(p - last[i]!) > 20) moved++;
    }
    samples++;
    if (hi - lo < 12) blank++;
    if (moved >= 2) changed++;
    last = g;
  };
  try {
    info = await probe(["-count_frames", ...input("mov", file)], signal);
    // Ignore the bars and the picture's outermost edge, which would hide an empty picture.
    const crop = `crop=${picture.width - 8}:${picture.height - 8}:${picture.x + 4}:${picture.y + 4}`;
    await run("ffmpeg", ["-hide_banner", "-nostdin", "-loglevel", "error", "-xerror", ...input("mov", file), "-an",
      "-vf", `${crop},fps=${SAMPLES_PER_SECOND},scale=${GW}:${GH}:flags=area,format=gray`, "-f", "rawvideo", "pipe:1"], { signal, timeoutMs: 80_000, onData: (b) => {
      held = held.length ? Buffer.concat([held, b]) : b;
      while (held.length >= GW * GH) { look(Buffer.from(held.subarray(0, GW * GH))); held = held.subarray(GW * GH); }
    } });
  } catch (e) { if (e instanceof ToolError) throw bad(); throw e; }

  const s = info.streams?.[0], frames = Number(s?.nb_read_frames), durationMs = Math.round(Number(info.format?.duration) * 1000);
  if (info.streams?.length !== 1 || s?.codec_name !== "h264" || s.pix_fmt !== "yuv420p" || s.width !== W || s.height !== H || s.r_frame_rate !== `${FPS}/1`) throw bad();
  if (bytes >= LIMITS.outputBytes) throw reject("too_large", "This recording is too detailed to process at this length. Record a shorter take.");
  if (!(Math.abs(durationMs - (frames * 1000) / FPS) <= 50)) throw bad();
  if (durationMs > LIMITS.maxSeconds * 1000) throw tooLong();
  if (durationMs < LIMITS.minSeconds * 1000) throw reject("too_short", "This recording is less than 2 seconds long. Record the whole scene, then stop.");
  if (!samples || blank >= samples * 0.8) throw reject("blank", "This recording is blank. Your app may have been hidden or still loading. Check that you shared the right tab or window, then record again.");
  if (changed < Math.max(2, Math.ceil(samples * 0.02))) throw reject("frozen", "Almost nothing moves in this recording. You may have shared a different tab or window from the one you used. Record again.");
  return { width: W, height: H, durationMs, frames, bytes };
}
