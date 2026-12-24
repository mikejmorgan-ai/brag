"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Copy, Plus, Trash2, X } from "lucide-react";
import type { SceneSpec } from "@brag/contracts";
import { Button, EvidenceBadge } from "@/components/ui";
import type { EvidenceView } from "./data";
import { claimsResult, confirmStep, fillIn, fillInPrompt, isUnseen, sceneSeconds, spokenSeconds, type Problem } from "./script";

const icon = "inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-text disabled:opacity-40";
const area = "field resize-none field-sizing-content";

function Problems({ id, list }: { id: string; list: Problem[] }) {
  return list.length ? <ul id={id} className="mt-1.5 space-y-1 text-sm">{list.map((p, i) => <li key={i} className={p.severity === "error" ? "text-bad" : "text-muted"}>{p.severity === "suggestion" && <span className="font-medium">Suggestion: </span>}{p.message}</li>)}</ul> : null;
}
/** A blank only the founder can fill shows as a question above an empty box, never as text to be spoken. */
function Prompt({ id, children }: { id: string; children: ReactNode }) { return <p id={id} className="mb-1.5 flex items-start gap-2 text-sm text-warn"><span aria-hidden className="mt-[0.45em] size-1.5 shrink-0 rounded-full bg-warn" /><span><span className="font-semibold">Fill in: </span>{children}</span></p>; }

function Step({ value, index, problems, only, onChange, onAdd, onRemove }: { value: string; index: number; problems: Problem[]; only: boolean; onChange: (v: string) => void; onAdd: () => void; onRemove: () => void }) {
  const id = useId(), prompt = fillInPrompt(value), unseen = isUnseen(value);
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") { e.preventDefault(); onAdd(); }
    if (e.key === "Backspace" && !e.currentTarget.value && !prompt && !only) { e.preventDefault(); onRemove(); }
  };
  return (
    <li className="grid grid-cols-[1.5rem_1fr_auto] gap-x-2">
      <span className="timecode pt-2.5 text-muted" aria-hidden>{index + 1}</span>
      <div>
        {prompt && <Prompt id={`${id}-p`}>{prompt}</Prompt>}
        <textarea rows={1} maxLength={190} className={area} data-step={index} aria-label={`Step ${index + 1}`} aria-invalid={problems.some((p) => p.severity === "error")} aria-describedby={`${id}-p ${id}-e`}
          value={prompt ? "" : unseen ? confirmStep(value) : value} onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))} onKeyDown={key} />
        {unseen && <p className="mt-1 text-sm text-warn">Brag hasn't seen this in your app. <button type="button" className="font-semibold underline underline-offset-4 hover:text-text" onClick={() => onChange(confirmStep(value))}>It's right</button></p>}
        <Problems id={`${id}-e`} list={problems.filter((p) => !(p.code === "fill_in" && prompt) && !(p.code === "unseen_step"))} />
      </div>
      <button type="button" className={`${icon} mt-0.5`} disabled={only} onClick={onRemove} aria-label={`Remove step ${index + 1}`}><X size={16} aria-hidden /></button>
    </li>
  );
}

export interface SceneCardProps {
  scene: SceneSpec; index: number; count: number; problems: Problem[]; evidence: EvidenceView[]; canRewrite: boolean;
  onChange: (s: SceneSpec) => void; onDuplicate: () => void; onDelete: () => void; onRewrite: (instruction: string) => Promise<string | null>;
}
export function SceneCard({ scene, index, count, problems, evidence, canRewrite, onChange, onDuplicate, onDelete, onRewrite }: SceneCardProps) {
  const id = `scene-${scene.sceneKey}`, ref = useRef<HTMLElement>(null);
  const set = (over: Partial<SceneSpec>) => onChange({ ...scene, ...over });
  const at = (field: Problem["field"], i?: number) => problems.filter((p) => p.field === field && (i === undefined || p.index === i));
  // The question comes back if the words are deleted, so a scene can't go silent by accident.
  const prompt = fillInPrompt(scene.narration), [asked, setAsked] = useState(prompt), spoken = spokenSeconds(scene.narration);
  if (prompt && prompt !== asked) setAsked(prompt);
  const focusStep = useRef<number | null>(null);
  useEffect(() => {
    if (focusStep.current === null) return;
    ref.current?.querySelector<HTMLElement>(`[data-step="${focusStep.current}"]`)?.focus(); focusStep.current = null;
  });
  const setSteps = (steps: string[], focus?: number) => { focusStep.current = focus ?? null; set({ steps }); };
  const [rewriting, setRewriting] = useState(false), [wish, setWish] = useState(""), [error, setError] = useState<string | null>(null);
  const linked = evidence.filter((e) => scene.evidenceIds.includes(e.id)), hidden = [...at("start"), ...at("evidence"), ...at("actions")];

  if (scene.mode === "automated") return (
    <section ref={ref} id={id} aria-label={`Scene ${index + 1}`} className="panel p-6"><h2 className="text-lg font-semibold">{index + 1}. {scene.title}</h2><p className="mt-2 text-muted">This scene was set up for automatic recording, which Brag doesn't offer. Delete it and add one to record yourself.</p><Button variant="danger" className="mt-4" onClick={onDelete}>Delete scene</Button></section>);
  return (
    <section ref={ref} id={id} aria-label={`Scene ${index + 1}`} className={`panel scroll-mt-6 p-5 sm:p-6 ${problems.some((p) => p.severity === "error") ? "border-bad/60" : ""}`}>
      <div className="flex items-center gap-3">
        <span className="timecode flex size-8 shrink-0 items-center justify-center rounded-md border border-line-strong" aria-hidden>{index + 1}</span>
        <input aria-label={`Scene ${index + 1} title`} maxLength={160} value={scene.title} onChange={(e) => set({ title: e.target.value })} className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-lg font-semibold hover:border-line-strong focus:border-line-strong focus:bg-ink" />
        <span className="hidden text-sm text-muted sm:block">About {sceneSeconds(scene)} s</span>
        <button type="button" className={icon} onClick={onDuplicate} aria-label={`Duplicate scene ${index + 1}`} title="Duplicate"><Copy size={16} aria-hidden /></button>
        <button type="button" className={icon} disabled={count === 1} onClick={onDelete} aria-label={`Delete scene ${index + 1}`} title="Delete"><Trash2 size={16} aria-hidden /></button>
      </div>
      <Problems id={`${id}-title`} list={at("title")} />
      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 leading-7 font-medium">What you do on screen</h3>
          <ol className="space-y-3">{scene.steps.map((s, i) => <Step key={i} value={s} index={i} only={scene.steps.length === 1} problems={at("steps", i)}
            onChange={(v) => setSteps(scene.steps.map((x, j) => (j === i ? v : x)))} onRemove={() => setSteps(scene.steps.filter((_, j) => j !== i), Math.max(0, i - 1))}
            onAdd={() => { if (scene.steps.length < 12) setSteps(scene.steps.toSpliced(i + 1, 0, ""), i + 1); }} />)}</ol>
          <Button variant="quiet" className="mt-2 -ml-1" disabled={scene.steps.length >= 12} onClick={() => setSteps([...scene.steps, ""], scene.steps.length)}><Plus size={16} aria-hidden />Add step</Button>
        </div>
        <div>
          <label htmlFor={`${id}-say`} className="mb-2 flex items-baseline justify-between gap-3 leading-7 font-medium">What the voice says<span className="text-sm font-normal text-muted">{spoken ? `About ${Math.max(1, Math.round(spoken))} s spoken` : "Not written yet"}</span></label>
          {prompt && <Prompt id={`${id}-ask`}>{prompt}</Prompt>}
          <textarea id={`${id}-say`} rows={4} maxLength={1500} className={`${area} min-h-28`} aria-invalid={at("narration").some((p) => p.severity === "error")} aria-describedby={`${id}-ask ${id}-say-e`} value={prompt ? "" : scene.narration} onChange={(e) => set({ narration: e.target.value || (asked ? fillIn(asked) : "") })} />
          <Problems id={`${id}-say-e`} list={at("narration").filter((p) => !(p.code === "fill_in" && prompt))} />
          {scene.onScreenText.length > 0 && <h3 className="mb-2 mt-4 text-sm font-medium">Words on screen</h3>}
          <ul className="space-y-2">{scene.onScreenText.map((t, i) => <li key={i}><div className="flex gap-2">
            <input className="field" maxLength={80} aria-label={`Words on screen ${i + 1}`} value={t} onChange={(e) => set({ onScreenText: scene.onScreenText.map((x, j) => (j === i ? e.target.value : x)) })} />
            <button type="button" className={icon} onClick={() => set({ onScreenText: scene.onScreenText.filter((_, j) => j !== i) })} aria-label={`Remove words on screen ${i + 1}`}><X size={16} aria-hidden /></button></div><Problems id={`${id}-t${i}`} list={at("onScreenText", i)} /></li>)}</ul>
          {scene.onScreenText.length < 3 && <Button variant="quiet" className="mt-2 -ml-1" onClick={() => set({ onScreenText: [...scene.onScreenText, ""] })}><Plus size={16} aria-hidden />Add words on screen</Button>}
        </div>
      </div>
      <details className="mt-4 border-t border-line pt-3" open={hidden.length > 0 || undefined}>
        <summary className="text-sm font-medium text-muted hover:text-text">More about this scene{linked.length > 0 && ` · based on ${linked.length} ${linked.length === 1 ? "thing" : "things"} Brag saw`}</summary>
        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <div><label htmlFor={`${id}-start`} className="mb-1.5 block text-sm font-medium">Page it starts on</label><input id={`${id}-start`} type="url" className="field" maxLength={2048} value={scene.start.url} onChange={(e) => set({ start: { ...scene.start, url: e.target.value } })} aria-invalid={at("start").length > 0} aria-describedby={`${id}-h`} /><Problems id={`${id}-h`} list={hidden} /></div>
            <label className="flex items-start gap-3"><input type="checkbox" className="mt-1 size-4 accent-[#6ea8fe]" checked={claimsResult(scene)} disabled={!scene.claimsOutcome && claimsResult(scene)} onChange={(e) => set({ claimsOutcome: e.target.checked })} /><span>This scene shows a result<span className="block text-sm text-muted">You'll confirm that your recording shows it when you approve.</span></span></label>
          </div>
          {linked.length > 0 && <ul className="space-y-3">{linked.map((e) => <li key={e.id}><div className="flex items-start justify-between gap-3"><p className="text-[0.9375rem]">{e.claim}</p><EvidenceBadge status={e.status} /></div><p className="mt-0.5 text-sm text-muted">{e.path && <span className="timecode">{e.path}</span>} {e.limitations}</p></li>)}</ul>}
        </div>
      </details>
      {canRewrite && <div className="mt-3">{rewriting
        ? <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => { e.preventDefault(); const r = await onRewrite(wish); setError(r); if (!r) { setRewriting(false); setWish(""); } }}>
          <div className="min-w-60 flex-1"><label htmlFor={`${id}-wish`} className="mb-1.5 block text-sm font-medium">What should change? (optional)</label><input id={`${id}-wish`} autoFocus className="field" maxLength={500} placeholder="Shorter, and mention the reminder" value={wish} onChange={(e) => setWish(e.target.value)} /></div>
          <Button type="submit">Rewrite this scene</Button><Button variant="quiet" onClick={() => setRewriting(false)}>Cancel</Button></form>
        : <Button variant="quiet" className="-ml-1" onClick={() => setRewriting(true)}>Rewrite with AI</Button>}
        {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}</div>}
    </section>
  );
}
