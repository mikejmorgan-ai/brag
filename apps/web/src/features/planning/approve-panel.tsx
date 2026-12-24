"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Button, buttonClass, Notice } from "@/components/ui";
import { approveOutline } from "./actions";
import type { OutlineVersion } from "./data";

export function ApprovePanel({ projectId, version, dirty, busy }: { projectId: string; version: OutlineVersion; dirty: boolean; busy: boolean }) {
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const scenes = version.board.scenes, claims = scenes.filter((s) => s.claimsOutcome), silent = scenes.flatMap((s, i) => s.narration.trim() ? [] : [i + 1]);
  if (version.status === "approved" && !dirty) return (
    <section className="mt-10"><Notice tone="success" title={`Version ${version.version} is approved`}><p>Next, record your screen one scene at a time. Your steps and script stay in view while you record.</p><Link href={`/projects/${projectId}/capture`} className={`${buttonClass()} mt-4`}>Record your screen</Link></Notice></section>
  );
  const left = claims.filter((s) => !confirmed.includes(s.sceneKey)).length;
  const why = dirty ? "Save your changes first. You can only approve a saved version." : busy ? "Brag is writing a new version. Wait for it, or cancel it." : null;
  return (
    <section className="panel mt-10 p-6" aria-labelledby="approve">
      <h2 id="approve" className="text-xl font-semibold">Approve the script</h2>
      <p className="mt-2 max-w-2xl text-muted">Approving fixes version {version.version} for recording and voice. You can still edit later, but you&apos;ll need to approve again.</p>
      {silent.length > 0 && <p className="mt-4 text-warn">{silent.length === 1 ? `Scene ${silent[0]} has` : `Scenes ${silent.slice(0, -1).join(", ")} and ${silent.at(-1)} have`} no narration, so {silent.length === 1 ? "it" : "they"} will have no voice.</p>}
      {claims.length > 0 && <fieldset className="mt-5"><legend className="font-semibold">Confirm what your recording will show</legend>
        <p className="mt-1 text-sm text-muted">These scenes say something worked. Only confirm what really happens in your app.</p>
        <div className="mt-3 space-y-3">{claims.map((s) => <label key={s.sceneKey} className="flex items-start gap-3">
          <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[#6ea8fe]" checked={confirmed.includes(s.sceneKey)} onChange={(e) => { setError(null); setConfirmed(e.target.checked ? [...confirmed, s.sceneKey] : confirmed.filter((k) => k !== s.sceneKey)); }} />
          <span>Scene {scenes.indexOf(s) + 1}: {s.title}{s.narration.trim() && <span className="block text-sm text-muted">&ldquo;{s.narration}&rdquo;</span>}</span></label>)}</div></fieldset>}
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <Button disabled={!!why || pending} onClick={() => {
          if (left) { setError(left === 1 ? "Confirm the result above first." : `Confirm the ${left} results above first.`); return; }
          start(async () => { try { const r = await approveOutline(projectId, version.id, confirmed); setError(r.ok ? null : r.error); } catch { setError("Brag couldn't be reached. Try again."); } });
        }}>{pending ? "Approving…" : `Approve version ${version.version}`}</Button>
        {why && <p className="text-muted">{why}</p>}
      </div>
      {error && <p role="alert" className="mt-4 text-bad">{error}</p>}
    </section>
  );
}
