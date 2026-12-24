import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { BlockedError, JobError, jobPayloads, jobResults } from "@brag/contracts";
import type { BlockedCode, Database, JobKind, JobPayload, JobResult, Json } from "@brag/contracts";
import type { Db } from "./client.ts";

export type Job = Database["public"]["Tables"]["jobs"]["Row"];
type FinishArgs = Database["public"]["Functions"]["finish_job"]["Args"];
export interface JobContext<K extends JobKind = JobKind> {
  db: Db; job: Job; workerId: string; payload: JobPayload<K>;
  /** Aborts on cancellation, timeout, lost lease or shutdown. Pass it to everything that waits. */
  signal: AbortSignal;
  /** Persist a real event. Messages are shown to users: no secrets, tokens or typed values. */
  log(type: string, message: string, data?: Json, level?: "info" | "warn" | "error"): Promise<void>;
}
export type Handlers = { [K in JobKind]?: (ctx: JobContext<K>) => Promise<JobResult<K>> };

export interface RunnerOptions {
  db: Db;
  handlers: Handlers;
  /** Kinds that can't run now, and why. Reported to the UI; claimed jobs finish as blocked. */
  unavailable?: () => Promise<Partial<Record<JobKind, BlockedCode>>>;
  concurrency?: number;
  leaseSeconds?: number;
  pollMs?: number;
  workerId?: string;
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((r) => {
  if (signal.aborted) return r();
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal.removeEventListener("abort", done); r(); }
  signal.addEventListener("abort", done);
});
const print = (level: string, msg: string, extra: object = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, ...extra }));

export class Runner {
  readonly workerId: string;
  readonly #o: RunnerOptions;
  readonly #stop = new AbortController();
  #blocked: Partial<Record<JobKind, BlockedCode>> = {};
  constructor(options: RunnerOptions) {
    this.#o = options;
    this.workerId = options.workerId ?? `${hostname()}-${randomUUID().slice(0, 8)}`;
  }
  get kinds() { return Object.keys(this.#o.handlers) as JobKind[]; }
  stop() { this.#stop.abort(new Error("shutdown")); }

  async hello() {
    this.#blocked = (await this.#o.unavailable?.()) ?? {};
    const { error } = await this.#o.db.rpc("worker_hello", { p_worker: this.workerId, p_kinds: this.kinds, p_unavailable: this.#blocked });
    if (error) throw new Error(`worker_hello failed: ${error.message}`);
  }

  async run(): Promise<void> {
    await this.hello();
    print("info", "worker online", { worker: this.workerId, kinds: this.kinds, unavailable: this.#blocked });
    const beat = setInterval(() => { this.hello().catch((e) => print("warn", "hello failed", { error: String(e) })); }, 15_000);
    try {
      await Promise.all(Array.from({ length: this.#o.concurrency ?? 1 }, async () => {
        while (!this.#stop.signal.aborted) {
          const ran = await this.runOnce().catch((e) => { print("error", "loop error", { error: String(e) }); return false; });
          if (!ran) await sleep(this.#o.pollMs ?? 1500, this.#stop.signal);
        }
      }));
    } finally { clearInterval(beat); }
  }

  /** Claims and runs at most one job. Returns false when the queue is empty. */
  async runOnce(): Promise<boolean> {
    const lease = this.#o.leaseSeconds ?? 30;
    const { data, error } = await this.#o.db.rpc("claim_job", { p_worker: this.workerId, p_kinds: this.kinds, p_lease_seconds: lease });
    if (error) throw new Error(`claim_job failed: ${error.message}`);
    const job = data?.[0];
    if (!job) return false;
    await this.#execute(job, lease);
    return true;
  }

  async #execute(job: Job, lease: number) {
    const { db } = this.#o;
    const abort = new AbortController();
    const onStop = () => abort.abort(new JobError("worker_shutdown", "The worker shut down before this job finished.", true));
    this.#stop.signal.addEventListener("abort", onStop);
    const timeout = setTimeout(() => abort.abort(new JobError("timeout", `This job passed its ${job.timeout_seconds}-second limit.`)), job.timeout_seconds * 1000);
    let canceled = false, lost = false;
    const beat = setInterval(async () => {
      const { data: state, error } = await db.rpc("heartbeat_job", { p_job_id: job.id, p_worker: this.workerId, p_attempt: job.attempt, p_lease_seconds: lease });
      if (error) return; // Transient; the lease expires on its own if this persists.
      if (state === "cancel") { canceled = true; abort.abort(new Error("canceled")); }
      if (state === "lost") { lost = true; abort.abort(new Error("lease lost")); }
    }, Math.min(2000, (lease * 1000) / 3));

    const log: JobContext["log"] = async (type, message, eventData = {}, level = "info") => {
      const { error } = await db.from("job_events").insert({ workspace_id: job.workspace_id, job_id: job.id, attempt: job.attempt, type, message: message.slice(0, 1000), data: eventData as NonNullable<Json>, level });
      if (error) print("warn", "event not saved", { job: job.id, error: error.message });
    };
    const finish = async (args: { p_status: Job["status"]; p_result?: NonNullable<Json>; p_error?: NonNullable<Json>; p_blocked_code?: string; p_retryable?: boolean }) => {
      if (lost) return;
      const { data: final, error } = await db.rpc("finish_job", { p_job_id: job.id, p_worker: this.workerId, p_attempt: job.attempt, ...args } as FinishArgs);
      if (error) throw new Error(error.message);
      print("info", "job finished", { job: job.id, kind: job.kind, status: final });
    };

    try {
      await log("job.started", `Attempt ${job.attempt} of ${job.max_attempts} started`);
      const blocked = this.#blocked[job.kind];
      if (blocked) throw new BlockedError(blocked);
      const payload = jobPayloads[job.kind].safeParse(job.payload);
      if (!payload.success) throw new JobError("invalid_payload", "This job's settings are invalid.");
      const handler = this.#o.handlers[job.kind] as (c: JobContext) => Promise<unknown>;
      // Race so a handler that ignores the signal still can't hold the job past its limit.
      const aborted = new Promise<never>((_, reject) => abort.signal.addEventListener("abort", () => reject(abort.signal.reason), { once: true }));
      const work = handler({ db, job, workerId: this.workerId, payload: payload.data as never, signal: abort.signal, log });
      work.catch(() => {});
      const result = jobResults[job.kind].parse(await Promise.race([work, aborted]));
      await log("job.completed", "Finished and verified");
      await finish({ p_status: "completed", p_result: result as NonNullable<Json> });
    } catch (e) {
      const reason = abort.signal.aborted ? abort.signal.reason : e;
      if (canceled) { await log("job.canceled", "Canceled"); await finish({ p_status: "canceled" }); }
      else if (reason instanceof BlockedError) {
        await log("job.blocked", reason.message, { code: reason.code }, "warn");
        await finish({ p_status: "blocked", p_blocked_code: reason.code, p_error: { code: reason.code, message: reason.message } });
      } else {
        const known = reason instanceof JobError;
        // Unknown errors can carry internal detail: log them for operators, show users a plain message.
        if (!known) print("error", "job error", { job: job.id, error: reason instanceof Error ? reason.stack : String(reason) });
        const err = { code: known ? reason.code : "internal", message: known ? reason.message : "Something went wrong inside the worker." };
        await log("job.failed", err.message, { code: err.code }, "error");
        await finish({ p_status: "failed", p_error: err, p_retryable: known ? reason.retryable : true });
      }
    } finally {
      clearInterval(beat); clearTimeout(timeout);
      this.#stop.signal.removeEventListener("abort", onStop);
      // Let the handler release browsers and temp files.
      if (!abort.signal.aborted) abort.abort(new Error("finished"));
    }
  }
}

/** Standard entry point for a worker process. */
export async function serve(options: RunnerOptions) {
  const runner = new Runner(options);
  for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, () => runner.stop());
  await runner.run();
}
