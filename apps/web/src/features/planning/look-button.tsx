"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { lookAtApp, startOutline } from "./actions";

export function LookButton({ projectId, label, variant = "primary", allowHosts }: { projectId: string; label: string; variant?: "primary" | "secondary"; allowHosts?: string[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // One key per intended run, so a double click starts one.
  const [key, setKey] = useState(() => crypto.randomUUID());
  return (
    <div>
      <Button variant={variant} disabled={pending} onClick={() => start(async () => {
        const r = await lookAtApp({ projectId, idempotencyKey: key, allowHosts });
        setError(r.ok ? null : r.error);
        if (r.ok) setKey(crypto.randomUUID());
      })}>{pending ? "Starting…" : label}</Button>
      {error && <p role="alert" className="mt-2 max-w-md text-sm text-bad">{error}</p>}
    </div>
  );
}

/** Makes the outline, then opens it. */
export function OutlineButton({ projectId, workflowId, label, variant = "primary" }: { projectId: string; workflowId?: string; label: string; variant?: "primary" | "secondary" }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <Button variant={variant} disabled={pending} onClick={() => start(async () => {
        const r = await startOutline(projectId, workflowId);
        if (r.ok) { setError(null); router.push(`/projects/${projectId}/storyboard`); } else setError(r.error);
      })}>{pending ? "Setting up…" : label}</Button>
      {error && <p role="alert" className="mt-2 max-w-md text-sm text-bad">{error}</p>}
    </div>
  );
}
