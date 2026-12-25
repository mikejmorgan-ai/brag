"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { StartJobButton } from "@/components/start-job-button";
import { Button, Notice, TextLink } from "@/components/ui";
import { draftFromConcept } from "./actions";
import type { ConceptView, Readiness } from "./data";
import { clock } from "./outline";
import { EvidenceList } from "./scene-card";
import { makeVideos } from "./videos";

interface Props { projectId: string; concepts: ConceptView[]; hasEvidence: boolean; latest: { id: string; version: number } | null; busy: boolean; planner: Readiness }
export function Concepts({ projectId, concepts, hasEvidence, latest, busy, planner }: Props) {
  const [chosen, setChosen] = useState<string[]>([]), [pending, start] = useTransition();
  const [result, setResult] = useState<{ error: string } | { made: string[]; note: string } | null>(null);
  const picked = concepts.filter((c) => chosen.includes(c.id)).map((c) => c.id), disabled = busy || !!planner.blocked || pending;
  if (!hasEvidence && !concepts.length) return <p className="text-muted">Brag suggests ideas only from what it has seen in your app. <TextLink href={`/projects/${projectId}/map`}>Let it read your app first</TextLink>, or write the outline yourself.</p>;
  return (
    <div>
      {concepts[0]?.provider === "fixture" && <div className="mb-4"><Notice tone="info" title="Test content">These ideas come from Brag&apos;s built-in fixture, not from an AI provider.</Notice></div>}
      {concepts.length > 0 && <ul className={`grid gap-4 ${concepts.length > 2 ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>{concepts.map((c) => <ConceptCard key={c.id} c={c} projectId={projectId} latest={latest} disabled={disabled}
        chosen={picked.includes(c.id)} onChoose={(on) => setChosen(on ? [...picked, c.id] : picked.filter((x) => x !== c.id))} />)}</ul>}
      {concepts.length > 1 && <div className="panel mt-4 space-y-3 p-5">
        <p className="text-muted">Want more than one? Each idea you choose becomes its own video with its own script.</p>
        <div className="flex flex-wrap items-center gap-3">
          {picked.length < concepts.length && <Button variant="secondary" disabled={disabled} onClick={() => setChosen(concepts.map((c) => c.id))}>Choose all {concepts.length}</Button>}
          <Button disabled={disabled || !picked.length} onClick={() => start(async () => {
            try { const r = await makeVideos(projectId, picked); setResult(r.ok ? r.data! : { error: r.error }); if (r.ok) setChosen([]); }
            catch { setResult({ error: "Brag couldn't be reached. Try again." }); }
          })}>{pending ? "Starting…" : picked.length > 1 ? `Make ${picked.length} videos` : "Make this video"}</Button>
        </div>
        {result && "error" in result && <p role="alert" className="text-sm text-bad">{result.error}</p>}
        {result && "made" in result && <div role="status" className="space-y-1">
          <p>Brag is writing your script{result.made.length ? "s. The first one is on this page." : " on this page."}</p>
          {result.made.length > 0 && <p>Your other {result.made.length === 1 ? "video is" : "videos are"}: {result.made.map((id, i) => <Link key={id} className="mr-3 text-[#9dbbff] underline underline-offset-4" href={`/projects/${id}/storyboard`}>Video {i + 2}</Link>)}</p>}
          {result.note && <p className="text-warn">{result.note}</p>}
        </div>}
      </div>}
      {hasEvidence && <div className={concepts.length ? "mt-5" : ""}>
        {!concepts.length && <p className="mb-4 max-w-2xl text-muted">Brag can suggest up to three videos, each following one task it has evidence for.</p>}
        <StartJobButton label={concepts.length ? "Suggest different ideas" : "Suggest ideas"} variant={concepts.length ? "secondary" : "primary"} disabled={busy || !!planner.blocked} projectId={projectId} kind="plan_concepts" /></div>}
    </div>
  );
}
function ConceptCard({ c, projectId, latest, disabled, chosen, onChoose }: { c: ConceptView; projectId: string; latest: Props["latest"]; disabled: boolean; chosen: boolean; onChoose: (on: boolean) => void }) {
  const [pending, start] = useTransition(), [error, setError] = useState<string | null>(null), [key, setKey] = useState(() => crypto.randomUUID());
  const k = c.concept, facts: [string, string][] = [["For", k.viewer], ["Problem", k.problem], ["Shows", k.primaryWorkflow], ["Ends on", k.payoff]];
  return (
    <li className={`panel flex flex-col p-5 ${c.selected || chosen ? "border-accent" : ""}`}>
      <label className="mb-3 flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4" checked={chosen} disabled={disabled} onChange={(e) => onChoose(e.target.checked)} aria-label={`Choose ${k.title}`} />Choose this idea</label>
      <div className="flex items-start justify-between gap-3"><h3 className="text-lg font-semibold">{k.title}</h3><span className="timecode mt-1 shrink-0 text-muted">{clock(k.estimatedSeconds)}</span></div>
      {c.selected && <p className="mt-1 text-sm text-[#9dbbff]">Your last pick</p>}
      <p className="mt-3">&ldquo;{k.hook}&rdquo;</p>
      <dl className="mt-4 space-y-2 text-[0.9375rem]">{facts.map(([t, d]) => <div key={t} className="grid grid-cols-[4.5rem_1fr] gap-2"><dt className="text-muted">{t}</dt><dd className="break-words">{d}</dd></div>)}</dl>
      {(k.missingEvidence.length > 0 || k.prerequisites.length > 0) && <details className="mt-4">
        <summary className="text-sm font-medium text-warn">Before you record{k.missingEvidence.length > 0 && ` (${k.missingEvidence.length} to check)`}</summary>
        {k.missingEvidence.length > 0 && <div className="mt-2 text-sm text-warn"><p className="font-medium">Not confirmed yet</p><ul className="mt-1 list-disc space-y-1 pl-5">{k.missingEvidence.map((m, i) => <li key={i}>{m}</li>)}</ul></div>}
        {k.prerequisites.length > 0 && <div className="mt-3 text-sm text-muted"><p className="font-medium">Have ready</p><ul className="mt-1 list-disc space-y-1 pl-5">{k.prerequisites.map((m, i) => <li key={i}>{m}</li>)}</ul></div>}
      </details>}
      <details className="mb-5 mt-4"><summary className="text-sm font-medium text-muted">Based on {c.evidence.length} {c.evidence.length === 1 ? "finding" : "findings"}</summary><EvidenceList list={c.evidence} />
        {c.evidence.length < k.evidenceIds.length && <p className="mt-2 text-sm text-warn">Some of what this was based on has been replaced by a newer read of your app.</p>}</details>
      <div className="mt-auto">
        <Button variant="secondary" disabled={disabled || pending} aria-label={`Draft the outline from ${k.title}`} onClick={() => start(async () => {
          try { const r = await draftFromConcept(projectId, c.id, latest?.id ?? null, key); setError(r.ok ? null : r.error); if (r.ok) setKey(crypto.randomUUID()); }
          catch { setError("Brag couldn't be reached. Try again."); }
        })}>{pending ? "Starting…" : "Draft from this"}</Button>
        {latest && <p className="mt-2 text-sm text-muted">Saves a new version. Version {latest.version} stays in the history.</p>}
        {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
      </div>
    </li>
  );
}
