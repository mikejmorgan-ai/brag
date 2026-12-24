import { open, readFile, rm, stat } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { JobError } from "@brag/contracts";
import { findBlankSpans, MOTION, SAMPLE, StillFinder, type BlankSpan } from "./blank.ts";
import { OUTPUT, RECORDING } from "./limits.ts";
import { run, ToolError, type RunOptions } from "./run.ts";

export interface Tools { ffmpeg: string; ffprobe: string }
/** The file itself is the problem, so trying again can't help. The message is shown to the founder. */
export class RejectedRecording extends JobError {
  constructor(message: string, code = "recording_invalid") { super(code, message, false); this.name = "RejectedRecording"; }
}
export interface Source { container: "webm" | "mp4"; codec: string; width: number; height: number; durationMs: number; hadAudio: boolean }
type Base = Pick<RunOptions, "signal" | "cwd">;

/** Decides the demuxer from the file's own first bytes, so playlists and other text formats never reach FFmpeg. */
export async function sniffContainer(path: string): Promise<Source["container"] | null> {
  const f = await open(path, "r");
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(12), 0, 12, 0);
    if (bytesRead < 12) return null;
    if (buffer.readUInt32BE(0) === 0x1a45dfa3) return "webm";
    return buffer.toString("latin1", 4, 8) === "ftyp" ? "mp4" : null;
  } finally { await f.close(); }
}
const DEMUXER = { webm: "matroska", mp4: "mov" } as const;
/** Local files only, one known demuxer, screen-recording codecs only. Audio decoders are listed so files with sound can be probed; sound is never decoded. */
const input = (c: Source["container"], path: string) =>
  ["-protocol_whitelist", "file", "-f", DEMUXER[c], "-codec_whitelist", "vp8,vp9,av1,libdav1d,libaom-av1,h264,hevc,aac,mp3,mp3float,opus,libopus,vorbis,libvorbis", "-max_pixels", String(RECORDING.maxPixels), "-i", path];
const CODECS = ["vp8", "vp9", "av1", "h264", "hevc"];

interface Stream {
  codec_type?: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string; avg_frame_rate?: string; sample_aspect_ratio?: string;
  side_data_list?: { rotation?: number }[]; disposition?: { attached_pic?: number };
}
const parseProbe = (raw: string) => {
  const p = JSON.parse(raw) as { streams?: Stream[]; format?: { duration?: string } };
  return { streams: p.streams ?? [], durationMs: Math.round(Number(p.format?.duration ?? 0) * 1000) };
};
const UNREADABLE = "This file couldn't be read as a video. It may be damaged or incomplete. Record the scene again.";
const asRejection = (e: unknown, message: string) => { if (e instanceof ToolError) throw new RejectedRecording(message); throw e; };

export async function probe(tools: Tools, path: string, base: Base): Promise<Source> {
  const container = await sniffContainer(path);
  if (!container) throw new RejectedRecording("This file isn't a WebM or MP4 video. Upload a screen recording in one of those formats.");
  const raw = await run(tools.ffprobe, ["-v", "error", ...input(container, path), "-show_streams", "-show_format", "-of", "json"], { ...base, timeoutMs: 20_000 }).catch((e) => asRejection(e, UNREADABLE));
  const { streams } = parseProbe(raw), v = streams.find((s) => s.codec_type === "video");
  if (!v || v.disposition?.attached_pic) throw new RejectedRecording("This file has no video in it.");
  if (!v.codec_name || !CODECS.includes(v.codec_name)) throw new RejectedRecording("This video uses a format Brag can't read. Save it as H.264 MP4 or WebM and try again.");
  const [sw = 1, sh = 1] = (v.sample_aspect_ratio ?? "1:1").split(":").map((n) => Number(n) || 1);
  let width = Math.round((v.width ?? 0) * (sw / sh)), height = v.height ?? 0;
  if (Math.abs(v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90) [width, height] = [height, width];
  if (Math.min(width, height) < RECORDING.minSide) throw new RejectedRecording(`This video is only ${width} × ${height}, too small to read on screen. Record a larger window.`);
  if (Math.max(width, height) > RECORDING.maxSide || width * height > RECORDING.maxPixels) throw new RejectedRecording(`This video is ${width} × ${height}, larger than Brag can handle. Record a smaller window or share a single tab.`);

  // Browser recordings carry no duration, and a header can claim anything. Packet times are the real length.
  const times = (await run(tools.ffprobe, ["-v", "error", ...input(container, path), "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0"],
    { ...base, timeoutMs: 30_000, maxOutput: 3_000_000 }).catch((e) => asRejection(e, UNREADABLE))).split("\n").map(parseFloat).filter(Number.isFinite);
  let first = Infinity, last = -Infinity;
  for (const t of times) { first = Math.min(first, t); last = Math.max(last, t); }
  const durationMs = times.length ? Math.round((last - first) * 1000) : 0;
  if (times.length < 2 || durationMs < RECORDING.minMs) throw new RejectedRecording("This recording is under a second long. Record the scene again and stop when the last step is done.");
  if (durationMs > RECORDING.maxMs) throw new RejectedRecording(`This recording is longer than ${RECORDING.stopMs / 60_000} minutes. Record one scene at a time.`);
  return { container, codec: v.codec_name, width, height, durationMs, hadAudio: streams.some((s) => s.codec_type === "audio") };
}

export interface Normalized { path: string; durationMs: number; blank: BlankSpan[]; blankShare: number; stills: [number, number][] }
/**
 * Video only, 1920 × 1080, constant 30 fps. The picture is scaled to fit and never stretched or cropped.
 * One decode also writes tiny grayscale samples of the original picture, before bars are added, to look for blank footage.
 */
export async function normalize(tools: Tools, path: string, source: Source, base: Base): Promise<Normalized> {
  const out = join(base.cwd, "scene.mp4"), samples = join(base.cwd, "samples.gray");
  const { width: w, height: h, fps } = OUTPUT;
  const square = "scale=w='max(2,trunc(iw*sar/2)*2)':h=ih,setsar=1";
  const threads = String(Math.min(4, availableParallelism()));
  // Ends with the last real frame. Left alone, FFmpeg guesses how long that frame lasted and adds up to a second of still picture.
  const limit = (source.durationMs / 1000 + 1 / fps).toFixed(3);
  await run(tools.ffmpeg, ["-nostdin", "-hide_banner", "-v", "error", "-y", "-max_error_rate", "0.02", "-threads", threads, ...input(source.container, path),
    "-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1", "-t", limit,
    "-vf", `${square},scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos:out_color_matrix=bt709:out_range=tv,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p`,
    "-fps_mode", "cfr", "-r", String(fps), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-maxrate", "8M", "-bufsize", "16M", "-g", String(fps * 2), "-threads", threads,
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-movflags", "+faststart", "-f", "mp4", out,
    "-map", "0:v:0", "-t", limit, "-vf", `fps=${SAMPLE.fps}:round=down,scale=${SAMPLE.width}:${SAMPLE.height}:flags=area,format=gray`, "-fps_mode", "passthrough", "-f", "rawvideo", samples,
  ], { ...base, timeoutMs: 240_000 }).catch((e) => {
    if (e instanceof ToolError && e.timedOut) throw new JobError("recording_timeout", "Checking this recording took too long. Try a shorter take or a smaller window.");
    return asRejection(e, UNREADABLE);
  });

  // Read back what was written instead of trusting the exit code.
  const raw = await run(tools.ffprobe, ["-v", "error", ...input("mp4", out), "-show_streams", "-show_format", "-of", "json"], { ...base, timeoutMs: 20_000 });
  const { streams, durationMs } = parseProbe(raw), v = streams[0];
  const sound = streams.length === 1 && v?.codec_name === "h264" && v.width === w && v.height === h && v.pix_fmt === "yuv420p" && v.avg_frame_rate === `${fps}/1`;
  if (!sound || (await stat(out)).size > RECORDING.maxBytes) throw new JobError("recording_unverified", "The checked copy of this recording didn't pass Brag's own checks.", true);
  // Footage lost in decoding means the file was damaged partway through.
  if (durationMs < source.durationMs * 0.95 - 500 || durationMs > source.durationMs + 500) throw new RejectedRecording(UNREADABLE);
  return { path: out, durationMs, ...findBlankSpans(await readFile(samples), durationMs), stills: await findStills(tools, out, durationMs, base) };
}

/** Where nothing on screen changes in a checked recording. The render cuts these stretches short. */
export async function findStills(tools: Tools, path: string, durationMs: number, base: Base): Promise<[number, number][]> {
  const samples = join(base.cwd, "motion.gray"), size = MOTION.width * MOTION.height, frame = new Uint8Array(size), finder = new StillFinder();
  await run(tools.ffmpeg, ["-nostdin", "-hide_banner", "-v", "error", "-y", ...input("mp4", path), "-map", "0:v:0", "-an",
    "-vf", `fps=${MOTION.fps}:round=down,scale=${MOTION.width}:${MOTION.height}:flags=area,format=gray`, "-fps_mode", "passthrough", "-f", "rawvideo", samples], { ...base, timeoutMs: 120_000 });
  const f = await open(samples, "r");
  try { while ((await f.read(frame, 0, size)).bytesRead === size) finder.push(frame); } finally { await f.close(); await rm(samples, { force: true }); }
  return finder.finish(durationMs);
}
