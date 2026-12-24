import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { JobError } from "@brag/contracts";
import { framesToMs } from "@brag/contracts/rules";
import { loudness, LOCAL_ONLY, QUIET } from "../media/probe.ts";
import { run } from "../media/run.ts";
import { composeMusic, duck, RATE } from "./music.ts";
import type { Composition } from "./types.ts";

/** Common target for online video. */
export const TARGET_LUFS = -16;
/** The music's level next to the voice: about an eighth while someone is speaking, a third on the cards. */
const LEVEL = { open: 0.34, under: 0.12 };
/** Without a voice the music carries the video. */
const ALONE = { open: 0.7, under: 0.7 };
const PCM = ["-ar", String(RATE), "-ac", "2", "-c:a", "pcm_s16le"];

/** Places each narration file at its scene, sets it to one loudness in a measured second pass, then lays music under it. */
export async function mixSound(c: Composition, sceneStarts: number[], totalFrames: number, signal: AbortSignal): Promise<string> {
  const totalMs = framesToMs(totalFrames), total = (totalMs / 1000).toFixed(3), out = join(c.workDir, "sound.wav");
  const parts = c.scenes.flatMap((s, i) => (s.narration ? [{ file: s.narration.file, at: Math.round(framesToMs(sceneStarts[i]!) + s.narration.atMs), durationMs: s.narration.durationMs }] : []));
  const voice = parts.length ? await mixNarration(parts, c.workDir, total, signal) : null;
  if (!c.music) {
    if (voice) return voice;
    await run("ffmpeg", [...QUIET, "-y", "-f", "lavfi", "-i", `anullsrc=r=${RATE}:cl=stereo`, "-t", total, ...PCM, out], { signal });
    return out;
  }
  const music = composeMusic(totalMs, framesToMs(c.openingFrames)), bed = join(c.workDir, "music.f32");
  duck(music, parts.map((p) => [p.at, p.at + p.durationMs]), voice ? LEVEL : ALONE);
  await writeFile(bed, new Uint8Array(music.buffer), { signal });
  const raw = ["-f", "f32le", "-ar", String(RATE), "-ac", "2", ...LOCAL_ONLY, "-i", bed];
  await run("ffmpeg", [...QUIET, "-y", ...raw, ...(voice ? [...LOCAL_ONLY, "-i", voice] : []), "-filter_complex",
    `${voice ? "[0:a][1:a]amix=inputs=2:normalize=0:duration=longest," : "[0:a]"}alimiter=limit=0.84:level=0[out]`, "-map", "[out]", "-t", total, ...PCM, out], { signal });
  return out;
}

async function mixNarration(parts: { file: string; at: number }[], dir: string, total: string, signal: AbortSignal): Promise<string> {
  const mixed = join(dir, "mix.wav"), out = join(dir, "narration.wav");
  const graph = parts.map((p, i) => `[${i}:a:0]aresample=${RATE},aformat=channel_layouts=stereo,adelay=${p.at}:all=1[n${i}]`).join(";");
  await run("ffmpeg", [...QUIET, "-y", ...parts.flatMap((p) => [...LOCAL_ONLY, "-i", p.file]), "-filter_complex",
    `${graph};${parts.map((_, i) => `[n${i}]`).join("")}amix=inputs=${parts.length}:normalize=0:dropout_transition=0,apad[out]`, "-map", "[out]", "-t", total, ...PCM, mixed], { signal });
  const m = await loudness(mixed, signal);
  if (m.integrated === null) throw new JobError("narration_silent", "The narration files contain no sound.");
  await run("ffmpeg", [...QUIET, "-y", ...LOCAL_ONLY, "-i", mixed, "-af",
    `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11:measured_I=${m.integrated}:measured_TP=${m.peak}:measured_LRA=${m.range}:measured_thresh=${m.threshold}:linear=true`, ...PCM, out], { signal });
  return out;
}
