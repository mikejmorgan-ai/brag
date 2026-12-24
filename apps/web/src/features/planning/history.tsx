"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { restoreVersion } from "./actions";
import type { ScriptVersion, VersionLine } from "./data";
import { When } from "./time";
import { confirmStep, fillInPrompt } from "./script";

const state = (v: VersionLine, latest: boolean) => v.status === "approved" ? "Approved" : latest ? "Current draft" : v.wasApproved ? "Was approved" : null;
export function History({ projectId, versions, open }: { projectId: string; versions: VersionLine[]; open: boolean }) {
  return (
    <details className="mt-10 border-t border-line pt-5" open={open}><summary className="font-medium text-muted hover:text-text">Earlier versions ({versions.length - 1})</summary>
      <ul className="mt-3 divide-y divide-line">{versions.map((v, i) => <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <p>Version {v.version} <span className="text-muted">· <When iso={v.createdAt} /> · {v.byAi ? "Written by AI" : "Saved by you"}{state(v, i === 0) && ` · ${state(v, i === 0)}`}</span></p>
        {i > 0 && <Link href={`/projects/${projectId}/storyboard?version=${v.id}`} className="font-medium text-[#9dbbff] underline underline-offset-4 hover:text-white">View version {v.version}</Link>}</li>)}</ul>
    </details>
  );
}

export function OldVersion({ projectId, script, latest }: { projectId: string; script: ScriptVersion; latest: ScriptVersion }) {
  const router = useRouter(), [pending, start] = useTransition(), [error, setError] = useState<string | null>(null), current = `/projects/${projectId}/storyboard`;
  const text = (t: string) => { const p = fillInPrompt(t); return p ? <span className="text-warn">Not filled in: {p}</span> : confirmStep(t); };
  return (
    <div>
      <div className="panel flex flex-wrap items-center justify-between gap-4 p-5"><p>You're looking at version {script.version} from <When iso={script.createdAt} />. Restoring it makes a new version; nothing is deleted.</p>
        <div className="flex flex-wrap gap-3"><Button disabled={pending} onClick={() => start(async () => { const r = await restoreVersion(projectId, script.id, latest.id); if (r.ok) router.push(current); else setError(r.error); })}>{pending ? "Restoring…" : "Restore this version"}</Button>
          <Link href={current} className="inline-flex min-h-10 items-center px-3 font-semibold text-muted hover:text-text">Back to the current script</Link></div></div>
      {error && <p role="alert" className="mt-3 text-bad">{error}</p>}
      <h2 className="mt-8 text-xl font-semibold">{script.title}</h2>
      <ol className="mt-4 space-y-4">{script.scenes.map((s, i) => <li key={s.sceneKey} className="panel p-5"><h3 className="font-semibold">{i + 1}. {s.title}</h3>
        <div className="mt-3 grid gap-6 lg:grid-cols-2"><ol className="list-decimal space-y-1 pl-5">{s.steps.map((x, j) => <li key={j}>{text(x)}</li>)}</ol><p>{s.narration ? text(s.narration) : <span className="text-muted">No words</span>}</p></div>
        {s.onScreenText.length > 0 && <p className="mt-3 text-sm text-muted">On screen: {s.onScreenText.join(" · ")}</p>}</li>)}</ol>
    </div>
  );
}
