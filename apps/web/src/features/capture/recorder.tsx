"use client";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Button, buttonClass, Notice } from "@/components/ui";
import { CuePanel } from "./cue-panel.tsx";
import type { SceneView } from "./data.ts";
import { RECORDING } from "./limits.ts";
import { holdsWork, type Problem, type Review, type StopReason } from "./machine.ts";
import { clock, megabytes, recordingSupport, type Support } from "./media.ts";
import { useCueWindow } from "./use-cue-window.ts";
import { useLeaveGuard } from "./use-leave-guard.ts";
import { useRecorder } from "./use-recorder.ts";

const MINUTES = RECORDING.stopMs / 60_000;
const PROBLEMS: Record<Problem, [string, string]> = {
  denied: ["Nothing was shared", "You closed the sharing window, or your browser or computer blocked it. Try again and choose your app's tab. On a Mac, also allow your browser under System Settings, Privacy & Security, Screen Recording."],
  picker_failed: ["Your browser couldn't start sharing", "Close other apps that record the screen and try again, or upload a recording you already have."],
  brag_tab: ["That was the Brag tab", "Choose the tab or window where your app is open, so the cues stay out of the video."],
  sharing_ended_early: ["Sharing stopped before recording began", "Nothing was recorded. Start again when you're ready."],
  recorder_failed: ["Your browser couldn't record this", "Try again, use another browser, or upload a recording you already have."],
  too_short: ["That take was under a second long", "Start again, and stop when the last step is done."],
  empty: ["That recording is empty", "Your browser saved no picture. Make sure the window you share stays open, then try again."],
  too_large: ["That recording is over 500 MB", "Share a single tab instead of a large screen, or record a shorter take."],
  not_a_video: ["That file isn't a WebM or MP4 video", "Choose a screen recording saved in one of those formats."],
  quicktime: ["That's a QuickTime movie (.mov)", "Export it as an MP4 first. Renaming the file isn't enough."],
};
const STOPPED: Partial<Record<StopReason, string>> = {
  sharing_ended: "Recording ended because sharing stopped. Check that the last step is there.",
  time_limit: `Recording stopped at the ${MINUTES}-minute limit for one scene.`,
  size_limit: "Recording stopped because the file was getting close to the 500 MB limit.",
  recorder_error: "Your browser stopped recording early. Check how much was saved.",
};
const UNSUPPORTED: Record<Exclude<Support, "ok">, string> = {
  no_capture: "This browser can't record a screen. Phones and tablets usually can't. Use Chrome, Edge, Firefox or Safari on a computer, or upload a recording.",
  no_recorder: "This browser can share a screen but can't save it as a video. Use Chrome, Edge, Firefox or Safari on a computer, or upload a recording.",
  insecure: "Screen recording needs a secure (https) page. Open Brag at its https address, or upload a recording.",
};
const noop = () => () => {};
const useSupport = () => useSyncExternalStore<Support | null>(noop, () => recordingSupport(window as unknown as Parameters<typeof recordingSupport>[0]), () => null);

function FileButton({ onPick, children }: { onPick: (f: File) => void; children: ReactNode }) {
  return <label className={`${buttonClass("secondary")} cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent`}>{children}
    <input type="file" accept="video/webm,video/mp4,.webm,.mp4" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(f); }} /></label>;
}

function Preview({ review, target, send, children }: { review: Review; target: number; send: ReactNode; children: ReactNode }) {
  const { take, error, problem } = review;
  const url = useMemo(() => URL.createObjectURL(take.blob), [take.blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const video = useRef<HTMLVideoElement>(null), heading = useRef<HTMLHeadingElement>(null);
  const [length, setLength] = useState<number | null>(take.durationMs);
  const [unplayable, setUnplayable] = useState(false);
  useEffect(() => { heading.current?.focus(); }, []);
  const measured = () => {
    const v = video.current;
    if (!v) return;
    // Browser recordings don't store their length. Jumping far ahead makes the browser work it out.
    if (v.duration === Infinity) { v.currentTime = 1e7; return; }
    if (Number.isFinite(v.duration)) setLength((l) => l ?? v.duration * 1000);
  };
  const tooLong = length !== null && length > RECORDING.stopMs + 10_000;
  return (
    <div className="space-y-4">
      <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold">{take.source === "file" ? "Check your file" : "Check your take"}</h3>
      {unplayable ? <Notice tone="info" title="This browser can't play the file">You can still send it. Brag checks it either way.</Notice>
        // Recorded without sound, so there is nothing to caption.
        : <video ref={video} src={url} controls muted playsInline preload="auto" aria-label="Preview of your unsaved take" className="aspect-video w-full rounded-lg bg-black"
            onLoadedMetadata={measured} onDurationChange={() => { const v = video.current; if (v && Number.isFinite(v.duration)) { if (v.currentTime > v.duration - 0.2 && v.paused) v.currentTime = 0; measured(); } }} onError={() => setUnplayable(true)} />}
      <p className="text-muted">{take.name && <><span className="break-all text-text">{take.name}</span>, </>}{length !== null && <>{clock(length)} long, about {clock(target * 1000)} planned, </>}{megabytes(take.blob.size)}. Not saved yet.</p>
      {take.stoppedBy && STOPPED[take.stoppedBy] && <Notice tone="blocked" title={STOPPED[take.stoppedBy]!} />}
      {take.surface === "monitor" && <Notice tone="blocked" title="You recorded your whole screen">Watch for notifications, other tabs and this page before you use it.</Notice>}
      {take.surface === "unknown" && <Notice tone="info" title="Check what you shared">This browser doesn't tell Brag which window you picked. Make sure the video shows your app and not the cues.</Notice>}
      {tooLong && <Notice tone="error" title={`This video is longer than ${MINUTES} minutes`}>Record one scene at a time.</Notice>}
      {problem && <Notice tone="error" title={PROBLEMS[problem][0]}>{PROBLEMS[problem][1]} Your earlier take is still here.</Notice>}
      {error && <Notice tone="error" title={error} />}
      <div className="flex flex-wrap gap-2">{!tooLong && send}{children}</div>
    </div>
  );
}

export function Recorder({ scene, projectId, workspaceId, versionId, retake }: { scene: SceneView; projectId: string; workspaceId: string; versionId: string; retake: boolean }) {
  const router = useRouter(), support = useSupport();
  const r = useRecorder({ projectId, workspaceId, versionId, sceneKey: scene.sceneKey, onQueued: () => router.refresh() });
  const { cues, refused, open, close } = useCueWindow();
  const { state } = r;
  useLeaveGuard(holdsWork(state));
  const start = () => void r.choose(cues !== null);
  const live = state.phase === "countdown" || state.phase === "recording" || state.phase === "finishing";
  const panel = live && <CuePanel state={state} scene={scene} onStep={(by) => r.step(by, scene.steps.length)} onStop={() => void r.stop("button")} onCancel={r.cancel} />;

  return (
    <section aria-labelledby="recorder-title" className="panel p-6" data-busy={state.phase !== "idle" || undefined}>
      <h2 id="recorder-title" className="mb-4 text-xl font-semibold">{retake ? "Record again" : "Record this scene"}</h2>
      {cues && createPortal(<main className="min-h-dvh bg-ink p-5">{panel || <><h1 className="text-lg font-semibold">{scene.title}</h1><ol className="mt-3 list-decimal space-y-1.5 pl-5">{scene.steps.map((s, i) => <li key={i}>{s}</li>)}</ol><p className="mt-4 text-sm text-muted">Go back to Brag to start. Your cues will follow here.</p></>}</main>, cues.window.document.body)}

      {state.phase === "idle" && <div className="space-y-5">
        {state.problem && <Notice tone="error" title={PROBLEMS[state.problem][0]}>{PROBLEMS[state.problem][1]}</Notice>}
        {state.sent && scene.state === "processing" && <Notice tone="success" title="Take uploaded">Brag checks it next. You can move on to another scene.</Notice>}
        {support && support !== "ok" && <Notice tone="blocked" title="Recording isn't available here">{UNSUPPORTED[support]}</Notice>}
        {support === "ok" && <>
          <ol className="list-decimal space-y-3 pl-5 marker:text-muted">
            <li>{scene.startUrl ? <>Open <a href={scene.startUrl} target="_blank" rel="noreferrer" className="break-all text-[#9dbbff] underline underline-offset-4 hover:text-white">{scene.startUrl}<span className="sr-only"> (opens in a new tab)</span></a> in its own tab.</> : "Open your app in its own tab."}{scene.startState && <> {scene.startState}</>}</li>
            <li>Open your cues in a small window so you can see them while you work. It isn't captured when you share a tab or one window. It <strong>is</strong> captured if you share your whole screen.
              <div className="mt-2">{cues ? <Button variant="secondary" onClick={close}>Close cue window</Button> : <Button variant="secondary" onClick={() => void open()}>Open cue window</Button>}</div>
              {cues && !cues.floats && <p className="mt-2 text-sm text-muted">This browser can't keep the window on top. Place it beside your app.</p>}
              {refused && <p role="alert" className="mt-2 text-sm text-warn">Your browser blocked the window. Allow pop-ups for Brag, or keep this page beside your app.</p>}</li>
            <li>Start, then choose your app's <strong>tab</strong> in the sharing window, not this one. Recording begins after a count of three.</li>
          </ol>
          <p className="text-sm text-muted">Only the picture is recorded, never your microphone or sound. One scene can be up to {MINUTES} minutes.</p>
        </>}
        {/* Shown once the page can respond: a file chosen before that would be ignored. */}
        {support && <div className="flex flex-wrap gap-3">{support === "ok" && <Button onClick={start}>Start recording</Button>}<FileButton onPick={(f) => void r.pick(f)}>Upload a video file</FileButton></div>}
      </div>}

      {state.phase === "choosing" && <p role="status">Choose your app's tab in your browser's sharing window.</p>}
      {state.phase === "confirm" && <div className="space-y-4">
        <Notice tone="blocked" title="You're sharing your whole screen">Everything on it will be in the video, including notifications, this page and the cues. Sharing only your app's tab keeps them out.</Notice>
        <div className="flex flex-wrap gap-2"><Button onClick={start}>Choose a tab instead</Button><Button variant="secondary" onClick={() => { close(); r.acceptScreen(); }}>Record the whole screen</Button><Button variant="quiet" onClick={r.cancel}>Cancel</Button></div>
        {cues && <p className="text-sm text-muted">If you record the whole screen, Brag closes the cue window first.</p>}
      </div>}
      {live && cues ? <div><p role="status" className="font-semibold">Your cues are in the small window.</p><div className="mt-3">{state.phase === "recording" && <Button variant="danger" onClick={() => void r.stop("button")}>Stop recording</Button>}{state.phase === "countdown" && <Button variant="secondary" onClick={r.cancel}>Cancel</Button>}</div></div> : panel}

      {state.phase === "review" && <Preview key={state.take.blob.size + (state.take.name ?? "")} review={state} target={scene.targetSeconds} send={<Button onClick={() => void r.send(state.take, state.uploaded)}>Use this take</Button>}>
        {support === "ok" && <Button variant="secondary" onClick={start}>Record again</Button>}<FileButton onPick={(f) => void r.pick(f)}>Choose a file</FileButton><Button variant="quiet" onClick={r.discard}>Discard</Button>
      </Preview>}

      {state.phase === "sending" && <div className="space-y-3">
        <p role="status" className="font-semibold">{state.uploaded ? "Starting the check" : state.bytes >= state.take.blob.size ? "Finishing the upload" : "Uploading your take"}</p>
        <progress aria-label="Upload" className="h-2 w-full accent-accent" max={state.take.blob.size} value={state.bytes} />
        <p className="text-muted">{megabytes(state.bytes)} of {megabytes(state.take.blob.size)} sent. Keep this page open.</p>
        {!state.uploaded && <Button variant="secondary" onClick={r.pauseUpload}>Stop upload</Button>}
      </div>}
    </section>
  );
}
