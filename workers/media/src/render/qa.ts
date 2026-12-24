import { DURATION_LIMITS, type RenderQa } from "@brag/contracts";
import { CAPTION } from "../compose/captions.ts";
import { overlaps } from "../compose/camera.ts";
import { HEIGHT, SAFE, WIDTH, type RenderReport } from "../compose/types.ts";
import { loudness, LOCAL_ONLY, probe } from "../media/probe.ts";
import { MediaProcessError, run } from "../media/run.ts";
import { FPS, framesToMs } from "@brag/contracts/rules";

export interface QaInput { report: RenderReport; expectedFrames: number; silent: boolean; music: boolean; captionsExpected: boolean; owned: { passed: boolean; detail: string }; current: { passed: boolean; detail: string }; signal: AbortSignal }
const BLANK_SECONDS = 3, SAMPLE_FPS = 2, SW = 64, SH = 36;

/** Checks the finished file itself, not what the renderer says it did. */
export async function checkRender(q: QaInput): Promise<RenderQa> {
  const { report: r, signal } = q;
  const checks: RenderQa["checks"] = [];
  const add = (id: string, passed: boolean, detail: string) => { checks.push({ id, passed, detail }); };
  const p = await probe(r.videoPath, signal), v = p.video;
  add("streams", !!v && !!p.audio && v.codec === "h264" && p.audio.codec === "aac" && v.width === WIDTH && v.height === HEIGHT && v.pixels === "yuv420p" && Math.abs(v.fps - FPS) < 0.01,
    v && p.audio ? `${v.codec} ${v.width}×${v.height} at ${v.fps} fps, ${p.audio.codec} audio` : "A stream is missing");
  const expectedMs = framesToMs(q.expectedFrames);
  add("duration", Math.abs(p.durationMs - expectedMs) <= 250 && p.durationMs <= DURATION_LIMITS.max * 1000 + 250 && p.durationMs >= DURATION_LIMITS.min * 1000 - 250, `${(p.durationMs / 1000).toFixed(2)} s, planned ${(expectedMs / 1000).toFixed(2)} s`);
  add("media", r.decoded.every((d) => d.expected - d.got <= 3), r.decoded.map((d, i) => `scene ${i + 1}: ${d.got} of ${d.expected} frames`).join(", "));

  // One pass decodes every frame and also yields tiny grayscale samples for the blank check.
  let samples: Buffer = Buffer.alloc(0), decodeError = "";
  try {
    const full = await run("ffmpeg", ["-hide_banner", "-nostdin", "-loglevel", "error", "-xerror", ...LOCAL_ONLY, "-i", r.videoPath, "-map", "0:a:0", "-f", "null", "-",
      "-map", "0:v:0", "-vf", `fps=${SAMPLE_FPS},scale=${SW}:${SH},format=gray`, "-f", "rawvideo", "pipe:1"], { signal, timeoutMs: 600_000 });
    samples = full.stdout;
  } catch (e) { if (!(e instanceof MediaProcessError)) throw e; decodeError = "The file didn't decode cleanly"; }
  add("decode", !decodeError && samples.length > 0, decodeError || "Every frame decoded without errors");
  const longest = longestBlank(samples);
  add("blank", samples.length > 0 && longest < BLANK_SECONDS, `Longest blank stretch ${longest.toFixed(1)} s`);

  const inside = (b: { x: number; y: number; width: number; height: number }) => b.x >= SAFE - 1 && b.y >= SAFE - 1 && b.x + b.width <= WIDTH - SAFE + 1 && b.y + b.height <= HEIGHT - SAFE + 1;
  const outside = r.boxes.filter((b) => !inside(b.rect)), covering = r.boxes.filter((b) => b.coversFocus && b.hadChoice);
  const colliding = r.boxes.filter((a, i) => r.boxes.some((b, j) => j > i && a.fromFrame < b.toFrame && b.fromFrame < a.toFrame && overlaps(a.rect, b.rect) > 0));
  const badTimes = r.cues.filter((c, i) => c.endMs <= c.startMs || c.endMs > expectedMs || c.lines.length > CAPTION.maxLines || (i > 0 && c.startMs < r.cues[i - 1]!.endMs - 1));
  add("text", !outside.length && !covering.length && !colliding.length && !badTimes.length && (!q.captionsExpected || r.cues.length > 0),
    outside.length ? `${outside.length} text boxes leave the safe area` : covering.length ? `${covering.length} text boxes cover a focus area` : colliding.length ? `${colliding.length} text boxes overlap each other` : badTimes.length ? `${badTimes.length} captions have bad timing or length`
      : q.captionsExpected && !r.cues.length ? "Captions were expected but none were made" : `${r.boxes.length} text boxes inside the safe area, ${r.cues.length} captions in order`);

  const l = p.audio ? await loudness(r.videoPath, signal) : null;
  add("sound", q.silent && !q.music ? l?.integrated === null : l?.integrated != null && l.integrated > -22 && l.integrated < -12 && l.peak <= 0,
    q.silent && !q.music ? "No sound, as requested" : l?.integrated == null ? `The ${q.silent ? "music" : "narration"} can't be heard` : `${l.integrated.toFixed(1)} LUFS, peak ${l.peak.toFixed(1)} dB`);
  add("ownership", q.owned.passed, q.owned.detail);
  add("manifest", q.current.passed, q.current.detail);
  return { passed: checks.every((c) => c.passed), checks };
}

/** Longest run of samples that are one flat tone, in seconds. */
export function longestBlank(gray: Buffer): number {
  const size = SW * SH;
  let run = 0, longest = 0;
  for (let at = 0; at + size <= gray.length; at += size) {
    let sum = 0, square = 0;
    for (let i = at; i < at + size; i++) { const g = gray[i]!; sum += g; square += g * g; }
    const spread = Math.sqrt(Math.max(0, square / size - (sum / size) ** 2));
    run = spread < 1.5 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest / SAMPLE_FPS;
}
