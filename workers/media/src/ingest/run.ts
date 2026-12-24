import { spawn } from "node:child_process";
import { BlockedError } from "@brag/contracts";

export class ToolError extends Error {
  readonly timedOut: boolean;
  constructor(message: string, timedOut = false) { super(message); this.name = "ToolError"; this.timedOut = timedOut; }
}
export interface RunOptions { signal: AbortSignal; timeoutMs: number; cwd: string; maxOutput?: number }

/**
 * Runs FFmpeg or ffprobe directly, never through a shell. The child gets no stdin and none of the worker's
 * environment (which holds the database key), and it can't outlive its timeout, the job or its output cap.
 */
export function run(command: string, args: string[], o: RunOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    if (o.signal.aborted) return reject(o.signal.reason);
    const child = spawn(command, args, { cwd: o.cwd, shell: false, stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", LC_ALL: "C" } });
    const out: Buffer[] = [];
    let size = 0, err = "", stop: unknown;
    const kill = (reason: unknown) => { stop ??= reason; child.kill("SIGKILL"); };
    const onAbort = () => kill(o.signal.reason);
    const timer = setTimeout(() => kill(new ToolError(`${command} passed its ${o.timeoutMs} ms limit`, true)), o.timeoutMs);
    o.signal.addEventListener("abort", onAbort, { once: true });
    const settle = () => { clearTimeout(timer); o.signal.removeEventListener("abort", onAbort); };
    child.stdout.on("data", (b: Buffer) => {
      size += b.length;
      if (size > (o.maxOutput ?? 1_000_000)) kill(new ToolError(`${command} wrote too much output`));
      else out.push(b);
    });
    child.stderr.on("data", (b: Buffer) => { err = (err + b.toString("utf8")).slice(-4000); });
    child.on("error", (e: NodeJS.ErrnoException) => {
      settle();
      reject(e.code === "ENOENT" || e.code === "EACCES" ? new BlockedError("ffmpeg_unavailable") : e);
    });
    child.on("close", (code) => {
      settle();
      if (stop) return reject(stop);
      if (code === 0) return resolve(Buffer.concat(out).toString("utf8"));
      if (/Unknown encoder 'libx264'/.test(err)) return reject(new BlockedError("ffmpeg_unavailable", "FFmpeg on the media worker can't write H.264 video."));
      reject(new ToolError(`${command} exited with ${code}: ${err}`));
    });
  });
}
