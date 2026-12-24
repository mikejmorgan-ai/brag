/** FIXTURE videos for tests: made by FFmpeg from synthetic patterns. Never imported by worker code. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const work = mkdtempSync(join(tmpdir(), "brag-ingest-test-"));
export const cleanup = () => rmSync(work, { recursive: true, force: true });
export const at = (name: string) => join(work, name);
const ff = (...args: string[]) => { execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", ...args], { cwd: work }); };
const vp8 = ["-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "2M"];
const pattern = (size: string, seconds: number, rate = 30) => ["-f", "lavfi", "-i", `testsrc2=size=${size}:rate=${rate}:duration=${seconds}`];

/** Like a browser recording: uneven frame times, and no duration because the output can't seek. */
export function browserWebm(name = "vfr.webm", size = "1280x720", frames = "lt(n,20)+eq(n,45)+eq(n,46)+gt(n,100)") {
  const live = execFileSync("ffmpeg", ["-nostdin", "-v", "error", ...pattern(size, 4),
    "-vf", `select='${frames}'`, "-fps_mode", "vfr", ...vp8, "-f", "webm", "-live", "1", "pipe:1"], { maxBuffer: 1e8 });
  writeFileSync(at(name), live);
  return at(name);
}
export function mp4WithAudio(name = "sound.mp4") {
  ff(...pattern("1280x720", 3), "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", name);
  return at(name);
}
export function video(name: string, size: string, seconds = 2, rate = 30, filter = "null") {
  ff(...pattern(size, seconds, rate), "-vf", filter, ...(name.endsWith(".mp4") ? ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"] : vp8), name);
  return at(name);
}
export function flat(name: string, color: string, seconds = 3) {
  ff("-f", "lavfi", "-i", `color=c=${color}:size=640x360:rate=30:duration=${seconds}`, ...vp8, name);
  return at(name);
}
export function soundOnly(name = "tone.webm") { ff("-f", "lavfi", "-i", "sine=duration=2", "-c:a", "libopus", name); return at(name); }
/** An app picture, then an empty one, then the app again. */
export function partlyBlank(name = "gap.webm") {
  ff(...pattern("640x360", 6), "-vf", "drawbox=color=white:t=fill:enable='between(t,2,4)'", ...vp8, name);
  return at(name);
}
/** The shared window was resized while recording, so the frame size changes partway. */
export function resized(name = "resized.webm") {
  video("small.webm", "640x360"); video("large.webm", "800x600");
  writeFileSync(at("list.txt"), "file small.webm\nfile large.webm\n");
  ff("-f", "concat", "-i", "list.txt", "-c", "copy", name);
  return at(name);
}
export function damaged(name = "damaged.webm") {
  const b = readFileSync(video("whole.webm", "1280x720", 3));
  for (let i = Math.floor(b.length * 0.2); i < b.length * 0.9; i++) b[i] = (i * 7919) & 255;
  writeFileSync(at(name), b);
  return at(name);
}
export function text(name = "notes.webm") { writeFileSync(at(name), "These are notes, not a video.\n".repeat(20)); return at(name); }
