"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { startJob } from "@/app/actions";
import { Notice } from "@/components/ui";

/** Writes the first script as soon as step 2 opens. The project's ID is the job's key, so reloading never starts a second one. */
export function AutoDraft({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void startJob({ projectId, kind: "draft_storyboard", idempotencyKey: projectId, payload: { conceptId: null, parentVersionId: null } })
      .then((r) => { if (r.ok) router.refresh(); else setError(r.error); }, () => setError("Brag couldn't be reached. Reload to try again."));
  }, [projectId, router]);
  return error ? <Notice tone="error" title="The script couldn't be started">{error}</Notice> : <Notice tone="info" title="Brag is writing your script">It will appear on this page when it&apos;s ready. You don&apos;t need to do anything.</Notice>;
}
