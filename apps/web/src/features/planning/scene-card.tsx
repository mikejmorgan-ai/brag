"use client";
import { ArrowDown, ArrowUp, Copy, Trash2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { spokenWords, estimateNarrationSeconds, type SceneSpec } from "@brag/contracts";
import { StartJobButton } from "@/components/start-job-button";
import { Button, describedBy, EvidenceBadge, Field, Notice } from "@/components/ui";
import type { FindingView, Readiness } from "./data";

export interface RewriteState { projectId: string; versionId: string | null; dirty: boolean; busy: boolean; worker: Readiness }
interface Props {
  scene: SceneSpec; index: number; count: number; errors: Record<string, string>; flags: string[]; findings: Record<string, FindingView>; rewrite: RewriteState; full: boolean;
  onChange: (patch: Partial<SceneSpec>) => void; onMove: (by: -1 | 1) => void; onCopy: () => void; onRemove: () => void;
}
const words = (s: string) => spokenWords(s).split(/\s+/).filter(Boolean).length;

export function SceneCard({ scene: s, index, count, errors, flags, findings, rewrite, full, onChange, onMove, onCopy, onRemove }: Props) {
  const id = (f: string) => `${s.sceneKey}-${f}`, err = (f: string) => errors[`scenes.${index}.${f}`], n = index + 1, name = `scene ${n}`;
  const wire = (f: string, hint?: boolean) => ({ id: id(f), className: "field", "aria-invalid": !!err(f), "aria-describedby": describedBy(id(f), hint, err(f)) });
  const icon = (label: string, el: ReactNode, onClick: () => void, disabled = false) => <Button variant="quiet" className="px-2.5" aria-label={`${label} ${name}`} title={label} disabled={disabled} onClick={onClick}>{el}</Button>;
  const spoken = estimateNarrationSeconds(s.narration), evidence = s.evidenceIds.flatMap((e) => findings[e] ?? []);
  return (
    <li id={`scene-${s.sceneKey}`} className="panel scroll-mt-6 p-5" aria-label={`Scene ${n}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-3 font-semibold" tabIndex={-1} id={id("heading")}><span className="timecode flex size-7 items-center justify-center rounded-md border border-line-strong text-muted">{n}</span><span className="sr-only">Scene {n}: </span>{s.title || "Untitled scene"}</h3>
        <div className="flex">
          {icon("Move up", <ArrowUp size={17} aria-hidden />, () => onMove(-1), index === 0)}{icon("Move down", <ArrowDown size={17} aria-hidden />, () => onMove(1), index === count - 1)}
          {icon("Duplicate", <Copy size={17} aria-hidden />, onCopy, full)}{icon("Remove", <Trash2 size={17} aria-hidden />, onRemove, count === 1)}
        </div>
      </div>
      {flags.length > 0 && <div className="mt-4"><Notice tone="blocked" title="Check before you use this scene"><ul className="list-disc space-y-1 pl-5">{flags.map((f, i) => <li key={i} className="break-words">{f}</li>)}</ul></Notice></div>}
      <div className="mt-5 grid gap-x-8 gap-y-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Field id={id("title")} label="Title" error={err("title")}><input {...wire("title")} value={s.title} maxLength={200} onChange={(e) => onChange({ title: e.target.value })} /></Field>
          <Field id={id("goal")} label="What this scene shows" error={err("goal")}><textarea {...wire("goal")} className="field field-sizing-content min-h-[4.5rem]" rows={2} value={s.goal} onChange={(e) => onChange({ goal: e.target.value })} /></Field>
          <Field id={id("start")} label="Start at" hint="The page to have open when you start recording" error={err("start")}><input {...wire("start", true)} type="url" inputMode="url" value={s.start.url} onChange={(e) => onChange({ start: { ...s.start, url: e.target.value } })} /></Field>
          <Rows label="Steps to follow" item="Step" rows={s.steps} max={12} limit={200} id={id("steps")} scene={n} error={err("steps")} ordered hint="Shown to you while you record. One visible action each." onChange={(steps) => onChange({ steps })} />
        </div>
        <div className="space-y-5">
          <Field id={id("narration")} label="Narration" error={err("narration")}
            hint={s.narration.trim() ? <><span className="timecode">{spoken.toFixed(1)} s</span> spoken, {words(s.narration)} {words(s.narration) === 1 ? "word" : "words"}. An estimate until the voice is generated.</> : "No voice in this scene yet."}>
            <textarea {...wire("narration", true)} className="field field-sizing-content min-h-40" rows={6} value={s.narration} placeholder="What the voice says while this is on screen" onChange={(e) => onChange({ narration: e.target.value })} /></Field>
          <Rows label="On-screen labels" item="Label" rows={s.onScreenText} max={3} limit={80} id={id("onScreenText")} scene={n} error={err("onScreenText")} hint="Optional. Short text laid over the video." onChange={(onScreenText) => onChange({ onScreenText })} />
          <label className="flex items-start gap-3"><input type="checkbox" className="mt-1 size-4 shrink-0 accent-[#6ea8fe]" checked={s.claimsOutcome} onChange={(e) => onChange({ claimsOutcome: e.target.checked })} />
            <span>This scene says something worked<span className="block text-sm text-muted">You&apos;ll confirm that your recording shows it when you approve.</span></span></label>
          {evidence.length > 0 && <details><summary className="text-sm font-medium text-muted">Based on {evidence.length} {evidence.length === 1 ? "finding" : "findings"}</summary><EvidenceList list={evidence} /></details>}
          {rewrite.versionId && <Rewrite sceneKey={s.sceneKey} n={n} {...rewrite} />}
        </div>
      </div>
    </li>
  );
}
export function EvidenceList({ list }: { list: FindingView[] }) {
  return <ul className="mt-3 space-y-2 text-sm">{list.map((f) => <li key={f.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><EvidenceBadge status={f.status} /><span className="min-w-0 break-words">{f.claim}</span>{f.page && <span className="timecode break-all text-muted">{f.page}</span>}</li>)}</ul>;
}

function Rows({ label, item, rows, max, limit, id, scene, error, hint, ordered, onChange }: { label: string; item: string; rows: string[]; max: number; limit: number; id: string; scene: number; error?: string; hint: string; ordered?: boolean; onChange: (rows: string[]) => void }) {
  const focus = (i: number) => requestAnimationFrame(() => document.getElementById(`${id}-${i}`)?.focus());
  const add = (at: number) => { if (rows.length >= max) return; onChange([...rows.slice(0, at), "", ...rows.slice(at)]); focus(at); };
  const List = ordered ? "ol" : "ul";
  return (
    <fieldset aria-describedby={describedBy(id, hint, error)}>
      <legend className="mb-1.5 font-semibold">{label}</legend>
      <List className="space-y-2">{rows.map((r, i) => <li key={i} className="flex items-center gap-2">
        {ordered && <span aria-hidden className="timecode w-5 shrink-0 text-right text-muted">{i + 1}</span>}
        <input id={`${id}-${i}`} className="field" aria-label={`${item} ${i + 1} of scene ${scene}`} aria-invalid={!!error} value={r} maxLength={limit + 40}
          onChange={(e) => onChange(rows.map((x, j) => j === i ? e.target.value : x))}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add(i + 1); } }} />
        <Button variant="quiet" className="px-2.5" aria-label={`Remove ${item.toLowerCase()} ${i + 1} of scene ${scene}`} onClick={() => { onChange(rows.filter((_, j) => j !== i)); focus(Math.max(0, i - 1)); }}><X size={16} aria-hidden /></Button></li>)}</List>
      <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">{hint}</p>
      {error && <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm text-bad">{error}</p>}
      {rows.length < max && <Button variant="secondary" className="mt-2" aria-label={`Add ${item.toLowerCase()} to scene ${scene}`} onClick={() => add(rows.length)}>Add {item.toLowerCase()}</Button>}
    </fieldset>
  );
}

function Rewrite({ sceneKey, n, projectId, versionId, dirty, busy, worker }: RewriteState & { sceneKey: string; n: number }) {
  const [ask, setAsk] = useState(""), id = `${sceneKey}-ask`;
  const why = busy ? "Brag is already writing. Wait for it to finish." : dirty ? "Save your changes first, so they aren't lost." : null;
  return (
    <details><summary className="text-sm font-medium text-muted">Rewrite this scene with AI</summary>
      <div className="mt-3 space-y-3">
        {worker.blocked ? <p className="text-sm text-warn">The AI worker isn&apos;t set up yet. You can edit this scene yourself.</p> : <>
          <Field id={id} label="What should change?" hint={why ?? (worker.online ? "Other scenes stay as they are." : "No AI worker is online, so this will wait in the queue.")}>
            <textarea id={id} className="field" rows={2} maxLength={500} value={ask} placeholder="Shorter, and mention the search box" aria-describedby={`${id}-hint`} onChange={(e) => setAsk(e.target.value)} /></Field>
          <StartJobButton label={`Rewrite scene ${n}`} variant="secondary" disabled={!!why} projectId={projectId} kind="regenerate_scene" payload={{ parentVersionId: versionId, sceneKey, instruction: ask.trim() }} /></>}
      </div>
    </details>
  );
}
