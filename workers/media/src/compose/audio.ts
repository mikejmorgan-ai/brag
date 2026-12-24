import { join } from "node:path";
import { JobError } from "@brag/contracts";
import { loudness, LOCAL_ONLY, QUIET } from "../media/probe.ts";
import { run } from "../media/run.ts";
import { framesToMs } from "@brag/contracts/rules";
import type { Composition } from "./types.ts";

/** Common target for online video. */
export const TARGET_LUFS = -16;
/** Places each narration file at its scene, then sets the whole track to one loudness in a measured second pass. */
export async function mixNarration(c: Composition, sceneStarts: number[], totalFrames: number, signal: AbortSignal): Promise<string> {
  const total = (framesToMs(totalFrames) / 1000).toFixed(3), mixed = join(c.workDir, "mix.wav"), out = join(c.workDir, "narration.wav");
  const parts = c.scenes.flatMap((s, i) => (s.narration ? [{ file: s.narration.file, at: Math.round(framesToMs(sceneStarts[i]!) + s.narration.atMs) }] : []));
  const format = ["-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le"];
  if (!parts.length) {
    await run("ffmpeg", [...QUIET, "-y", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", total, ...format, out], { signal });
    return out;
  }
  const graph = parts.map((p, i) => `[${i}:a:0]aresample=48000,aformat=channel_layouts=stereo,adelay=${p.at}:all=1[n${i}]`).join(";");
  await run("ffmpeg", [...QUIET, "-y", ...parts.flatMap((p) => [...LOCAL_ONLY, "-i", p.file]), "-filter_complex",
    `${graph};${parts.map((_, i) => `[n${i}]`).join("")}amix=inputs=${parts.length}:normalize=0:dropout_transition=0,apad[out]`, "-map", "[out]", "-t", total, ...format, mixed], { signal });
  const m = await loudness(mixed, signal);
  if (m.integrated === null) throw new JobError("narration_silent", "The narration files contain no sound.");
  await run("ffmpeg", [...QUIET, "-y", ...LOCAL_ONLY, "-i", mixed, "-af",
    `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11:measured_I=${m.integrated}:measured_TP=${m.peak}:measured_LRA=${m.range}:measured_thresh=${m.threshold}:linear=true`, ...format, out], { signal });
  return out;
}
