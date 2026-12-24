"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { JobKind } from "@brag/contracts";
import { startJob } from "@/app/actions";
import { Button } from "./ui";

export function StartJobButton({ label, variant = "primary", disabled, ...job }: { label: string; variant?: "primary" | "secondary"; disabled?: boolean; projectId: string; kind: JobKind; payload?: Record<string, unknown>; storyboardVersionId?: string; sceneKey?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // One key per intended run: a double click or network retry returns the same job.
  const [key, setKey] = useState(() => crypto.randomUUID());
  return (
    <div>
      <Button variant={variant} disabled={disabled || pending} onClick={() => start(async () => {
        const r = await startJob({ ...job, idempotencyKey: key });
        if (r.ok) { setError(null); setKey(crypto.randomUUID()); router.refresh(); } else setError(r.error);
      })}>{pending ? "Starting…" : label}</Button>
      {error && <p role="alert" className="mt-2 max-w-md text-sm text-bad">{error}</p>}
    </div>
  );
}
