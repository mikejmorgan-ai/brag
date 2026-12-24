"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { MAX_SCENES, type SceneSpec, type Storyboard } from "@brag/contracts";
import { Button, describedBy, Field, Notice } from "@/components/ui";
import { saveOutline } from "./actions";
import { ApprovePanel } from "./approve-panel";
import type { FindingView, OutlineVersion, Readiness } from "./data";
import { useLeaveGuard } from "./leave-guard";
import { checkOutline, clock, copyScene, newScene, totalSeconds } from "./outline";
import { SceneCard } from "./scene-card";

interface Props {
  projectId: string; appUrl: string; origins: string[]; targetSeconds: number; readOnly: boolean;
  /** The newest saved version, or null when `starter` hasn't been saved yet. */
  latest: OutlineVersion | null; starter: Storyboard;
  flags: Record<string, string[]>; findings: Record<string, FindingView>; busy: boolean; rewriter: Readiness;
}
type Problem = { text: string; fields: Record<string, string>; conflict?: { id: string; version: number } };
const same = (a: Storyboard, b: Storyboard) => JSON.stringify(a) === JSON.stringify(b);

export function OutlineEditor({ projectId, appUrl, origins, targetSeconds, readOnly, latest, starter, flags, findings, busy, rewriter }: Props) {
  const router = useRouter();
  const [base, setBase] = useState(latest);
  const [first] = useState(starter);
  const [board, setBoard] = useState<Storyboard>(latest?.board ?? starter);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [message, setMessage] = useState("");
  const [undo, setUndo] = useState<{ scene: SceneSpec; at: number } | null>(null);
  const [pending, start] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  const dirty = !same(board, base?.board ?? first);
  useLeaveGuard(dirty && !readOnly);

  const adopt = (v: OutlineVersion, text: string) => { setBase(v); setBoard(v.board); setProblem(null); setUndo(null); setMessage(text); };
  // Someone else, or the AI worker, saved a newer version. Take it only when nothing typed here would be lost.
  const newer = latest && latest.version > (base?.version ?? 0) ? latest : null;
  if (newer && !dirty && !pending) adopt(newer, newer.origin === "ai" ? `Version ${newer.version} is ready. Read it through before you approve.` : `Now showing version ${newer.version}.`);
  // Approval changes the version's status without changing its content.
  else if (latest && base && latest.id === base.id && latest.status !== base.status) setBase({ ...base, status: latest.status, approvedAt: latest.approvedAt });
  const conflict = problem?.conflict ?? (newer && dirty ? newer : null);

  useEffect(() => { if (problem && Object.keys(problem.fields).length) root.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(); }, [problem]);

  const scenes = board.scenes, total = totalSeconds(scenes), errors = problem?.fields ?? {};
  const focusScene = (key: string) => requestAnimationFrame(() => { const h = document.getElementById(`${key}-heading`); h?.scrollIntoView({ block: "nearest" }); h?.focus({ preventScroll: true }); });
  // Errors point at scene positions, so they go away once the order changes.
  const edit = (next: Storyboard, reorder = false) => { setBoard(next); setMessage(""); if (reorder) setProblem((p) => p && { ...p, fields: {}, text: p.conflict ? p.text : "" }); };
  const change = (i: number, patch: Partial<SceneSpec>) => edit({ ...board, scenes: scenes.map((s, j) => j === i ? { ...s, ...patch } : s) });
  const insert = (scene: SceneSpec, at: number, text: string) => { edit({ ...board, scenes: [...scenes.slice(0, at), scene, ...scenes.slice(at)] }, true); setMessage(text); focusScene(scene.sceneKey); };
  const move = (i: number, by: -1 | 1) => {
    const next = [...scenes], [s] = next.splice(i, 1); next.splice(i + by, 0, s!);
    edit({ ...board, scenes: next }, true); setMessage(`Scene moved to position ${i + by + 1}`); focusScene(s!.sceneKey);
  };
  const remove = (i: number) => { const scene = scenes[i]!; edit({ ...board, scenes: scenes.filter((_, j) => j !== i) }, true); setUndo({ scene, at: i }); focusScene((scenes[i + 1] ?? scenes[i - 1])!.sceneKey); };

  const save = (parent: string | null) => {
    const checked = checkOutline(board, origins);
    if (!checked.ok) { setMessage(""); setProblem({ text: "Check the highlighted fields.", fields: checked.fields }); return; }
    const sent = board;
    start(async () => {
      let r: Awaited<ReturnType<typeof saveOutline>>;
      try { r = await saveOutline(projectId, parent, checked.board); }
      catch { setProblem({ text: "Brag couldn't be reached, so nothing was saved. Your changes are still here.", fields: {} }); return; }
      if (r.ok) {
        const saved = r.data;
        setBase(saved); setProblem(null); setUndo(null); setMessage(r.message ?? "Saved");
        // Keep anything typed while the save was on its way.
        setBoard((now) => now === sent ? saved.board : now);
      } else {
        const conflict = "conflict" in r ? r.conflict : undefined;
        setProblem({ text: r.error, fields: r.fields ?? {}, conflict });
        // Loads the other version so it can be shown instead. What's typed here stays.
        if (conflict) router.refresh();
      }
    });
  };
  const approved = base?.status === "approved";
  const over = Math.round(total) - targetSeconds, off = Math.abs(over) > targetSeconds * 0.15;
  return (
    <div ref={root}>
      <section aria-labelledby="outline-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 id="outline-heading" className="text-xl font-semibold">{base ? "Outline and script" : "Your starting outline"}</h2>
            <p className="mt-1 text-muted">{base ? `Version ${base.version}, ${base.origin === "ai" ? "drafted by AI" : "saved by hand"}${approved ? ", approved" : ""}` : "Not saved yet. Each scene says what to write. Change, add or remove anything."}</p></div>
        </div>
        {approved && dirty && <div className="mt-4"><Notice tone="info" title="Saving withdraws the approval">You&apos;ll approve the new version before recording. Scenes you don&apos;t change keep their recordings.</Notice></div>}
        {flags.outline && <div className="mt-4"><Notice tone="blocked" title="About this draft">{flags.outline.map((f, i) => <p key={i}>{f}</p>)}</Notice></div>}
        {readOnly && <div className="mt-4"><Notice tone="info" title="This is a preview">Try the editor. Nothing you type is saved in the sample workspace.</Notice></div>}
        <div className="mt-6 max-w-xl"><Field id="outline-title" label="Outline title" error={errors.title}><input id="outline-title" className="field" value={board.title} maxLength={200} aria-invalid={!!errors.title} aria-describedby={describedBy("outline-title", false, errors.title)} onChange={(e) => edit({ ...board, title: e.target.value })} /></Field></div>
        <ol className="mt-6 space-y-5">
          {scenes.map((s, i) => <SceneCard key={s.sceneKey} scene={s} index={i} count={scenes.length} full={scenes.length >= MAX_SCENES} errors={errors} findings={findings}
            flags={flags[s.sceneKey] && s.narration === base?.board.scenes.find((x) => x.sceneKey === s.sceneKey)?.narration ? flags[s.sceneKey]! : []}
            rewrite={{ projectId, versionId: base?.board.scenes.some((x) => x.sceneKey === s.sceneKey) ? base.id : null, dirty, busy, worker: rewriter }}
            onChange={(patch) => change(i, patch)} onMove={(by) => move(i, by)} onCopy={() => insert(copyScene(s), i + 1, "Scene duplicated")} onRemove={() => remove(i)} />)}
        </ol>
        <Button variant="secondary" className="mt-5" disabled={scenes.length >= MAX_SCENES} onClick={() => insert(newScene(scenes.at(-1)?.start.url ?? appUrl), scenes.length, "Scene added")}>Add scene</Button>
      </section>

      <div className="sticky bottom-0 z-10 -mx-6 mt-8 border-t border-line bg-ink/95 px-6 py-4 backdrop-blur lg:-mx-10 lg:px-10">
        {conflict && <div className="mb-4"><Notice tone="blocked" title={`Version ${conflict.version} was saved while you were editing`}>
          <p>Your changes are still here and aren&apos;t saved. Version {conflict.version} stays in the history either way.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" disabled={pending} onClick={() => save(conflict.id)}>Save mine as the newest</Button>
            {newer && <Button variant="quiet" disabled={pending} onClick={() => adopt(newer, `Now showing version ${newer.version}.`)}>Discard mine and show version {newer.version}</Button>}
          </div></Notice></div>}
        {problem?.text && !problem.conflict && <p role="alert" className="mb-3 text-bad">{problem.text}{errors.form && ` ${errors.form}`}</p>}
        {undo && <p className="mb-3 flex flex-wrap items-center gap-3">Removed &ldquo;{undo.scene.title || "Untitled scene"}&rdquo;. <Button variant="secondary" onClick={() => { insert(undo.scene, Math.min(undo.at, scenes.length), "Scene restored"); setUndo(null); }}>Undo</Button></p>}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Button disabled={readOnly || pending || !!conflict || (!!base && !dirty)} onClick={() => save(base?.id ?? null)}>{pending ? "Saving…" : "Save outline"}</Button>
          <p role="status" className={message ? "text-ok" : dirty ? "text-warn" : "text-muted"}>{message || (dirty ? "Unsaved changes" : base ? "All changes saved" : "Not saved yet")}</p>
          <p className={`timecode ml-auto ${off ? "text-warn" : "text-muted"}`}>{clock(total)} of {clock(targetSeconds)}{off && <span className="hidden font-sans sm:inline">{over > 0 ? ", longer than you asked for" : ", shorter than you asked for"}</span>}</p>
        </div>
      </div>

      {base && <ApprovePanel key={base.id} projectId={projectId} version={base} dirty={dirty} busy={busy} />}
    </div>
  );
}
