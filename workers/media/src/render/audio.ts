import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { JobError } from "@brag/contracts";
import { must, SAFE_INPUT } from "../ffmpeg.ts";

const RATE = 48_000;
/** A common target for web video, with headroom so AAC encoding can't clip. */
export const LOUDNESS = { lufs: -16, peak: -1.5 } as const;

/** Puts each narration at its exact start on a silent track, then levels the whole track in two passes. */
export async function buildAudio(clips: readonly { file: string; atMs: number }[], durationMs: number, dir: string, signal: AbortSignal): Promise<string> {
  const track = new Int16Array(Math.ceil((durationMs / 1000) * RATE));
  for (const c of clips) {
    const { stdout } = await must("ffmpeg", ["-v", "error", ...SAFE_INPUT, "-i", c.file, "-vn", "-ac", "1", "-ar", String(RATE), "-f", "s16le", "pipe:1"], signal, "narration_unreadable", "A narration file couldn't be read. Generate it again.");
    const at = Math.round((c.atMs / 1000) * RATE), n = Math.min(stdout.length >> 1, track.length - at);
    for (let i = 0; i < n; i++) track[at + i] = stdout.readInt16LE(i * 2);
  }
  const raw = join(dir, "narration.pcm"), out = join(dir, "narration.wav");
  await writeFile(raw, new Uint8Array(track.buffer));
  const input = ["-v", "info", "-nostats", ...SAFE_INPUT, "-f", "s16le", "-ar", String(RATE), "-ac", "1", "-i", raw];
  const target = `aformat=channel_layouts=stereo,loudnorm=I=${LOUDNESS.lufs}:TP=${LOUDNESS.peak}:LRA=11`;
  const failed = ["loudness_failed", "The narration couldn't be leveled."] as const;
  const { stderr } = await must("ffmpeg", [...input, "-af", `${target}:print_format=json`, "-f", "null", "-"], signal, ...failed);
  const m = JSON.parse(/\{[^{}]*\}\s*$/.exec(stderr.trim())?.[0] ?? "{}") as Record<string, string>;
  if (!Number.isFinite(Number(m.input_i))) throw new JobError("narration_silent", "The narration has no audible sound. Generate it again.");
  await must("ffmpeg", [...input, "-af", `${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`,
    "-ar", String(RATE), "-ac", "2", "-y", out], signal, ...failed);
  return out;
}
