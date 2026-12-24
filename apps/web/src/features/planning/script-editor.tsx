"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Check, GripVertical, Plus } from "lucide-react";
import type { EvidenceStatus, SceneSpec } from "@brag/contracts";
import { MAX_SCENES } from "@brag/contracts";
import { startJob } from "@/app/actions";
import { Button, Notice, buttonClass } from "@/components/ui";
import { approveScript, saveScript } from "./actions";
import type { EvidenceView, ScriptVersion } from "./data";
import { things } from "./format";
import { SceneCard } from "./scene-card";
import { checkScript, fillIn, sceneSeconds, tidyScene, type Problem } from "./script";

export interface EditorProps {
  projectId: string; latest: ScriptVersion; evidence: EvidenceView[]; canRewrite: boolean;
  check: { targetSeconds: number; origins: string[]; leaveOut: string[] };
  /** AI work in progress. Editing waits, because the result becomes the next version. */
  busyJobId: string | null;
}
type Draft = { base: string; title: string; scenes: SceneSpec[] };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function ScriptEditor({ projectId, latest, evidence, canRewrite, check, busyJobId }: EditorProps) {
  const router = useRouter();
  const [base, setBase] = useState(latest);
  const [title, setTitle] = useState(latest.title);
  const [scenes, setScenes] = useState(latest.scenes);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [newer, setNewer] = useState<{ id: string; version: number } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [refused, setRefused] = useState<Problem[]>([]);
  const [confirm, setConfirm] = useState<{ sceneKey: string; title: string }[]>([]);
  const [agreed, setAgreed] = useState<string[]>([]);
  const [said, setSaid] = useState("");
  const [recovered, setRecovered] = useState<Draft | null>(null);
  const [undo, setUndo] = useState<{ scene: SceneSpec; index: number } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), dragged = useRef<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dirty = title !== base.title || !same(scenes, base.scenes);

  const adopt = (v: ScriptVersion) => { setBase(v); setTitle(v.title); setScenes(v.scenes); setNewer(null); setError(null); setRefused([]); setUndo(null); setRecovered(null); };
  // A newer saved version replaces what's on screen only when nothing here would be lost.
  if (latest.id !== base.id && latest.version > base.version && !dirty) adopt(latest);

  const store = `brag-script-${projectId}`;
  useEffect(() => {
    // Only the browser has this, so it can't be read while rendering.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { const d = JSON.parse(sessionStorage.getItem(store) ?? "null") as Draft | null; if (d && Array.isArray(d.scenes)) setRecovered(d); } catch { /* Nothing usable was kept. */ }
  }, [store]);
  useEffect(() => {
    if (!dirty) return;
    try { sessionStorage.setItem(store, JSON.stringify({ base: base.id, title, scenes } satisfies Draft)); } catch { /* The warning below still applies. */ }
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    // Links inside the app don't unload the page, so they're caught here.
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a || a.getAttribute("href")!.startsWith("#") || a.getAttribute("target") === "_blank" || e.ctrlKey || e.metaKey) return;
      if (!window.confirm("Leave without saving? Your changes to the script will be lost.")) { e.preventDefault(); e.stopPropagation(); } else sessionStorage.removeItem(store);
    };
    window.addEventListener("beforeunload", unload); document.addEventListener("click", click, true);
    return () => { window.removeEventListener("beforeunload", unload); document.removeEventListener("click", click, true); };
  }, [dirty, title, scenes, base.id, store]);

  const problems = useMemo(() => checkScript({ scenes: scenes.map((s) => ({ ...s, estimatedSeconds: s.mode === "guided" ? sceneSeconds(s) : s.estimatedSeconds })) },
    { ...check, evidence: new Map<string, EvidenceStatus>(evidence.map((e) => [e.id, e.status])) }).filter((p) => p.code !== "action_not_allowed"), [scenes, check, evidence]);
  const left = problems.filter((p) => p.severity === "error"), total = scenes.reduce((n, s) => n + sceneSeconds(s), 0);
  const visible = (key: string) => [...problems.filter((p) => p.sceneKey === key && (showAll || p.severity === "suggestion")),
    // Anything the server found that this page can't work out for itself.
    ...refused.filter((r) => r.sceneKey === key && !problems.some((p) => p.sceneKey === key && p.code === r.code) && !["fill_in", "unseen_step"].includes(r.code))];
  const whole = problems.filter((p) => p.sceneKey === null && !["too_short", "off_target"].includes(p.code) && (showAll || p.severity === "suggestion"));

  const goTo = (key: string, field?: Problem) => {
    const card = document.getElementById(`scene-${key}`);
    card?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const el = field?.field === "steps" ? card?.querySelector<HTMLElement>(`[data-step="${field.index}"]`) : field?.field === "narration" ? card?.querySelector<HTMLElement>("textarea[id$='-say']") : card?.querySelector<HTMLElement>("input");
    el?.focus({ preventScroll: true });
  };
  const edit = (next: SceneSpec[]) => { setScenes(next); setRefused([]); setUndo(null); };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= scenes.length || from === to || from < 0) return;
    const next = [...scenes], [s] = next.splice(from, 1); next.splice(to, 0, s!); edit(next);
    setSaid(`${s!.title} is now scene ${to + 1} of ${scenes.length}`);
  };
  const add = () => {
    const last = scenes.at(-1)!, key = crypto.randomUUID();
    edit(scenes.toSpliced(scenes.length, 0, tidyScene({ ...last, mode: "guided", sceneKey: key, title: "New scene", goal: "New scene", steps: [fillIn("the first thing you do in this scene")], narration: fillIn("what viewers should notice, and why it matters"), start: { url: last.start.url, state: "" },
      onScreenText: [], evidenceIds: [], claimsOutcome: false, preconditions: [], actions: [], completion: [], highlights: [], maskSelectors: [] })));
    setTimeout(() => goTo(key), 50);
  };
  const remove = (i: number) => { const scene = scenes[i]!; edit(scenes.filter((_, j) => j !== i)); setUndo({ scene, index: i }); setSaid(`${scene.title} was deleted`); };

  /** Returns the saved version, or null after showing why not. Edits stay on the page either way. */
  const persist = async (parent = base.id): Promise<ScriptVersion | null> => {
    if (!dirty && parent === base.id) return base;
    const r = await saveScript({ projectId, parentId: parent, title, conceptId: base.conceptId, scenes: scenes.map(tidyScene) }).catch(() => ({ ok: false as const, error: "Brag couldn't be reached. Your edits are still here; try again.", newer: undefined }));
    if (!r.ok) { setError(r.newer ? null : r.error); setNewer(r.newer ?? null); return null; }
    sessionStorage.removeItem(store); adopt(r.script); setSaid("Saved");
    return r.script;
  };
  const approve = async (confirmed: string[]) => {
    const v = await persist(); if (!v) return;
    const r = await approveScript(projectId, v.id, confirmed).catch(() => ({ ok: false as const, error: "Brag couldn't be reached. Try again.", problems: undefined, confirm: undefined }));
    if (r.ok) { dialog.current?.close(); router.push(`/projects/${projectId}/capture`); return; }
    if (r.confirm) { setConfirm(r.confirm); setAgreed([]); setError(null); if (!dialog.current?.open) dialog.current?.showModal(); return; }
    dialog.current?.close(); setShowAll(true); setError(r.error); setRefused(r.problems ?? []);
    const first = r.problems?.find((p) => p.severity === "error" && p.sceneKey); if (first) goTo(first.sceneKey!, first);
  };
  const rewrite = async (sceneKey: string, instruction: string): Promise<string | null> => {
    const v = await persist(); if (!v) return "Save your changes first, then try again.";
    const r = await startJob({ projectId, kind: "regenerate_scene", idempotencyKey: crypto.randomUUID(), payload: { parentVersionId: v.id, sceneKey, instruction } });
    if (r.ok) router.refresh();
    return r.ok ? null : r.error;
  };
  const approved = base.status === "approved" && !dirty, nextLeft = left.find((p) => p.sceneKey);

  return (
    <div>
      <p className="sr-only" role="status">{said}</p>
      <div className="space-y-4">
        {recovered && (recovered.title !== title || !same(recovered.scenes, scenes)) && !dirty && <Notice tone="info" title="You have unsaved changes from earlier"><div className="mt-3 flex flex-wrap gap-3">
          <Button onClick={() => { setTitle(recovered.title); setScenes(recovered.scenes); setRecovered(null); }}>Bring them back</Button><Button variant="quiet" onClick={() => { sessionStorage.removeItem(store); setRecovered(null); }}>Discard them</Button></div></Notice>}
        {(newer || (latest.id !== base.id && dirty)) && <Notice tone="blocked" title="A newer version was saved while you were editing"><p>Your changes are still here. If you keep yours, the other one stays in earlier versions. If you open the other one, your unsaved changes are dropped.</p>
          <div className="mt-3 flex flex-wrap gap-3"><Button disabled={pending} onClick={() => start(async () => { await persist(newer?.id ?? latest.id); })}>Keep mine</Button>
            <Button variant="secondary" onClick={() => { sessionStorage.removeItem(store); if (latest.id !== base.id) adopt(latest); else { adopt(base); router.refresh(); } }}>Open the other one</Button></div></Notice>}
        {approved && <Notice tone="success" title="Your script is approved"><p>Record each scene next. If you change the script, you'll approve it again.</p></Notice>}
        {base.status === "approved" && dirty && <Notice tone="info" title="Saving will withdraw your approval"><p>You'll approve the new version before recording. Scenes keep their recordings unless you change their steps.</p></Notice>}
      </div>

      <fieldset disabled={!!busyJobId} className="mt-6 min-w-0 xl:grid xl:grid-cols-[15rem_1fr] xl:gap-8">
        <legend className="sr-only">Script</legend>
        <div>
          <div className="xl:sticky xl:top-6">
            <h2 className="mb-2 text-sm font-medium text-muted">Scenes</h2>
            <ol className="panel mb-6 divide-y divide-line overflow-hidden" aria-label="Scenes in order">{scenes.map((s, i) => {
              const open = left.some((p) => p.sceneKey === s.sceneKey);
              return <li key={s.sceneKey} draggable={!busyJobId} onDragStart={(e) => { dragged.current = s.sceneKey; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", s.title); }}
                onDragOver={(e) => { if (dragged.current) { e.preventDefault(); setOver(s.sceneKey); } }} onDragEnd={() => { dragged.current = null; setOver(null); }}
                onDrop={(e) => { e.preventDefault(); move(scenes.findIndex((x) => x.sceneKey === dragged.current), i); dragged.current = null; setOver(null); }}
                className={`flex items-center gap-1 py-1 pl-1.5 pr-1 ${over === s.sceneKey ? "bg-raised outline-2 -outline-offset-2 outline-accent" : ""}`}>
                <GripVertical size={16} aria-hidden className="shrink-0 cursor-grab text-muted" />
                <button type="button" className="flex min-h-10 min-w-0 flex-1 items-center gap-2 text-left text-[0.9375rem] hover:text-white" onClick={() => goTo(s.sceneKey)}>
                  <span className="timecode w-4 shrink-0 text-muted">{i + 1}</span><span className="truncate">{s.title || "Untitled scene"}</span>
                  {open ? <span className="ml-auto size-1.5 shrink-0 rounded-full bg-warn"><span className="sr-only">, needs attention</span></span> : <Check size={14} className="ml-auto shrink-0 text-ok" aria-label="Ready" />}</button>
                <span className="flex flex-col">{([[-1, ArrowUp, "up"], [1, ArrowDown, "down"]] as const).map(([d, Icon, word]) => <button key={word} type="button" className="flex h-6 w-7 items-center justify-center rounded text-muted hover:bg-raised hover:text-text disabled:opacity-30" aria-disabled={i + d < 0 || i + d >= scenes.length} aria-label={`Move scene ${i + 1} ${word}`} onClick={() => move(i, i + d)}><Icon size={14} aria-hidden /></button>)}</span>
              </li>; })}</ol>
          </div>
        </div>
        <div className="min-w-0 space-y-5">
          <div><label htmlFor="script-title" className="mb-1.5 block font-medium">Script title</label><input id="script-title" className="field" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          {scenes.map((s, i) => <SceneCard key={s.sceneKey} scene={s} index={i} count={scenes.length} problems={visible(s.sceneKey)} evidence={evidence} canRewrite={canRewrite}
            onChange={(n) => edit(scenes.map((x) => (x.sceneKey === n.sceneKey ? n : x)))} onDelete={() => remove(i)} onRewrite={(w) => rewrite(s.sceneKey, w)}
            onDuplicate={() => { const key = crypto.randomUUID(); edit(scenes.toSpliced(i + 1, 0, { ...s, sceneKey: key, title: `${s.title} (copy)`.slice(0, 160) })); setSaid("Scene duplicated"); }} />)}
          <Button variant="secondary" disabled={scenes.length >= MAX_SCENES} onClick={add}><Plus size={16} aria-hidden />Add scene</Button>
        </div>
      </fieldset>

      <div className="sticky bottom-0 z-10 -mx-6 mt-8 border-t border-line bg-ink px-6 py-4 lg:-mx-10 lg:px-10">
        {undo && <p className="mb-3 text-[0.9375rem]">“{undo.scene.title}” was deleted. <button type="button" className="font-semibold underline underline-offset-4" onClick={() => { setScenes(scenes.toSpliced(undo.index, 0, undo.scene)); setUndo(null); }}>Undo</button></p>}
        {error && <p role="alert" className="mb-3 text-bad">{error}</p>}
        {whole.map((p) => <p key={p.code} className={`mb-2 text-sm ${p.severity === "error" ? "text-bad" : "text-muted"}`}>{p.message}</p>)}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div><p><span className="font-semibold">About {total} seconds</span> <span className="text-muted">of {check.targetSeconds} planned</span></p>
            <p className="text-sm text-muted">{busyJobId ? "Editing is paused while the AI writes." : left.length ? <>{things(left.length, "thing")} left to finish.{nextLeft && <> <button type="button" className="font-semibold text-warn underline underline-offset-4 hover:text-text" onClick={() => goTo(nextLeft.sceneKey!, nextLeft)}>Go to the next one</button></>}</> : approved ? "Ready to record." : "Nothing left to fill in. Read it aloud once, then approve."}</p></div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" disabled={pending || !dirty || !!busyJobId} onClick={() => start(async () => { await persist(); })}>{dirty ? "Save" : "Saved"}</Button>
            {approved ? <Link href={`/projects/${projectId}/capture`} className={buttonClass()}>Record your screen</Link> : <Button disabled={pending || !!busyJobId} onClick={() => start(() => approve([]))}>{pending ? "Working…" : "Approve script"}</Button>}
          </div>
        </div>
      </div>

      <dialog ref={dialog} aria-labelledby="confirm-results" className="panel m-auto w-[min(34rem,calc(100vw-2rem))] p-6 text-text backdrop:bg-black/60">
        <h2 id="confirm-results" className="text-lg font-semibold">Will your recording show this?</h2>
        <p className="mt-2 text-muted">These scenes say something worked. Brag can't check that for you, so only say it if viewers will see it happen.</p>
        <ul className="mt-4 space-y-3">{confirm.map((c) => <li key={c.sceneKey}><label className="flex items-start gap-3"><input type="checkbox" className="mt-1 size-4 accent-[#6ea8fe]" checked={agreed.includes(c.sceneKey)} onChange={(e) => setAgreed(e.target.checked ? [...agreed, c.sceneKey] : agreed.filter((k) => k !== c.sceneKey))} /><span>My recording will show the result in “{c.title}”</span></label></li>)}</ul>
        <div className="mt-6 flex justify-end gap-2"><Button variant="secondary" onClick={() => dialog.current?.close()}>Keep editing</Button><Button disabled={pending || agreed.length < confirm.length} onClick={() => start(() => approve(agreed))}>Approve script</Button></div>
      </dialog>
    </div>
  );
}
