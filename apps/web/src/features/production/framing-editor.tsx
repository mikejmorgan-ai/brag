"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type PointerEvent as Press } from "react";
import type { FocusRegion, SceneFraming } from "@brag/contracts";
import { Button } from "@/components/ui";
import { saveFraming } from "./actions";
import { clock, dragArea, fitArea, MIN_FOCUS_MS, MIN_KEEP_MS } from "./framing";

const pct = (v: number) => Math.round(v * 100);
type Side = "x" | "y" | "width" | "height";
const SIDES: [Side, string][] = [["x", "Left"], ["y", "Top"], ["width", "Width"], ["height", "Height"]];

/** Trims a recording and marks the parts to zoom in on. Everything a mouse can do here also has a number field. */
export function FramingEditor({ runId, artifactId, durationMs, saved, title }: { runId: string; artifactId: string; durationMs: number; saved: SceneFraming; title: string }) {
  const router = useRouter(), video = useRef<HTMLVideoElement>(null), stage = useRef<HTMLDivElement>(null);
  const [f, setF] = useState(saved), [now, setNow] = useState(saved.trimStartMs), [playing, setPlaying] = useState(false);
  const [on, setOn] = useState<number | null>(null), [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [pending, start] = useTransition(), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [src, setSrc] = useState(`/api/artifacts/${artifactId}`);
  const end = f.trimEndMs ?? durationMs, dirty = JSON.stringify(f) !== JSON.stringify(saved);
  const change = (next: SceneFraming) => { setF(next); setNote(null); };
  const area = on === null ? null : f.focus[on] ?? null;
  const setArea = (patch: Partial<FocusRegion>) => { if (on !== null) change({ ...f, focus: f.focus.map((a, i) => (i === on ? fitArea({ ...a, ...patch }) : a)) }); };

  // The browser reports time a few times a second; follow each painted frame while playing so areas appear on time.
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const tick = () => { const v = video.current; if (v) { setNow(v.currentTime * 1000); if (v.currentTime * 1000 >= end) v.pause(); } id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, end]);
  const seek = (ms: number) => { const t = Math.min(durationMs - 30, Math.max(0, ms)); setNow(t); if (video.current) video.current.currentTime = t / 1000; };
  const at = (e: Press) => { const r = stage.current!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
  const seconds = (id: string, label: string, value: number, set: (ms: number) => void) => (
    <label htmlFor={id} className="block text-sm"><span className="mb-1 block text-muted">{label}</span>
      <input id={id} type="number" min={0} max={durationMs / 1000} step={0.1} value={Number((value / 1000).toFixed(2))} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) set(Math.round(Math.min(durationMs, Math.max(0, n * 1000)))); }} className="field timecode w-28" /></label>);
  const bar = (a: number, b: number) => ({ left: `${(a / durationMs) * 100}%`, width: `${((b - a) / durationMs) * 100}%` });

  return (
    <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
      <div>
        <div ref={stage} className={`relative aspect-video touch-none overflow-hidden rounded-lg bg-black ${area ? "cursor-crosshair" : ""}`}
          onPointerDown={(e) => { if (!area || e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); video.current?.pause(); setDrag(at(e)); }}
          onPointerMove={(e) => { if (drag) { const p = at(e); if (Math.hypot(p.x - drag.x, p.y - drag.y) > 0.015) setArea(dragArea(drag, p)); } }}
          onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
          <video ref={video} src={src} muted playsInline preload="auto" aria-label={`Recording of ${title}`} className="size-full" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
            onLoadedMetadata={(e) => { e.currentTarget.currentTime = now / 1000; }}
            // Private links last two minutes. A failed read gets a fresh one and keeps the place.
            onError={() => setSrc((s) => (s.includes("again=3") ? s : `/api/artifacts/${artifactId}?again=${Number(/\d+$/.exec(s.split("?")[1] ?? "")?.[0] ?? 0) + 1}`))} />
          {f.focus.map((a, i) => (i === on || (now >= a.startMs && now <= a.endMs)) && <div key={i} aria-hidden className={`pointer-events-none absolute rounded-md border-2 ${i === on ? "border-white shadow-[0_0_0_9999px_rgba(0,0,0,.4)]" : "border-accent"}`} style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.width * 100}%`, height: `${a.height * 100}%` }} />)}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <Button variant="secondary" className="w-20" onClick={() => { const v = video.current; if (!v) return; if (playing) v.pause(); else { if (now >= end - 50 || now < f.trimStartMs) seek(f.trimStartMs); void v.play().catch(() => setNote({ ok: false, text: "The recording couldn't be played. Reload the page." })); } }}>{playing ? "Pause" : "Play"}</Button>
          <div className="relative flex-1 pb-3">
            <input type="range" min={0} max={durationMs} step={33} value={now} onChange={(e) => { video.current?.pause(); seek(Number(e.target.value)); }} aria-label="Position in the recording" aria-valuetext={clock(now)} className="block w-full accent-[var(--color-accent)]" />
            <div aria-hidden className="absolute inset-x-0 bottom-0 h-1.5 rounded bg-line"><span className="absolute inset-y-0 rounded bg-line-strong" style={bar(f.trimStartMs, end)} />{f.focus.map((a, i) => <span key={i} className={`absolute inset-y-0 rounded ${i === on ? "bg-white" : "bg-accent"}`} style={bar(a.startMs, Math.min(a.endMs, durationMs))} />)}</div>
          </div>
          <span className="timecode shrink-0 whitespace-nowrap text-muted">{clock(now)} / {clock(durationMs)}</span>
        </div>
      </div>
      <div className="space-y-6">
        <fieldset><legend className="mb-2 font-semibold">Trim</legend>
          <div className="flex flex-wrap items-end gap-3">{seconds(`${runId}-in`, "Start, seconds", f.trimStartMs, (v) => change({ ...f, trimStartMs: Math.min(v, end - MIN_KEEP_MS) }))}{seconds(`${runId}-out`, "End, seconds", end, (v) => change({ ...f, trimEndMs: v >= durationMs ? null : Math.max(v, f.trimStartMs + MIN_KEEP_MS) }))}</div>
          <div className="mt-3 flex flex-wrap gap-2"><Button variant="secondary" disabled={now > end - MIN_KEEP_MS} onClick={() => change({ ...f, trimStartMs: Math.round(now) })}>Start here</Button><Button variant="secondary" disabled={now < f.trimStartMs + MIN_KEEP_MS} onClick={() => change({ ...f, trimEndMs: Math.round(now) })}>End here</Button>
            {(f.trimStartMs > 0 || f.trimEndMs !== null) && <Button variant="quiet" onClick={() => change({ ...f, trimStartMs: 0, trimEndMs: null })}>Use it all</Button>}</div>
        </fieldset>
        <fieldset><legend className="font-semibold">Focus areas</legend>
          <p className="mb-3 mt-1 text-sm text-muted">{area ? "Drag on the picture to mark what matters, or type the numbers." : "Zoom in where viewers should look. With none, the whole screen stays in view."}</p>
          {f.focus.length > 0 && <ul className="mb-3 space-y-1.5">{f.focus.map((a, i) => <li key={i}><button type="button" aria-pressed={i === on} onClick={() => { setOn(i === on ? null : i); if (i !== on) { video.current?.pause(); seek(a.startMs + 50); } }} className={`flex min-h-10 w-full items-center justify-between rounded-lg border px-3 ${i === on ? "border-white bg-raised" : "border-line hover:bg-raised"}`}><span>Area {i + 1}</span><span className="timecode text-muted">{clock(a.startMs)} to {clock(a.endMs)}</span></button></li>)}</ul>}
          {area && on !== null && <div className="mb-3 space-y-3 rounded-lg border border-line p-4">
            <div className="flex flex-wrap gap-3">{seconds(`${runId}-a`, "From, seconds", area.startMs, (v) => setArea({ startMs: Math.min(v, durationMs - MIN_FOCUS_MS), endMs: Math.max(area.endMs, Math.min(durationMs, v + MIN_FOCUS_MS)) }))}{seconds(`${runId}-b`, "Until, seconds", area.endMs, (v) => setArea({ endMs: Math.max(v, area.startMs + MIN_FOCUS_MS) }))}</div>
            <div className="grid grid-cols-4 gap-2">{SIDES.map(([k, l]) => <label key={k} htmlFor={`${runId}-${k}`} className="block text-sm"><span className="mb-1 block text-muted">{l} %</span><input id={`${runId}-${k}`} type="number" min={k === "width" || k === "height" ? 20 : 0} max={100} value={pct(area[k])} onChange={(e) => setArea({ [k]: Number(e.target.value) / 100 })} className="field timecode px-2" /></label>)}</div>
            <label className="flex min-h-10 items-center gap-3"><input type="checkbox" className="size-5 accent-[var(--color-accent)]" checked={area.highlight} onChange={(e) => setArea({ highlight: e.target.checked })} />Outline this area</label>
            <Button variant="quiet" onClick={() => { change({ ...f, focus: f.focus.filter((_, i) => i !== on) }); setOn(null); }}>Remove area</Button>
          </div>}
          <Button variant="secondary" disabled={f.focus.length >= 12} onClick={() => { video.current?.pause(); const startMs = Math.round(Math.min(now, durationMs - 1000)); change({ ...f, focus: [...f.focus, { startMs, endMs: Math.min(durationMs, startMs + 3000), x: 0.25, y: 0.25, width: 0.5, height: 0.5, highlight: false }] }); setOn(f.focus.length); }}>Add a focus area here</Button>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Button variant={dirty ? "primary" : "secondary"} disabled={!dirty || pending} onClick={() => start(async () => { const r = await saveFraming(runId, f); setNote(r.ok ? { ok: true, text: "Saved" } : { ok: false, text: r.error }); if (r.ok) router.refresh(); })}>{pending ? "Saving…" : "Save framing"}</Button>
          {note ? <p role={note.ok ? "status" : "alert"} className={note.ok ? "text-ok" : "text-bad"}>{note.text}</p> : dirty && <p className="text-sm text-muted">Not saved yet</p>}
        </div>
      </div>
    </div>
  );
}
