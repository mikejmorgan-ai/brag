"use client";
import { useEffect, useState } from "react";
import type { JobStatus } from "@brag/contracts";

export interface Check { status: JobStatus; detail: string | null; canceling: boolean; unreachable: boolean }

/** Follows one check until it ends. Only saved state and saved messages are shown; there's no invented progress. */
export function useCheck(jobId: string | null, onDone: (status: JobStatus) => void): Check | null {
  const [check, setCheck] = useState<(Check & { jobId: string }) | null>(null);
  useEffect(() => {
    if (!jobId) return;
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
        if (!r.ok) throw new Error();
        const { job, events } = await r.json() as { job: { status: JobStatus; cancel_requested_at: string | null }; events: { type: string; message: string }[] };
        if (!live) return;
        setCheck({ jobId, status: job.status, detail: events.findLast((e) => e.type.startsWith("recording."))?.message ?? null, canceling: !!job.cancel_requested_at, unreachable: false });
        if (job.status === "queued" || job.status === "running") timer = setTimeout(tick, 1500); else onDone(job.status);
      } catch {
        if (!live) return;
        setCheck((c) => ({ jobId, status: "queued", detail: null, canceling: false, ...(c?.jobId === jobId ? c : {}), unreachable: true }));
        timer = setTimeout(tick, 5000);
      }
    };
    void tick();
    return () => { live = false; clearTimeout(timer); };
  }, [jobId, onDone]);
  return check?.jobId === jobId ? check : null;
}
