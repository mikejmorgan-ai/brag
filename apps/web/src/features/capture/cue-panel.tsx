"use client";
import { useEffect, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui";
import type { State } from "./machine.ts";
import { clock } from "./media.ts";
import type { SceneView } from "./data.ts";

type Live = Extract<State, { phase: "countdown" | "recording" | "finishing" }>;

function Elapsed({ startedAt, target }: { startedAt: number; target: number }) {
  const [now, setNow] = useState(startedAt);
  useEffect(() => { const t = setInterval(() => setNow(performance.now()), 250); return () => clearInterval(t); }, []);
  const ms = now - startedAt;
  useEffect(() => {
    // The tab strip is all a founder sees of this page while they work in their app.
    const before = document.title;
    return () => { document.title = before; };
  }, []);
  useEffect(() => { document.title = `● ${clock(ms)} Recording`; }, [ms]);
  return <p className="flex items-baseline gap-2"><span className="font-mono text-2xl font-semibold tabular-nums">{clock(ms)}</span>
    <span className="text-sm text-muted">of about {clock(target * 1000)}</span>{ms > target * 1500 && <span className="text-sm text-warn">Running long</span>}</p>;
}

/** Cues for the founder. Shown on the page and, when open, in the cue window; never part of the recording itself. */
export function CuePanel({ state, scene, onStep, onStop, onCancel }: { state: Live; scene: SceneView; onStep: (by: 1 | -1) => void; onStop: () => void; onCancel: () => void }) {
  const step = state.phase === "recording" ? state.step : 0, last = step === scene.steps.length - 1, recording = state.phase === "recording";
  const keys = (e: KeyboardEvent) => {
    if (!recording || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); onStep(1); }
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); onStep(-1); }
  };
  return (
    <div onKeyDown={keys} className="flex flex-col gap-4">
      <div className="flex min-h-10 items-center justify-between gap-3">
        {state.phase === "countdown" && <p role="status" className="text-lg font-semibold">Recording starts in <span className="font-mono text-2xl">{Math.max(1, state.left)}</span></p>}
        {recording && <Elapsed startedAt={state.startedAt} target={scene.targetSeconds} />}
        {state.phase === "finishing" && <p role="status" className="text-lg font-semibold">Finishing your take</p>}
        {recording && <span className="inline-flex items-center gap-2 text-sm font-semibold text-bad"><span aria-hidden className="size-2.5 rounded-full bg-bad motion-safe:animate-pulse" />Recording</span>}
      </div>
      {recording && state.paused && <p role="alert" className="text-warn">Your browser isn't sending a picture right now. Make sure the window you shared is open and not minimized.</p>}
      <section aria-label="Current step" aria-live="polite">
        <p className="text-sm text-muted">Step {step + 1} of {scene.steps.length}</p>
        <p className="mt-1 text-xl font-semibold">{scene.steps[step]}</p>
        {!last && <p className="mt-2 text-sm text-muted">Next: {scene.steps[step + 1]}</p>}
      </section>
      {scene.narration.trim() && <section><p className="text-sm text-muted">What the voice will say (no need to read it aloud)</p><p className="mt-1 max-h-40 overflow-y-auto">{scene.narration}</p></section>}
      <div className="flex flex-wrap gap-2">
        {recording && <>
          <Button autoFocus aria-disabled={last} onClick={() => onStep(1)} className={last ? "opacity-55" : ""}>Next step</Button>
          <Button variant="secondary" aria-disabled={step === 0} onClick={() => onStep(-1)} className={step === 0 ? "opacity-55" : ""}>Back</Button>
          <Button variant="danger" onClick={onStop}>Stop recording</Button>
        </>}
        {state.phase === "countdown" && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
      </div>
      {recording && <p className="text-sm text-muted">Arrow keys change steps while this panel is selected.</p>}
    </div>
  );
}
