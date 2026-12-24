"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Storyboard } from "@brag/contracts";
import { Button } from "@/components/ui";
import { saveOutline } from "./actions";

export function RestoreButton({ projectId, parentId, board, version }: { projectId: string; parentId: string; board: Storyboard; version: number }) {
  const router = useRouter(), [pending, start] = useTransition(), [error, setError] = useState<string | null>(null);
  return <div><Button disabled={pending} onClick={() => start(async () => {
    try {
      const r = await saveOutline(projectId, parentId, board);
      if (r.ok) router.push(`/projects/${projectId}/storyboard`);
      else setError(r.fields && Object.keys(r.fields).length ? `This version can't be restored as it is. ${Object.values(r.fields)[0]}` : `${r.error} Reload the page and try again.`);
    } catch { setError("Brag couldn't be reached. Try again."); }
  })}>{pending ? "Restoring…" : `Restore version ${version}`}</Button>{error && <p role="alert" className="mt-2 max-w-md text-sm text-bad">{error}</p>}</div>;
}
