"use client";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";
import { AutoDraft } from "./auto-draft";

/** A warning, never a block. When Brag was about to write the script by itself, it waits for the go-ahead. */
export function ReadinessGate({ reasons, projectId, startDraft }: { reasons: string[]; projectId: string; startDraft: boolean }) {
  const [anyway, setAnyway] = useState(false);
  return (
    <>
      <Notice tone="blocked" title="Your app may not be ready to film">
        <ul className="list-disc space-y-1 pl-5">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        <p className="mt-2">This was a quick look at public pages. Fix these first, or carry on if they don&apos;t matter for your video.</p>
        {startDraft && !anyway && <Button variant="secondary" className="mt-3" onClick={() => setAnyway(true)}>Write the script anyway</Button>}
      </Notice>
      {anyway && <AutoDraft projectId={projectId} />}
    </>
  );
}
