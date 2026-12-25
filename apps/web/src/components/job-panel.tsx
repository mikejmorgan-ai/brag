"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { type JobKind, type JobStatus } from "@brag/contracts";
import { isOurs, plainReason } from "@/lib/plain";
import { cancelJob } from "@/app/actions";
import { Button, JobBadge } from "./ui";

interface JobData {
  job: { id: string; kind: JobKind; status: JobStatus; blocked_code: string | null; error: { code: string; message: string } | null; cancel_requested_at: string | null; attempt: number; max_attempts: number };
  events: { id: number; level: "info" | "warn" | "error"; message: string; created_at: string }[];
}
const ACTIVE: JobStatus[] = ["queued", "running"];

/**
 * Shows only persisted state and events. There is no percentage because workers don't report one.
 * `active` is whether the job was unfinished when the page rendered: a quick job can finish before the first check here.
 */
export function JobPanel({ jobId, title, workerOnline, active }: { jobId: string; title: string; workerOnline: boolean; active: boolean }) {
  const router = useRouter();
  const [data, setData] = useState<JobData | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const wasActive = useRef(active);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, live = true;
    const tick = async () => {
      try {
        const r = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
        if (!r.ok) throw new Error();
        const next = (await r.json()) as JobData;
        if (!live) return;
        setData(next); setProblem(null);
        const running = ACTIVE.includes(next.job.status);
        if (running) timer = setTimeout(tick, 1500);
        else if (wasActive.current) router.refresh();
        wasActive.current = running;
      } catch { if (live) { setProblem("Can't reach Brag right now. Retrying."); timer = setTimeout(tick, 5000); } }
    };
    void tick();
    return () => { live = false; clearTimeout(timer); };
  }, [jobId, router]);

  const job = data?.job;
  return (
    <section className="panel p-5" aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{title}</h3>
        <div className="flex items-center gap-3">
          {job ? <JobBadge status={job.status} /> : <span className="text-sm text-muted">Loading</span>}
          {job && ACTIVE.includes(job.status) && <Button variant="secondary" disabled={!!job.cancel_requested_at} onClick={async () => { const r = await cancelJob(jobId); if (!r.ok) setProblem(r.error); }}>{job.cancel_requested_at ? "Canceling" : "Cancel"}</Button>}
        </div>
      </div>
      {job?.status === "queued" && !workerOnline && <p className="mt-3 text-warn">Your request is saved. This is taking longer than usual, so you can leave and come back.</p>}
      {job?.status === "blocked" && <p className="mt-3 text-warn">{isOurs(job.blocked_code ?? "") ? plainReason(job.blocked_code!) : job.error?.message ?? plainReason(job.blocked_code ?? "")}</p>}
      {job?.status === "failed" && <p role="alert" className="mt-3 text-bad">{job.error?.message}</p>}
      {problem && <p role="status" className="mt-3 text-warn">{problem}</p>}
      {data && data.events.length > 0 && (
        <details className="mt-4" open={job && ACTIVE.includes(job.status)}>
          <summary className="text-sm font-medium text-muted">Event log ({data.events.length})</summary>
          <ol className="mt-3 max-h-72 space-y-1.5 overflow-y-auto" tabIndex={0} aria-label="Event log">
            {data.events.map((e) => (
              <li key={e.id} className="grid grid-cols-[5.5rem_1fr] gap-3">
                <time className="timecode text-muted" dateTime={e.created_at}>{new Date(e.created_at).toLocaleTimeString("en-US", { hour12: false })}</time>
                <span className={e.level === "error" ? "text-bad" : e.level === "warn" ? "text-warn" : ""}>{e.message}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
