"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, CheckCircle2, Circle, Loader, MonitorUp, RotateCcw } from "lucide-react";
import type { BlockedCode, JobStatus } from "@brag/contracts";
import { cancelJob } from "@/app/actions";
import { Blocked, Button, buttonClass, Notice, StaleBadge } from "@/components/ui";
import { CuePanel } from "./cue-panel";
import type { RecordScene } from "./data";
import { canRecord, hasFloatingCues, Recorder } from "./recorder";
import { clock, type SceneStatus } from "./status";
import { deleteTake, listTakes, loadTake, type TakeInfo } from "./takes";
import { TakeReview } from "./take-review";
import { useCheck } from "./use-check";

const STATUS: Record<SceneStatus, { label: string; icon: typeof Circle; color: string }> = {
  new: { label: "Not recorded", icon: Circle, color: "text-muted" },
  checking: { label: "Checking", icon: Loader, color: "text-[#9dbbff]" },
  ready: { label: "Ready", icon: CheckCircle2, color: "text-ok" },
  stale: { label: "Script changed, record again", icon: RotateCcw, color: "text-warn" },
  failed: { label: "Didn't pass, record again", icon: AlertCircle, color: "text-bad" },
};
const MAX_FILE = 500 * 1024 * 1024;
const never = () => () => {};
const useBrowserFact = (f: () => boolean) => useSyncExternalStore<boolean | null>(never, f, () => null);

export function RecordStudio({ startScene, projectId, versionId, scenes, checkerOnline, checkerBlocked }: { startScene: string | null; projectId: string; versionId: string; scenes: RecordScene[]; checkerOnline: boolean; checkerBlocked: BlockedCode | null }) {
  const router = useRouter();
  const [recorder] = useState(() => new Recorder());
  const state = useSyncExternalStore(recorder.subscribe, recorder.getState, recorder.getState);
  const supported = useBrowserFact(canRecord), floating = useBrowserFact(hasFloatingCues);
  const [picked, setPicked] = useState<string | null>(startScene);
  const [saved, setSaved] = useState<TakeInfo[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);

  const selected = scenes.find((s) => s.key === picked) ?? scenes.find((s) => s.status !== "ready") ?? scenes[0]!;
  const { phase } = state;
  const working = phase.name !== "idle";
  const allReady = scenes.every((s) => s.status === "ready");
  const next = scenes.find((s) => s.key !== selected.key && s.status !== "ready" && s.status !== "checking");
  const firstTime = scenes.every((s) => s.status === "new");

  useEffect(() => () => recorder.dispose(), [recorder]);
  const refreshSaved = useCallback(async () => setSaved(await listTakes(projectId)), [projectId]);
  // Once a take has passed, its local copy has done its job.
  useEffect(() => { void (async () => {
    const accepted = new Set(scenes.map((s) => s.video?.jobId));
    const all = await listTakes(projectId);
    await Promise.all(all.filter((x) => x.jobId && accepted.has(x.jobId)).map((x) => deleteTake(x.id)));
    setSaved(all.filter((x) => !x.jobId || !accepted.has(x.jobId)));
  })(); }, [projectId, scenes]);
  const unsaved = ["countdown", "recording", "saving"].includes(phase.name);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const go = (key: string) => { recorder.reset(); setPicked(key); void refreshSaved(); requestAnimationFrame(() => heading.current?.focus()); };
  const record = () => { setPicked(selected.key); void recorder.begin({ projectId, sceneKey: selected.key, captureHash: selected.captureHash, steps: selected.steps.length }); };
  const cue = <CuePanel scene={selected} state={state} recorder={recorder} floating={!!state.cues} />;
  const live = !["idle", "review"].includes(phase.name);

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[17rem_1fr]">
      <nav aria-label="Scenes">
        <ol className="space-y-1">
          {scenes.map((s, i) => {
            const { label, icon: Icon, color } = STATUS[s.status];
            return (
              <li key={s.key}>
                <button type="button" onClick={() => go(s.key)} disabled={live || (phase.name === "review" && s.key !== selected.key)} aria-current={s.key === selected.key ? "step" : undefined}
                  className={`w-full rounded-lg px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed ${s.key === selected.key ? "bg-raised" : "hover:bg-raised disabled:hover:bg-transparent"}`}>
                  <span className="block font-medium">{i + 1}. {s.title}</span>
                  <span className={`mt-0.5 flex items-center gap-1.5 text-sm ${color}`}><Icon aria-hidden size={15} />{label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <section aria-labelledby="scene-title" className="min-w-0">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="scene-title" ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">{selected.title}</h2>
          {selected.status === "stale" && <StaleBadge>Script changed</StaleBadge>}
        </div>
        <p className="mt-1 text-muted">{selected.goal}</p>
        <p className="mt-1 text-[0.9375rem] text-muted">Planned length: about {clock(selected.seconds)}</p>

        <div className="mt-6 space-y-6">
          {phase.name === "review" ? <TakeReview key={phase.take.url} take={phase.take} recorder={recorder} projectId={projectId} versionId={versionId} sceneKey={selected.key}
              onSent={() => { if (next) recorder.reset(); else recorder.endSharing(); router.refresh(); }} onAgain={() => void refreshSaved()} />
            : live ? (state.cues ? <>
                {createPortal(cue, state.cues.document.body)}
                <Notice tone="info" title={phase.name === "recording" ? "Recording your app" : "Your cues are in the floating window"}>
                  <p>{phase.name === "recording" ? "Follow the steps in the floating window. Stop there when the scene is done." : "It stays on top while you use your app, and it isn't recorded when you share a tab."}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {phase.name === "recording" ? <Button variant="secondary" onClick={() => recorder.stop()}>Stop recording</Button> : phase.name !== "saving" && <Button variant="secondary" onClick={() => recorder.reset()}>Cancel</Button>}
                  </div>
                </Notice>
              </> : <>
                {cue}
                {phase.name === "ready" && !floating && <Notice tone="info" title="Keep your cues in sight">
                  <p>Put your app in its own window beside this one, so you can see both. Or open the cues in a small window you can move next to your app.</p>
                  <Button variant="secondary" className="mt-3" onClick={() => void recorder.openCues()}>Open cues in a small window</Button>
                </Notice>}
                {["ready", "choosing"].includes(phase.name) && <Button variant="quiet" onClick={() => recorder.reset()}>Cancel</Button>}
              </>)
            : <Idle key={`${selected.key}${selected.jobId}`} scene={selected} {...{ projectId, supported, firstTime, allReady, next, checkerOnline, checkerBlocked, recorder }} error={phase.name === "idle" ? phase.error : undefined}
                saved={saved.find((x) => x.sceneKey === selected.key && x.captureHash === selected.captureHash && !(x.jobId && x.jobId === selected.jobId && (selected.status === "checking" || selected.problem?.badTake)))}
                onRecord={record} onNext={go} onPick={() => setPicked(selected.key)} onSavedGone={() => void refreshSaved()} />}
          {state.surface && !working && <p className="flex flex-wrap items-center gap-3 text-[0.9375rem] text-muted"><MonitorUp aria-hidden size={18} />Your app is still being shared, so the next scene starts faster. Nothing is recorded until you start. <Button variant="secondary" onClick={() => recorder.endSharing()}>Stop sharing</Button></p>}
        </div>
      </section>
    </div>
  );
}

function Idle({ scene, projectId, supported, firstTime, allReady, next, checkerOnline, checkerBlocked, recorder, error, saved, onRecord, onNext, onPick, onSavedGone }: {
  scene: RecordScene; projectId: string; supported: boolean | null; firstTime: boolean; allReady: boolean; next: RecordScene | undefined; checkerOnline: boolean; checkerBlocked: BlockedCode | null; recorder: Recorder;
  error: { title: string; detail: string } | undefined; saved: TakeInfo | undefined; onRecord: () => void; onNext: (key: string) => void; onPick: () => void; onSavedGone: () => void;
}) {
  const { status, video, problem } = scene;
  const again = status !== "new";
  const recordButton = (primary: boolean) => supported && <Button variant={primary ? "primary" : "secondary"} onClick={onRecord}>{again ? "Record again" : "Record this scene"}</Button>;
  return <>
    {error && <Notice tone="error" title={error.title}>{error.detail}</Notice>}
    {status === "failed" && problem && (problem.blockedCode ? <Blocked code={problem.blockedCode as BlockedCode}>{saved && <p className="mt-1">Your take is still saved in this browser.</p>}</Blocked> : <Notice tone="error" title="This recording can't be used">{problem.message}</Notice>)}
    {status === "ready" && problem && <Notice tone="error" title="Your newer take can't be used">{problem.message} The earlier recording is still here.</Notice>}
    {status === "stale" && <Notice tone="blocked" title="The steps changed after you recorded this">Record the scene again so the footage matches the script. The old recording won&apos;t be used.</Notice>}
    {saved && <SavedTake take={saved} onReview={(blob) => { onPick(); recorder.review(blob, saved, "saved"); }} onGone={onSavedGone} />}

    {status === "checking" && <Checking jobId={scene.jobId!} online={checkerOnline} blocked={checkerBlocked} />}
    {video && <video key={video.artifactId} src={`/api/artifacts/${video.artifactId}`} controls playsInline preload="metadata" aria-label={`Recording of ${scene.title}`} className="aspect-video w-full rounded-xl border border-line bg-black" />}

    {status === "ready" && <div>
      <p className="mb-4 text-[0.9375rem] text-muted">Brag checked that this file plays and isn&apos;t blank. It can&apos;t tell whether your app did the right thing, so watch it once.</p>
      <div className="flex flex-wrap gap-3">
        {allReady ? <Link href={`/projects/${projectId}/voiceover`} className={buttonClass()}>Continue to voiceover</Link> : next && <Button onClick={() => onNext(next.key)}>Next: {next.title}</Button>}
        {recordButton(!allReady && !next)}
      </div>
    </div>}
    {status === "checking" && next && <Button onClick={() => onNext(next.key)}>Next: {next.title}</Button>}

    {["new", "stale", "failed"].includes(status) && <>
      <div className="grid gap-6 lg:grid-cols-2">
        <div><h3 className="font-semibold">What to do</h3><ol className="mt-2 list-decimal space-y-1.5 pl-5">{scene.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>
        {scene.narration && <div><h3 className="font-semibold">What Brag will say</h3><p className="mt-2 text-muted">{scene.narration}</p></div>}
      </div>
      <BeforeYouRecord open={firstTime} />
      {supported === false && <Notice tone="blocked" title="This browser can't record a screen">Open this page on a computer in Chrome or Edge. You can also record another way and upload the file here.</Notice>}
      <div className="flex flex-wrap items-start gap-3">{recordButton(true)}<UploadFile onFile={(f) => { onPick(); recorder.review(f, null, "file"); }} onProblem={(p) => recorder.fail("That file can't be used", p)} /></div>
    </>}
  </>;
}

function BeforeYouRecord({ open }: { open: boolean }) {
  return (
    <details open={open} className="panel p-5">
      <summary className="font-semibold">Before you record</summary>
      <ul className="mt-3 list-disc space-y-1.5 pl-5">
        <li>Sign in to a demo account with made-up data. Viewers will see everything on screen.</li>
        <li>Close tabs and windows you don&apos;t want seen, and turn off notifications.</li>
        <li>Make your app&apos;s window as large as you can, so text stays readable.</li>
      </ul>
      <p className="mt-4 text-muted">Brag records only the tab, window or screen you pick. It never records your microphone, camera or computer sound. A take stays in this browser until you choose to use it. Then it&apos;s stored privately in your workspace.</p>
    </details>
  );
}

function UploadFile({ onFile, onProblem }: { onFile: (f: Blob) => void; onProblem: (p: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} type="file" accept="video/webm,video/mp4,video/quicktime,.webm,.mp4,.mov" className="sr-only" tabIndex={-1} aria-label="Upload a screen recording" onChange={(e) => {
      const f = e.target.files?.[0]; e.target.value = "";
      if (!f) return;
      const type = /\.mp4$/i.test(f.name) || f.type === "video/mp4" ? "video/mp4" : /\.webm$/i.test(f.name) || f.type === "video/webm" ? "video/webm" : /\.mov$/i.test(f.name) || f.type === "video/quicktime" ? "video/quicktime" : null;
      if (!type) return onProblem("Use a MOV, MP4 or WebM screen recording.");
      if (f.size > MAX_FILE) return onProblem("That file is larger than 500 MB. Use a shorter recording.");
      onFile(f.slice(0, f.size, type));
    }} />
    <Button variant="quiet" onClick={() => input.current?.click()}>Upload a recording instead</Button>
  </>;
}

function SavedTake({ take, onReview, onGone }: { take: TakeInfo; onReview: (b: Blob) => void; onGone: () => void }) {
  const [missing, setMissing] = useState(false);
  return (
    <Notice tone="info" title="A take of this scene is saved in this browser">
      <p>{missing ? "It couldn't be opened. Record the scene again." : `${clock(take.seconds)} long, recorded ${new Date(take.startedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}. It's kept for a day.`}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {!missing && <Button variant="secondary" onClick={async () => { const b = await loadTake(take); if (b) onReview(new Blob([b], { type: take.mimeType.split(";")[0] })); else setMissing(true); }}>Watch it</Button>}
        <Button variant="quiet" onClick={async () => { await deleteTake(take.id); onGone(); }}>Delete it</Button>
      </div>
    </Notice>
  );
}

function Checking({ jobId, online, blocked }: { jobId: string; online: boolean; blocked: BlockedCode | null }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const done = useCallback((_: JobStatus) => router.refresh(), [router]);
  const check = useCheck(jobId, done);
  const waiting = !check || check.status === "queued";
  return (
    <Notice tone="info" title={waiting ? "Your recording is uploaded" : "Checking your recording"}>
      <p>{waiting ? (blocked ? "Checking can't run right now because of a problem on our side. Your recording is safe, and you can carry on with other scenes." : online || !check ? "It's waiting to be checked. You can carry on with the next scene." : "Checking isn't running right now. Your recording will wait, and you can carry on with other scenes.") : `${check.detail ?? "Starting"}. You can carry on with the next scene.`}</p>
      {check?.unreachable && <p className="mt-1 text-warn">Can&apos;t reach Brag right now. Trying again.</p>}
      {error && <p role="alert" className="mt-1 text-bad">{error}</p>}
      <Button variant="secondary" className="mt-3" disabled={check?.canceling} onClick={async () => { const r = await cancelJob(jobId); if (r.ok) router.refresh(); else setError(r.error); }}>{check?.canceling ? "Canceling" : "Cancel"}</Button>
    </Notice>
  );
}
