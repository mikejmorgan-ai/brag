"use client";
import { useEffect, useRef, useState, useTransition, type PointerEvent } from "react";
import { Pause, Play, Trash2 } from "lucide-react";
import type { FocusRegion, SceneFraming } from "@brag/contracts";
import { Button, Notice } from "@/components/ui";
import { saveFraming } from "./actions.ts";
import { checkFraming, fit, focusAt, freeSpan, fromDrag, MAX_FOCUS, MIN_SIZE, trimEnd, view, type Point } from "./framing.ts";
import { clock } from "./media.ts";
import { useFreshVideo } from "./use-fresh-video.ts";
import { useLeaveGuard } from "./use-leave-guard.ts";

const BLANK: SceneFraming = { trimStartMs: 0, trimEndMs: null, focus: [] };
const pct = (v: number) => `${v * 100}%`;
const boxStyle = (r: Pick<FocusRegion, "x" | "y" | "width" | "height">) => ({ left: pct(r.x), top: pct(r.y), width: pct(r.width), height: pct(r.height) });
type Drag = { kind: "draw"; from: Point; to: Point } | { kind: "move" | "size"; index: number; from: Point; start: FocusRegion };

/** Keeps what was typed until it's a number, so clearing a field doesn't snap back to zero. */
function NumberField({ label, value, onChange, step, min, max, unit, disabled }: { label: string; value: number; onChange: (v: number) => void; step: number; min: number; max: number; unit: string; disabled: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  return <label className="block text-sm"><span className="mb-1 block text-muted">{label}<span className="sr-only"> in {unit === "s" ? "seconds" : "percent"}</span></span>
    <span className="flex items-center gap-1.5"><input type="number" inputMode="decimal" className="field !px-2 !py-1.5" step={step} min={min} max={max} disabled={disabled} value={draft ?? String(value)}
      onChange={(e) => { setDraft(e.target.value); const n = e.target.valueAsNumber; if (Number.isFinite(n)) onChange(n); }} onBlur={() => setDraft(null)} /><span aria-hidden className="text-muted">{unit}</span></span></label>;
}

/** Trim and focus areas for one take. Saved beside the footage and never applied to it. */
export function FramingEditor({ runId, src, durationMs, saved, canEdit }: { runId: string; src: string; durationMs: number; saved: SceneFraming | null; canEdit: boolean }) {
  const [base, setBase] = useState(saved ?? BLANK), [f, setF] = useState(base);
  const { ref: video, onError, lost, seekTo } = useFreshVideo();
  const stage = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(0), [playing, setPlaying] = useState(false), [preview, setPreview] = useState(false);
  const [selected, setSelected] = useState<number | null>(null), [drag, setDrag] = useState<Drag | null>(null), [hint, setHint] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null), [saving, startSaving] = useTransition();
  const dirty = JSON.stringify(f) !== JSON.stringify(base), problems = checkFraming(f, durationMs), end = trimEnd(f, durationMs);
  useLeaveGuard(dirty, "Your framing changes aren't saved. Leave and lose them?");

  const change = (next: SceneFraming) => { setF(next); setResult(null); setHint(""); };
  const patch = (i: number, over: Partial<FocusRegion>) => change({ ...f, focus: f.focus.map((r, j) => (j === i ? { ...r, ...over } : r)) });
  const seek = (ms: number) => { const t = Math.max(0, Math.min(durationMs, ms)); seekTo(t); setNow(t); };

  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const tick = () => {
      const v = video.current;
      if (v) { const ms = v.currentTime * 1000; setNow(ms); if (preview && ms >= end) { v.pause(); setPreview(false); return; } }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, preview, end, video]);
  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) void v.play().catch(() => {}); else v.pause(); };
  const startPreview = () => { setPreview(true); seek(f.trimStartMs); void video.current?.play().catch(() => setPreview(false)); };

  const add = (rect: Pick<FocusRegion, "x" | "y" | "width" | "height">) => {
    if (f.focus.length >= MAX_FOCUS) return setHint(`Each scene can have up to ${MAX_FOCUS} focus areas.`);
    const span = freeSpan(f, now, durationMs);
    if (!span) return setHint("There's no room for a new area at this moment. Move to another time, or shorten the area that's here.");
    change({ ...f, focus: [...f.focus, { ...rect, ...span, highlight: false }] });
    setSelected(f.focus.length);
  };
  const point = (e: PointerEvent): Point => { const b = stage.current!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) }; };
  const down = (e: PointerEvent, index?: number, kind: "move" | "size" = "move") => {
    if (!canEdit || preview || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); video.current?.pause();
    stage.current!.setPointerCapture(e.pointerId);
    const from = point(e);
    if (index === undefined) setDrag({ kind: "draw", from, to: from }); else { setSelected(index); setDrag({ kind, index, from, start: f.focus[index]! }); }
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const p = point(e);
    if (drag.kind === "draw") return setDrag({ ...drag, to: p });
    const dx = p.x - drag.from.x, dy = p.y - drag.from.y, s = drag.start;
    patch(drag.index, drag.kind === "move" ? fit({ ...s, x: s.x + dx, y: s.y + dy })
      : { width: Math.min(1 - s.x, Math.max(MIN_SIZE, s.width + dx)), height: Math.min(1 - s.y, Math.max(MIN_SIZE, s.height + dy)) });
  };
  const up = () => {
    // A plain click isn't a drawing.
    if (drag?.kind === "draw" && Math.hypot(drag.to.x - drag.from.x, drag.to.y - drag.from.y) > 0.02) add(fromDrag(drag.from, drag.to));
    setDrag(null);
  };
  const save = () => startSaving(async () => {
    const r = await saveFraming(runId, f);
    setResult({ ok: r.ok, text: r.ok ? "Framing saved" : r.error });
    if (r.ok) setBase(f);
  });

  const active = focusAt(f, now), shot = view(preview ? active : null);
  const visible = f.focus.map((r, i) => ({ r, i })).filter(({ r, i }) => i === selected || r === active);
  const drawing = drag?.kind === "draw" ? fromDrag(drag.from, drag.to) : null;
  const at = (ms: number) => pct(Math.min(1, Math.max(0, ms / durationMs)));
  return (
    <div>
      {lost && <p role="alert" className="mb-2 text-bad">This take couldn't be loaded. Reload the page to try again.</p>}
      <div ref={stage} data-testid="stage" onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}
        className={`relative aspect-video w-full select-none overflow-hidden rounded-lg bg-black ${canEdit && !preview ? "cursor-crosshair touch-none" : ""}`}>
        <div data-testid="picture" className="absolute inset-0 origin-top-left transition-transform duration-500" style={{ transform: `scale(${shot.scale}) translate(${-shot.x * 100}%, ${-shot.y * 100}%)` }}>
          <video ref={video} src={src} muted playsInline preload="auto" onError={onError} aria-label="Current take" className="size-full"
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setPreview(false); }} onSeeked={(e) => setNow(e.currentTarget.currentTime * 1000)} />
          {preview && active?.highlight && <div className="absolute rounded border-2 border-accent" style={boxStyle(active)} />}
        </div>
        {!preview && visible.map(({ r, i }) => (
          <div key={i} data-testid={`area-${i + 1}`} onPointerDown={(e) => down(e, i)} style={boxStyle(r)} className={`absolute border-2 ${i === selected ? "border-accent bg-accent/10" : "border-white/80"} ${canEdit ? "cursor-move" : ""}`}>
            <span className="absolute left-0 top-0 bg-black/80 px-1.5 text-sm font-semibold">{i + 1}</span>
            {canEdit && <span aria-hidden onPointerDown={(e) => down(e, i, "size")} className="absolute bottom-0 right-0 size-5 cursor-nwse-resize bg-accent" />}
          </div>
        ))}
        {drawing && <div className="absolute border-2 border-dashed border-accent bg-accent/10" style={boxStyle(drawing)} />}
      </div>

      <div className="mt-3 flex items-center gap-3">
        <Button variant="secondary" className="!px-3" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>{playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}</Button>
        <div className="relative flex-1">
          <input type="range" aria-label="Position in the take" aria-valuetext={clock(now)} min={0} max={durationMs} step={100} value={Math.round(now)} onChange={(e) => { setPreview(false); seek(Number(e.target.value)); }} className="block w-full accent-accent" />
          <div aria-hidden className="relative mx-2 mt-1 h-2 rounded bg-line">
            <div className="absolute inset-y-0 rounded bg-line-strong" style={{ left: at(f.trimStartMs), right: pct(1 - Math.min(1, end / durationMs)) }} />
            {f.focus.map((r, i) => <div key={i} className={`absolute inset-y-0 rounded ${i === selected ? "bg-white" : "bg-accent"}`} style={{ left: at(r.startMs), width: at(r.endMs - r.startMs) }} />)}
          </div>
        </div>
        <span className="timecode text-muted">{clock(now)} / {clock(durationMs)}</span>
      </div>

      <h3 className="mt-6 font-semibold">Framing</h3>
      <p className="mt-1 text-sm text-muted">Trim the ends, and drag on the picture to mark what the video should zoom in on. You never need to record again to change this.</p>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="w-32"><NumberField label="Start at" unit="s" step={0.1} min={0} max={durationMs / 1000} disabled={!canEdit} value={f.trimStartMs / 1000} onChange={(v) => change({ ...f, trimStartMs: Math.round(v * 1000) })} /></div>
        <div className="w-32"><NumberField label="End at" unit="s" step={0.1} min={0} max={durationMs / 1000} disabled={!canEdit} value={end / 1000} onChange={(v) => { const ms = Math.round(v * 1000); change({ ...f, trimEndMs: ms === durationMs ? null : ms }); }} /></div>
        {canEdit && <><Button variant="secondary" onClick={() => change({ ...f, trimStartMs: Math.round(now) })}>Start here</Button><Button variant="secondary" onClick={() => change({ ...f, trimEndMs: Math.round(now) >= durationMs ? null : Math.max(1, Math.round(now)) })}>End here</Button></>}
      </div>
      {problems.filter((p) => p.area === null).map((p) => <p key={p.message} role="alert" className="mt-2 text-sm text-bad">{p.message}</p>)}

      <ul className="mt-5 space-y-3" aria-label="Focus areas">
        {f.focus.map((r, i) => (
          <li key={i} className={`rounded-lg border p-4 ${i === selected ? "border-accent" : "border-line"}`} onFocus={() => setSelected(i)}>
            <fieldset disabled={!canEdit}>
              <legend className="sr-only">Focus area {i + 1}</legend>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">Focus area {i + 1}</span>
                <div className="flex gap-2"><Button variant="quiet" onClick={() => { setSelected(i); setPreview(false); seek(r.startMs); }}>Show</Button>
                  <Button variant="quiet" aria-label={`Remove focus area ${i + 1}`} onClick={() => { change({ ...f, focus: f.focus.filter((_, j) => j !== i) }); setSelected(null); }}><Trash2 size={17} aria-hidden /></Button></div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                <NumberField label="From" unit="s" step={0.1} min={0} max={durationMs / 1000} disabled={!canEdit} value={r.startMs / 1000} onChange={(v) => patch(i, { startMs: Math.round(v * 1000) })} />
                <NumberField label="To" unit="s" step={0.1} min={0} max={durationMs / 1000} disabled={!canEdit} value={r.endMs / 1000} onChange={(v) => patch(i, { endMs: Math.round(v * 1000) })} />
                {(["x", "y", "width", "height"] as const).map((k) => <NumberField key={k} label={{ x: "Left", y: "Top", width: "Width", height: "Height" }[k]} unit="%" step={1} min={k === "x" || k === "y" ? 0 : MIN_SIZE * 100} max={100} disabled={!canEdit}
                  value={Math.round(r[k] * 1000) / 10} onChange={(v) => patch(i, { [k]: v / 100 })} />)}
              </div>
              <label className="mt-3 flex min-h-8 items-center gap-2"><input type="checkbox" className="size-4 accent-accent" checked={r.highlight} onChange={(e) => patch(i, { highlight: e.target.checked })} />Outline this area</label>
              {problems.filter((p) => p.area === i).map((p) => <p key={p.message} role="alert" className="mt-2 text-sm text-bad">{p.message}</p>)}
            </fieldset>
          </li>
        ))}
      </ul>
      {hint && <p role="status" className="mt-3 text-warn">{hint}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {canEdit && <Button variant="secondary" onClick={() => add({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 })}>Add focus area</Button>}
        <Button variant="secondary" disabled={problems.length > 0} onClick={() => { if (preview) { video.current?.pause(); setPreview(false); } else startPreview(); }}>{preview ? "Stop preview" : "Preview framing"}</Button>
        {canEdit && <Button disabled={!dirty || saving || problems.length > 0} onClick={save}>{saving ? "Saving…" : "Save framing"}</Button>}
        {result?.ok && <p role="status" className="text-ok">{result.text}</p>}
      </div>
      <p className="mt-2 text-sm text-muted">The preview shows what stays in view. The finished video may move between areas more smoothly.</p>
      {result && !result.ok && <div className="mt-3"><Notice tone="error" title={result.text} /></div>}
    </div>
  );
}
