"use client";
import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import type { ActionResult } from "@/lib/result";
import { Button, Notice } from "./ui";

type Action = (prev: unknown, form: FormData) => Promise<ActionResult>;
/** Keeps typed values after an error, moves focus to the first bad field, and announces the outcome. */
export function ActionForm({ action, submit, children, className }: { action: Action; submit: string; children: (errors: Record<string, string>) => ReactNode; className?: string }) {
  const [state, run, pending] = useActionState<ActionResult | null, FormData>(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state && !state.ok) ref.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(); }, [state]);
  const errors = state && !state.ok ? state.fields ?? {} : {};
  return (
    <form ref={ref} noValidate className={className} onSubmit={(e) => { e.preventDefault(); const d = new FormData(e.currentTarget); startTransition(() => run(d)); }}>
      {children(errors)}
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={pending}>{pending ? "Working…" : submit}</Button>
        {state?.ok && !pending && state.message && <p role="status" className="text-ok">{state.message}</p>}
      </div>
      {state && !state.ok && <div className="mt-4"><Notice tone="error" title={state.error} /></div>}
    </form>
  );
}
