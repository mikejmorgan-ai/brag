"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { JobPanel } from "@/components/job-panel";

/**
 * JobPanel reloads the page when it sees a job finish. A quick job can finish between the page render and the
 * panel's first check, so look once more and reload if that happened.
 */
export function WatchedJob({ active, ...panel }: { jobId: string; title: string; workerOnline: boolean; active: boolean }) {
  const router = useRouter(), { jobId } = panel;
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(async () => {
      const r = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" }).catch(() => null);
      const status = r?.ok ? ((await r.json()) as { job: { status: string } }).job.status : "queued";
      if (status !== "queued" && status !== "running") router.refresh();
    }, 1000);
    return () => clearTimeout(timer);
  }, [active, jobId, router]);
  return <JobPanel {...panel} />;
}
