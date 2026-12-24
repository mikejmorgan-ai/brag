import { z } from "zod";
import { JobError } from "@brag/contracts";
import { LOCAL_ONLY, MediaProcessError, QUIET, run } from "./run.ts";

const num = z.coerce.number();
const probed = z.object({
  streams: z.array(z.object({
    codec_type: z.string(), codec_name: z.string().optional(), width: z.number().optional(), height: z.number().optional(), pix_fmt: z.string().optional(),
    avg_frame_rate: z.string().optional(), color_space: z.string().optional(), channels: z.number().optional(), sample_rate: num.optional(), nb_read_packets: num.optional(),
  })).default([]),
  format: z.object({ duration: num.optional(), size: num.optional(), format_name: z.string().optional() }).default({}),
});
export interface Probe {
  durationMs: number; bytes: number; format: string;
  video: { codec: string; width: number; height: number; pixels: string; fps: number; colorSpace: string | null } | null;
  audio: { codec: string; channels: number; sampleRate: number } | null;
}
export async function probe(path: string, signal: AbortSignal): Promise<Probe> {
  let parsed: z.infer<typeof probed>;
  try {
    const { stdout } = await run("ffprobe", ["-v", "error", ...LOCAL_ONLY, "-show_streams", "-show_format", "-of", "json", path], { signal, timeoutMs: 30_000 });
    parsed = probed.parse(JSON.parse(stdout.toString()));
  } catch (e) {
    if (signal.aborted) throw signal.reason;
    if (e instanceof MediaProcessError || e instanceof z.ZodError || e instanceof SyntaxError) throw new JobError("media_unreadable", "A media file couldn't be read. It may be damaged.");
    throw e;
  }
  const v = parsed.streams.find((s) => s.codec_type === "video"), a = parsed.streams.find((s) => s.codec_type === "audio");
  const [n = 0, d = 1] = (v?.avg_frame_rate ?? "0/1").split("/").map(Number);
  return {
    durationMs: Math.round((parsed.format.duration ?? 0) * 1000), bytes: parsed.format.size ?? 0, format: parsed.format.format_name ?? "",
    video: v ? { codec: v.codec_name ?? "", width: v.width ?? 0, height: v.height ?? 0, pixels: v.pix_fmt ?? "", fps: d ? n / d : 0, colorSpace: v.color_space && v.color_space !== "unknown" ? v.color_space : null } : null,
    audio: a ? { codec: a.codec_name ?? "", channels: a.channels ?? 0, sampleRate: a.sample_rate ?? 0 } : null,
  };
}

/** Integrated loudness in LUFS and true peak in dBTP. Null loudness means silence. */
export async function loudness(path: string, signal: AbortSignal): Promise<{ integrated: number | null; peak: number; range: number; threshold: number }> {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostdin", ...LOCAL_ONLY, "-i", path, "-vn", "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"], { signal });
  const m = /\{[^{}]*"input_i"[^{}]*\}/.exec(stderr);
  const j = m ? (JSON.parse(m[0]) as Record<string, string>) : {};
  const i = Number(j.input_i);
  return { integrated: Number.isFinite(i) && i > -69 ? i : null, peak: Number(j.input_tp), range: Number(j.input_lra), threshold: Number(j.input_thresh) };
}
export { LOCAL_ONLY, QUIET };
