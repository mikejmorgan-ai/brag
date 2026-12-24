"use client";
import { ArrowLeft, ArrowRight, Square } from "lucide-react";
import { WORDS_PER_MINUTE } from "@brag/contracts";
import { Button } from "@/components/ui";
import { MAX_SECONDS, WARN_SECONDS, type Recorder, type RecorderState } from "./recorder";
import { clock, scriptLines } from "./status";

export interface CueScene { title: string; startUrl: string; startState: string; steps: string[]; narration: string; seconds: number }

/** Shown in the floating window while the founder works in their app, and on the page when there's no such window. */
export function CuePanel({ scene, state, recorder, floating }: { scene: CueScene; state: RecorderState; recorder: Recorder; floating: boolean }) {
  const { phase, surface } = state;
  const recording = phase.name === "recording";
  const seconds = recording ? phase.seconds : 0, step = recording ? phase.step : 0;
  const lines = scriptLines(scene.narration, WORDS_PER_MINUTE);
  const line = recording ? lines.findLastIndex((l) => l.startSeconds <= seconds) : -1;
  const wide = floating ? "" : "lg:grid lg:grid-cols-2 lg:gap-8";
  return (
    <div className={floating ? "flex min-h-dvh flex-col gap-4 bg-ink p-4 text-text" : "panel flex flex-col gap-5 p-6"}>
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold">{scene.title}</p>
        {recording && <p className="timecode flex items-center gap-2 whitespace-nowrap" role="timer"><span aria-hidden className="size-2.5 rounded-full bg-bad" />{clock(seconds)}<span className="text-muted"> of about {clock(scene.seconds)}</span></p>}
      </div>

      {phase.name === "choosing" && <>
        <p>Choose the tab with your app. Only that tab is recorded, not this window.</p>
        <Button onClick={() => void recorder.share()}>Choose what to record</Button>
      </>}

      {phase.name === "ready" && <>
        {surface === "monitor" && <div role="alert" className="rounded-lg border border-warn/50 bg-warn/8 p-3">
          <p className="font-semibold">You&apos;re sharing your whole screen</p>
          <p className="mt-1 text-[0.9375rem] text-muted">These cues, notifications and other apps will show up in the video. Share only your app&apos;s tab instead.</p>
          <Button variant="secondary" className="mt-3" onClick={() => void recorder.share()}>Choose a tab instead</Button>
        </div>}
        {surface === "window" && <p className="text-[0.9375rem] text-muted">You&apos;re sharing a window, so its tabs and address bar will show. Sharing just the tab looks cleaner.</p>}
        <div>
          <p>Get your app ready at the starting point, then start.</p>
          <p className="mt-1 break-words text-[0.9375rem] text-muted">{scene.startUrl}{scene.startState && <><br />{scene.startState}</>}</p>
        </div>
        <Button variant={surface === "monitor" ? "secondary" : "primary"} onClick={() => recorder.start()}>{surface === "monitor" ? "Record the whole screen anyway" : "Start recording"}</Button>
      </>}

      {phase.name === "countdown" && <div className="flex flex-col items-center gap-2 py-3" role="status"><p className="text-6xl font-bold tabular-nums">{phase.left}</p><p className="text-muted">Click into your app now</p></div>}
      {phase.name === "saving" && <p role="status">Finishing the recording…</p>}
      {recording && state.hidden && <p role="alert" className="text-warn">Your app isn&apos;t visible, so nothing new is being recorded. Bring it back to the front.</p>}

      <div className={`flex flex-col gap-4 ${wide}`}>
        <section aria-label="Steps">
          <p className="text-sm text-muted">Step {step + 1} of {scene.steps.length}</p>
          <p className="mt-1 text-xl font-semibold leading-snug" aria-live="polite">{scene.steps[step]}</p>
          {scene.steps[step + 1] && <p className="mt-2 text-[0.9375rem] text-muted">Next: {scene.steps[step + 1]}</p>}
        </section>
        {lines.length > 0 && <section aria-label="Script" className="min-h-0">
          <p className="text-sm text-muted">Brag will say this. Move at its pace.</p>
          <div className={`mt-1 space-y-1 overflow-y-auto ${floating ? "max-h-44" : "max-h-64"}`} tabIndex={0} aria-label="Script lines">
            {lines.map((l, i) => <p key={i} aria-current={i === line ? "true" : undefined} className={i === line ? "border-l-2 border-accent pl-3" : "border-l-2 border-transparent pl-3 text-muted"}>{l.text}</p>)}
          </div>
        </section>}
      </div>

      {recording && <div className={floating ? "mt-auto" : ""}>
        {seconds >= WARN_SECONDS ? <p role="alert" className="mb-3 text-warn">Recording stops by itself at {clock(MAX_SECONDS)}.</p>
          : seconds > scene.seconds + 5 && <p className="mb-3 text-[0.9375rem] text-muted">That&apos;s past the planned length. Finish the step, then stop.</p>}
        <div className="flex flex-wrap gap-2">
          {scene.steps.length > 1 && <Button variant="secondary" disabled={step === 0} onClick={() => recorder.step(-1)} aria-label="Previous step"><ArrowLeft aria-hidden size={18} /></Button>}
          {step < scene.steps.length - 1 && <Button variant="secondary" className="grow" onClick={() => recorder.step(1)}>Next step <ArrowRight aria-hidden size={18} /></Button>}
          <Button className="grow" onClick={() => recorder.stop()}><Square aria-hidden size={14} fill="currentColor" /> Stop recording</Button>
        </div>
      </div>}
    </div>
  );
}
