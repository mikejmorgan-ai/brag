import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { type BlockedCode, type EvidenceStatus, type JobStatus } from "@brag/contracts";
import { isOurs, plainReason } from "@/lib/plain";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");
const BUTTON = {
  primary: "bg-white text-black hover:bg-[#dfe6f0]",
  secondary: "border border-line-strong text-text hover:bg-raised",
  quiet: "text-muted hover:text-text hover:bg-raised",
  danger: "border border-bad/60 text-bad hover:bg-bad/10",
} as const;
export const buttonClass = (v: keyof typeof BUTTON = "primary") =>
  cx("inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 py-2 text-[0.9375rem] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55", BUTTON[v]);
export function Button({ variant = "primary", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BUTTON }) {
  return <button type="button" {...p} className={cx(buttonClass(variant), className)} />;
}

export function PageHeader({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-2xl"><h1 className="text-[1.75rem] font-bold">{title}</h1>{children && <p className="mt-2 text-muted">{children}</p>}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="panel px-8 py-14"><h2 className="text-xl font-semibold">{title}</h2><div className="mt-2 max-w-xl text-muted">{children}</div>{action && <div className="mt-6">{action}</div>}</section>;
}
export function Notice({ tone, title, children }: { tone: "blocked" | "error" | "info" | "success"; title: string; children?: ReactNode }) {
  const c = { blocked: "border-warn/50 bg-warn/8", error: "border-bad/50 bg-bad/8", info: "border-line-strong bg-raised", success: "border-ok/50 bg-ok/8" }[tone];
  return <div role={tone === "error" ? "alert" : "status"} className={cx("rounded-xl border px-5 py-4", c)}><p className="font-semibold">{title}</p>{children && <div className="mt-1 text-[0.9375rem] text-muted">{children}</div>}</div>;
}
/** A real missing dependency. Never shown as progress. */
export function Blocked({ code, children }: { code: BlockedCode; children?: ReactNode }) {
  return <Notice tone="blocked" title={isOurs(code) ? "Not available right now" : "Blocked"}><p>{plainReason(code)}</p>{children}</Notice>;
}

const chip = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-[0.8125rem] font-medium";
const EVIDENCE: Record<EvidenceStatus, [string, string, string]> = {
  tested: ["Tested", "border-ok/50 text-ok", "Brag ran this and checked the result"],
  observed: ["Observed", "border-accent/60 text-[#9dbbff]", "Seen on the page, not tried"],
  inferred: ["Inferred", "border-warn/50 text-warn", "A guess from what was observed"],
  unverified: ["Unverified", "border-line-strong text-muted", "No evidence yet"],
};
export function EvidenceBadge({ status }: { status: EvidenceStatus }) {
  const [label, c, title] = EVIDENCE[status];
  return <span className={cx(chip, c)} title={title}>{label}</span>;
}
const JOB: Record<JobStatus, [string, string]> = {
  queued: ["Waiting", "border-line-strong text-muted"], running: ["Running", "border-accent/60 text-[#9dbbff]"], awaiting_approval: ["Needs approval", "border-warn/50 text-warn"],
  blocked: ["Blocked", "border-warn/50 text-warn"], failed: ["Failed", "border-bad/50 text-bad"], canceled: ["Canceled", "border-line-strong text-muted"], completed: ["Completed", "border-ok/50 text-ok"],
};
export function JobBadge({ status }: { status: JobStatus }) { const [l, c] = JOB[status]; return <span className={cx(chip, c)}>{l}</span>; }
export function StaleBadge({ children = "Out of date" }: { children?: ReactNode }) { return <span className={cx(chip, "border-warn/50 text-warn")}>{children}</span>; }

export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-semibold">{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm text-bad">{error}</p>}
    </div>
  );
}
export const describedBy = (id: string, hint?: unknown, error?: string) => [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
export function TextLink({ href, children }: { href: string; children: ReactNode }) { return <Link href={href} className="text-[#9dbbff] underline underline-offset-4 hover:text-white">{children}</Link>; }
