"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reloads the page's data once work ends, including work that ended before anything here first looked. */
export function RefreshWhenDone({ jobId }: { jobId: string }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(async () => {
      const r = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" }).catch(() => null);
      const s = r?.ok ? ((await r.json()) as { job: { status: string } }).job.status : null;
      if (s && !["queued", "running"].includes(s)) router.refresh();
    }, 3000);
    return () => clearInterval(t);
  }, [jobId, router]);
  return null;
}
