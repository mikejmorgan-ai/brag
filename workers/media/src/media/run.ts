import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { JobError } from "@brag/contracts";

type Child = ChildProcessByStdio<Writable, Readable, Readable>;
/** Every media process this worker has open. Tests use it to prove that cancellation leaves none. */
export const children = new Set<Child>();

export interface Running { child: Child; done: Promise<{ stdout: Buffer; stderr: string }> }
export interface RunOptions { signal: AbortSignal; timeoutMs?: number; maxOutput?: number; /** The caller reads stdout itself. */ streamOutput?: boolean }

/**
 * Starts ffmpeg or ffprobe with an argument array, never a shell. The environment is reduced to PATH so
 * worker keys never reach a process that parses customer files.
 */
export function start(command: "ffmpeg" | "ffprobe", args: string[], o: RunOptions): Running {
  o.signal.throwIfAborted();
  const child: Child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], shell: false, env: { PATH: process.env.PATH ?? "", LC_ALL: "C" } });
  children.add(child);
  const done = new Promise<{ stdout: Buffer; stderr: string }>((resolve, reject) => {
    const out: Buffer[] = [];
    let size = 0, stderr = "", failure: unknown;
    // Output nobody will read any more would keep a dead process "open" forever.
    const kill = (why: unknown) => { failure ??= why; child.kill("SIGKILL"); if (o.streamOutput) child.stdout.destroy(); };
    const onAbort = () => kill(o.signal.reason);
    o.signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => kill(new JobError("media_timeout", "Processing a media file took too long.")), o.timeoutMs ?? 120_000);
    if (!o.streamOutput) child.stdout.on("data", (d: Buffer) => {
      size += d.length;
      if (size > (o.maxOutput ?? 8 * 1024 * 1024)) kill(new JobError("media_output", "A media file produced more data than expected."));
      else out.push(d);
    });
    child.stderr.on("data", (d: Buffer) => { stderr = (stderr + d.toString()).slice(-8000); });
    child.stdin.on("error", () => { /* The exit code reports why it closed early. */ });
    const finish = (code: number | null, error?: Error) => {
      clearTimeout(timer); o.signal.removeEventListener("abort", onAbort); children.delete(child);
      if (failure) return reject(failure);
      if (error || code !== 0) return reject(new MediaProcessError(command, code, error ? error.message : stderr));
      resolve({ stdout: Buffer.concat(out), stderr });
    };
    child.once("error", (e) => finish(null, e));
    child.once("close", (code) => finish(code));
  });
  done.catch(() => {});
  return { child, done };
}
export async function run(command: "ffmpeg" | "ffprobe", args: string[], o: RunOptions) {
  const r = start(command, args, o);
  r.child.stdin.end();
  return r.done;
}

/** Holds operator detail. The runner logs it and shows users a plain message. */
export class MediaProcessError extends Error {
  constructor(readonly command: string, readonly code: number | null, readonly detail: string) {
    super(`${command} exited with ${code}: ${detail.slice(-1500)}`);
    this.name = "MediaProcessError";
  }
}

/** Input files are read from disk only: playlists or containers can't make FFmpeg fetch anything. */
export const LOCAL_ONLY = ["-protocol_whitelist", "file,pipe"];
export const QUIET = ["-hide_banner", "-nostdin", "-loglevel", "error"];

export async function hasMediaTools(signal = AbortSignal.timeout(10_000)): Promise<boolean> {
  try {
    const [encoders] = await Promise.all([run("ffmpeg", ["-hide_banner", "-encoders"], { signal }), run("ffprobe", ["-version"], { signal })]);
    return /\blibx264\b/.test(encoders.stdout.toString()) && /\baac\b/.test(encoders.stdout.toString());
  } catch { return false; }
}
