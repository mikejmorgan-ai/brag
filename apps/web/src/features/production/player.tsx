"use client";
import { useRef } from "react";
import type { Cue } from "./data";
import { clock } from "./framing";

/** The finished video with its captions listed beside it. Selecting a line plays from there. */
export function Player({ video, poster, cues, label }: { video: string; poster: string | null; cues: Cue[]; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  return (
    <div className={cues.length ? "grid gap-6 lg:grid-cols-[1.9fr_1fr]" : ""}>
      <video ref={ref} controls playsInline preload="metadata" poster={poster ? `/api/artifacts/${poster}` : undefined} src={`/api/artifacts/${video}`} aria-label={label} className="aspect-video w-full rounded-xl border border-line bg-black" />
      {cues.length > 0 && <section aria-labelledby="captions-h" className="flex min-h-0 flex-col lg:relative">
        <h3 id="captions-h" className="mb-2 font-semibold">Captions</h3>
        <ol className="max-h-72 space-y-0.5 overflow-y-auto pr-1 lg:absolute lg:inset-x-0 lg:bottom-0 lg:top-8 lg:max-h-none">{cues.map((c, i) => <li key={i}><button type="button" onClick={() => { const v = ref.current; if (v) { v.currentTime = c.startMs / 1000 + 0.01; void v.play().catch(() => {}); } }} className="grid w-full grid-cols-[3.75rem_1fr] rounded-md px-2 py-1.5 text-left hover:bg-raised"><span className="timecode pt-0.5 text-muted">{clock(c.startMs)}</span><span>{c.text}</span></button></li>)}</ol>
      </section>}
    </div>
  );
}
