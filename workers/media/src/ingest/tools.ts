import { spawn } from "node:child_process";
import { BlockedError, JobError } from "@brag/contracts";

interface RunOptions {
  signal: AbortSignal;
  timeoutMs: number;
  /** Receives stdout as it arrives, so large output is never held in memory. */
  onData?: (chunk: Buffer) => void;
  /** Treat any reported problem as failure, even when the tool carries on. Return true for lines that are acceptable. */
  strict?: (line: string) => boolean;
}
const MAX_TEXT = 1024 * 1024;

/** Exited with an error, which for these tools nearly always means the input is bad. */
export class ToolError extends Error { override name = "ToolError"; }
const tooSlow = () => new JobError("recording_slow", "Checking this recording took too long. Try again, or record a shorter take.", true);

/**
 * Runs ffmpeg or ffprobe on an untrusted file. Always an argument array, never a shell. The child sees only PATH,
 * so no credential can reach it, and it is killed on cancel or timeout. Resolves after the process is really gone.
 */
export function run(tool: "ffmpeg" | "ffprobe", args: string[], o: RunOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    if (o.signal.aborted) return reject(o.signal.reason);
    const child = spawn(tool, args, { shell: false, stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV } });
    const out: Buffer[] = [];
    let size = 0, err = "", failure: unknown;
    const stop = (reason: unknown) => { failure ??= reason; child.kill("SIGKILL"); };
    const onAbort = () => stop(o.signal.reason);
    o.signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => stop(tooSlow()), o.timeoutMs);
    child.stdout.on("data", (b: Buffer) => {
      if (o.onData) return o.onData(b);
      size += b.length;
      if (size > MAX_TEXT) stop(new ToolError(`${tool} printed too much`)); else out.push(b);
    });
    child.stderr.on("data", (b: Buffer) => { err = (err + b.toString()).slice(-2000); });
    child.on("error", (e: NodeJS.ErrnoException) => { failure ??= e.code === "ENOENT" ? new BlockedError("ffmpeg_unavailable") : e; });
    child.on("close", (code) => {
      clearTimeout(timer); o.signal.removeEventListener("abort", onAbort);
      if (failure) reject(failure);
      else if (code !== 0) reject(new ToolError(`${tool} exited with ${code}: ${err}`));
      else if (o.strict && err.split("\n").some((l) => l.trim() && !o.strict!(l))) reject(new ToolError(`${tool} reported: ${err}`));
      else resolve(Buffer.concat(out).toString());
    });
  });
}
