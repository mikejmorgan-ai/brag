"use client";
import { useState } from "react";
import type { SceneFraming } from "@brag/contracts";
import { Button, StaleBadge } from "@/components/ui";
import type { TakeView } from "./data.ts";
import { FramingEditor } from "./framing-editor.tsx";
import { clock } from "./media.ts";
import { useFreshVideo, videoUrl } from "./use-fresh-video.ts";

function Player({ take }: { take: TakeView }) {
  const { ref, onError, lost } = useFreshVideo();
  return <>{lost && <p role="alert" className="mb-2 text-bad">This take couldn't be loaded. Reload the page to try again.</p>}
    <video ref={ref} src={videoUrl(take.artifactId!)} controls muted playsInline preload="metadata" onError={onError} aria-label={`Take ${take.number}`} className="aspect-video w-full rounded-lg bg-black" /></>;
}
const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

export function Takes({ takes, framing, canEdit }: { takes: TakeView[]; framing: SceneFraming | null; canEdit: boolean }) {
  const current = takes.find((t) => t.current);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      {current?.artifactId && <section aria-labelledby="take-title" className="panel p-6">
        <h2 id="take-title" className="text-xl font-semibold">Current take</h2>
        <p className="mb-4 mt-1 text-muted">Take {current.number}, {clock(current.durationMs)} long. {current.source && `Recorded at ${current.source.width} × ${current.source.height}. `}{current.source?.hadAudio && "Its sound was removed. "}{current.auto ? "Brag performed the steps and saw the result you expected. Watch it once." : "Brag checked the file, not what your app did, so watch it once."}</p>
        {current.blankSpans.length > 0 && <p role="status" className="mb-4 text-warn">Part of this take is blank: {current.blankSpans.map((s) => `${clock(s.startMs)} to ${clock(s.endMs)}`).join(", ")}. Trim it out or record again.</p>}
        <FramingEditor key={current.runId} runId={current.runId} src={videoUrl(current.artifactId)} durationMs={current.durationMs} saved={framing} canEdit={canEdit} />
      </section>}
      {takes.length > 0 && <section aria-labelledby="history-title" className="panel p-6">
        <h2 id="history-title" className="text-xl font-semibold">Take history</h2>
        <p className="mt-1 text-muted">The newest take that matches your script is the one used.</p>
        <ul className="mt-4 divide-y divide-line">
          {takes.map((t) => <li key={t.runId} className="py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="font-semibold">Take {t.number}</span>
              <time className="text-sm text-muted" dateTime={t.finishedAt} suppressHydrationWarning>{when.format(new Date(t.finishedAt))}</time>
              {t.artifactId && <span className="timecode text-muted">{clock(t.durationMs)}</span>}
              {t.current ? <span className="text-sm text-ok">In use</span> : t.outcome === "failed" ? <span className="text-sm text-bad">Didn't pass</span> : t.matchesScript ? <span className="text-sm text-muted">Replaced</span> : <StaleBadge />}
              {t.artifactId && !t.current && <Button variant="secondary" className="ml-auto" aria-expanded={open === t.runId} onClick={() => setOpen(open === t.runId ? null : t.runId)}>{open === t.runId ? "Hide" : "Play"}<span className="sr-only"> take {t.number}</span></Button>}
            </div>
            {t.problem && <p className="mt-1 text-sm text-muted">{t.problem}</p>}
            {open === t.runId && <div className="mt-3"><Player take={t} /></div>}
          </li>)}
        </ul>
      </section>}
    </>
  );
}
