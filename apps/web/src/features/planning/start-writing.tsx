"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui";

/** Before anything is saved, the founder picks how to start. Writing by hand is always available. */
export function StartWriting({ started, children }: { started: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) { ref.current?.scrollIntoView({ block: "start" }); ref.current?.focus({ preventScroll: true }); } }, [open]);
  // One wrapper for both states, so the editor keeps its contents when the first version is saved.
  if (open || started) return <div ref={ref} tabIndex={-1} className="scroll-mt-6 outline-none">{children}</div>;
  return (
    <section className="panel p-6" aria-labelledby="by-hand"><h2 id="by-hand" className="text-xl font-semibold">Write it yourself</h2>
      <p className="mt-2 max-w-2xl text-muted">Start from a five-scene outline: the problem, where it starts, the task, the result and what to do next. It works for any app, including ones behind a login.</p>
      <Button className="mt-5" onClick={() => setOpen(true)}>Start with a five-scene outline</Button></section>
  );
}
