import Link from "next/link";
import { AlertTriangle, Check, Circle, Loader, X } from "lucide-react";
import type { BlockedCode } from "@brag/contracts";
import { AutoAdvance } from "@/components/auto-advance";
import { JobPanel } from "@/components/job-panel";
import { StartJobButton } from "@/components/start-job-button";
import { Blocked, buttonClass, Notice } from "@/components/ui";
import { AutoPanel } from "./auto-panel.tsx";
import type { SceneView, Studio } from "./data.ts";
import { Recorder } from "./recorder.tsx";
import { STATE_LABEL, type SceneState } from "./scene-state.ts";
import { Takes } from "./takes.tsx";

const LOOK: Record<SceneState, [typeof Check, string]> = {
  none: [Circle, "text-muted"], processing: [Loader, "text-[#9dbbff]"], current: [Check, "text-ok"], stale: [AlertTriangle, "text-warn"], failed: [X, "text-bad"],
};
function StateMark({ state }: { state: SceneState }) {
  const [Icon, color] = LOOK[state];
  return <span className={`inline-flex items-center gap-1.5 text-sm ${color}`}><Icon size={15} aria-hidden />{STATE_LABEL[state]}</span>;
}

export function CaptureStudio({ studio, projectId, selected }: { studio: Extract<Studio, { status: "ready" }>; projectId: string; selected: string }) {
  const { scenes, versionId, workspaceId, canEdit, workerOnline, workerBlocked, auto } = studio;
  const scene = scenes.find((s) => s.sceneKey === selected)!;
  const done = scenes.filter((s) => s.state === "current").length;
  const next = scenes.find((s) => s.sceneKey !== scene.sceneKey && s.state !== "current" && s.state !== "processing");
  const href = (s: SceneView) => `/projects/${projectId}/capture?scene=${s.sceneKey}#scene`;
  const recorder = canEdit ? <Recorder key={`record-${scene.sceneKey}`} scene={scene} projectId={projectId} workspaceId={workspaceId} versionId={versionId} retake={scene.takes.length > 0} />
    : <Notice key="read-only" tone="info" title="You can watch, but not record">Ask the workspace owner for editing access.</Notice>;
  const takes = <Takes key={`takes-${scene.sceneKey}`} takes={scene.takes} framing={scene.framing} canEdit={canEdit} />;
  return (
    <div className="grid items-start gap-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
      {/* Between scenes the founder presses Next, so a take can be trimmed first. A take with a blank stretch needs a look. */}
      <AutoAdvance key={versionId} done={done === scenes.length && !scenes.some((s) => s.takes.some((t) => t.current && t.blankSpans.length))} to={`/projects/${projectId}/voiceover`} />
      <nav aria-label="Scenes" className="lg:sticky lg:top-6">
        <p className="mb-3 text-sm text-muted">{done} of {scenes.length} recorded</p>
        <ol className="panel divide-y divide-line overflow-hidden">
          {scenes.map((s) => <li key={s.sceneKey}><Link href={href(s)} aria-current={s === scene ? "true" : undefined} className={`flex gap-3 px-4 py-3 hover:bg-raised ${s === scene ? "bg-raised" : ""}`}>
            <span className="timecode mt-0.5 text-muted">{s.number}</span><span className="min-w-0"><span className={`block break-words ${s === scene ? "font-semibold" : ""}`}>{s.title}</span><StateMark state={s.state} /></span></Link></li>)}
        </ol>
      </nav>
      <div id="scene" className="min-w-0 scroll-mt-6 space-y-6">
        {workerBlocked && <Blocked code={workerBlocked as BlockedCode}>You can still record. Your takes will wait until this is fixed.</Blocked>}
        <section aria-labelledby="scene-title">
          <div className="flex flex-wrap items-baseline justify-between gap-3"><h2 id="scene-title" className="text-2xl font-bold">{scene.number}. {scene.title}</h2><StateMark state={scene.state} /></div>
          <p className="mt-1 text-muted">{scene.goal}</p>
          {scene.state === "stale" && <div className="mt-4"><Notice tone="blocked" title="Record this scene again">Its steps or starting point changed after the last take. Older takes are kept below.</Notice></div>}
          <div className="mt-5 grid gap-6 md:grid-cols-2">
            <div><h3 className="font-semibold">Steps</h3><ol className="mt-2 list-decimal space-y-1.5 pl-5 marker:text-muted">{scene.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>
            <div><h3 className="font-semibold">Script</h3><p className="mt-2">{scene.narration.trim() || <span className="text-muted">No narration for this scene.</span>}</p>
              <p className="mt-3 text-sm text-muted">Aim for about {Math.round(scene.targetSeconds)} seconds. A little long is fine, because you can trim it. A take that&apos;s too short has to be recorded again.</p></div>
          </div>
        </section>
        {scene.job && <JobPanel key={scene.job.id} jobId={scene.job.id} title={scene.automated ? "Brag is working on this scene" : "Checking your take"} workerOnline={workerOnline || auto.workerOnline || !!workerBlocked} active={scene.job.status === "queued" || scene.job.status === "running"} />}
        {scene.keptUpload && canEdit && <Notice tone="info" title="Your upload is still here"><p className="mb-3">You can check it again without recording.</p>
          <StartJobButton label="Check it again" variant="secondary" projectId={projectId} kind="process_recording" payload={{ uploadPath: scene.keptUpload }} storyboardVersionId={versionId} sceneKey={scene.sceneKey} /></Notice>}
        {canEdit && auto.allowed && <AutoPanel key={`auto-${scene.sceneKey}`} scene={scene} auto={auto} projectId={projectId} versionId={versionId} />}
        {/* Keyed, so changing the order never resets a recording in progress. */}
        {scene.state === "current" ? [takes, recorder] : [recorder, takes]}
        {scene.state === "current" && <div>{next ? <Link href={href(next)} className={buttonClass()}>Next: {next.title}</Link> : done === scenes.length && <Link href={`/projects/${projectId}/voiceover`} className={buttonClass()}>Add the voice</Link>}</div>}
      </div>
    </div>
  );
}
