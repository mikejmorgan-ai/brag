"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { FUNDING_STAGES } from "@brag/contracts";
import { startJob, submitForFunding } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { StartJobButton } from "@/components/start-job-button";
import { Button, buttonClass, describedBy, Field } from "@/components/ui";
import { saveSceneVoice, saveVoice } from "./actions";
import type { Catalog } from "./data";
import { clock, type Missing } from "./state";

export function VoicePicker({ projectId, saved, catalog, narrated, busy }: { projectId: string; saved: string; catalog: Catalog; narrated: number; busy: boolean }) {
  const known = catalog.voices.some((v) => v.id === saved);
  const [voice, setVoice] = useState(known ? saved : catalog.voices[0]!.id);
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const router = useRouter();
  const preview = catalog.previews[voice], name = catalog.voices.find((v) => v.id === voice)?.name ?? "";
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div>
        <Field id="voice" label="Voice" hint={saved && !known ? "The voice saved for this project isn't in the list any more. Choose another." : `${catalog.voices.length} voices from your provider account`}>
          <select id="voice" className="field" value={voice} aria-describedby="voice-hint" onChange={(e) => { setVoice(e.target.value); setNote(null); }}>
            {catalog.voices.map((v) => <option key={v.id} value={v.id}>{v.name}{v.language ? ` (${v.language})` : ""}{v.id === saved ? ", in use" : ""}</option>)}
          </select>
        </Field>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <Button disabled={pending || voice === saved} onClick={() => start(async () => { const r = await saveVoice(projectId, voice); setNote({ ok: r.ok, text: r.ok ? r.message! : r.error }); if (r.ok) router.refresh(); })}>{pending ? "Saving…" : voice === saved ? "In use" : "Use this voice"}</Button>
          {note && <p role={note.ok ? "status" : "alert"} className={note.ok ? "text-ok" : "text-bad"}>{note.text}</p>}
        </div>
        {voice !== saved && narrated > 0 && <p className="mt-3 text-sm text-warn">Changing the voice means generating narration again for {narrated} {narrated === 1 ? "scene" : "scenes"}.</p>}
      </div>
      <div>
        <h3 className="mb-1.5 font-semibold">Sample</h3>
        {preview ? <audio key={preview.artifactId} controls preload="none" className="w-full" aria-label={`Sample of ${name}`} src={`/api/artifacts/${preview.artifactId}`} />
          : <><p className="mb-3 text-muted">No sample of {name} yet.</p><StartJobButton key={voice} label="Make a sample" variant="secondary" disabled={busy} projectId={projectId} kind="preview_voice" payload={{ voiceId: voice }} /></>}
      </div>
    </div>
  );
}

export function SceneVoice({ projectId, sceneKey, title, saved, voices }: { projectId: string; sceneKey: string; title: string; saved: string; voices: { id: string; name: string }[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <select className="field w-auto max-w-full" aria-label={`Voice for ${title}`} value={voices.some((v) => v.id === saved) ? saved : ""} disabled={pending}
        onChange={(e) => { const voice = e.target.value; setError(null); start(async () => { const r = await saveSceneVoice(projectId, sceneKey, voice); if (r.ok) router.refresh(); else setError(r.error); }); }}>
        <option value="">Same voice as the video</option>
        {voices.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
      </select>
      {error && <p role="alert" className="text-bad">{error}</p>}
    </div>
  );
}

/** Starts one saved job per scene, so each can succeed, fail or be canceled by itself. */
export function GenerateAll({ projectId, versionId, voiceId, scenes, label }: { projectId: string; versionId: string; voiceId: string; scenes: string[]; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const keys = useRef(new Map<string, string>());
  return (
    <div>
      <Button disabled={pending} onClick={() => start(async () => {
        setError(null);
        for (const [i, sceneKey] of scenes.entries()) {
          const id = `${sceneKey}:${voiceId}`, idempotencyKey = keys.current.get(id) ?? crypto.randomUUID();
          keys.current.set(id, idempotencyKey);
          const r = await startJob({ projectId, kind: "synthesize_voice", payload: { voiceId }, storyboardVersionId: versionId, sceneKey, idempotencyKey });
          if (!r.ok) { setError(`Started ${i} of ${scenes.length}. ${r.error}`); break; }
          keys.current.delete(id);
        }
        router.refresh();
      })}>{pending ? "Starting…" : label}</Button>
      {error && <p role="alert" className="mt-2 max-w-md text-sm text-bad">{error}</p>}
    </div>
  );
}

const HREF = { capture: "/capture", voiceover: "/voiceover", storyboard: "/storyboard", project: "" } as const;
type Plan = { missing: Missing[]; length: string | null };
export function RenderControls({ projectId, versionId, voiced, silent, unavailable, active, again, hasNarration }: { projectId: string; versionId: string; voiced: Plan; silent: Plan; unavailable: string | null; active: boolean; again: boolean; hasNarration: boolean }) {
  const [quiet, setQuiet] = useState(false), [music, setMusic] = useState(true);
  const { missing, length } = quiet ? silent : voiced;
  const options = [[false, "With narration", "The voice you chose, with captions where the provider sent word timings."], [true, "Without a voice", "Footage, labels and your brand only. No narration or captions."]] as const;
  return (
    <div>
      {hasNarration && <fieldset><legend className="mb-2 font-semibold">Sound</legend><div className="grid gap-3 sm:grid-cols-2">{options.map(([v, label, hint]) => (
        <label key={label} className={`flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 ${quiet === v ? "border-accent bg-raised" : "border-line-strong"}`}>
          <input type="radio" name="sound" className="mt-1.5 accent-accent" checked={quiet === v} onChange={() => setQuiet(v)} /><span><span className="block font-semibold">{label}</span><span className="text-sm text-muted">{hint}</span></span>
        </label>))}</div></fieldset>}
      <label className="mt-4 flex cursor-pointer items-start gap-3"><input type="checkbox" className="mt-1.5 accent-accent" checked={music} onChange={(e) => setMusic(e.target.checked)} /><span><span className="block font-semibold">Background music</span><span className="text-sm text-muted">An upbeat track made by Brag, turned down while the voice speaks.</span></span></label>
      {missing.length > 0 && <div className="mt-6"><h3 className="font-semibold">Before you can render</h3>
        <ul className="mt-2 space-y-3">{missing.map((m) => <li key={m.text} className="border-l-2 border-warn/60 pl-4"><p>{m.text}</p>
          <p className="mt-1 flex flex-wrap gap-x-5">{m.fix.map((f) => <Link key={f.at} href={`/projects/${projectId}${HREF[f.at]}`} className="py-1 text-[#9dbbff] underline underline-offset-4 hover:text-white">{f.label}</Link>)}</p></li>)}</ul></div>}
      {unavailable && <p className="mt-6 text-warn">{unavailable}</p>}
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <StartJobButton key={`${quiet}-${music}`} label={again ? "Render a new version" : "Render video"} disabled={active || !!unavailable || missing.length > 0} projectId={projectId} kind="render_video" payload={{ silent: quiet, music }} storyboardVersionId={versionId} />
        {length && <p className="text-muted">{active ? "A render is already in progress." : `About ${length} long, 1920 × 1080.`}</p>}
      </div>
    </div>
  );
}

export function Player({ video, poster, label, scenes }: { video: string; poster: string | null; label: string; scenes: { title: string; startMs: number }[] }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  return (
    <div>
      <video ref={ref} controls preload="metadata" playsInline aria-label={label} className="aspect-video w-full rounded-xl border border-line bg-black" src={`/api/artifacts/${video}`} poster={poster ? `/api/artifacts/${poster}` : undefined} onError={() => setFailed(true)} onLoadedMetadata={() => setFailed(false)} />
      {failed && <p role="alert" className="mt-3 text-bad">The video couldn&apos;t be played. Reload the page to try again, or download it.</p>}
      {scenes.length > 0 && <ol aria-label="Jump to a scene" className="mt-3 flex flex-wrap gap-2">{scenes.map((s) => <li key={s.startMs}><button type="button" className={`${buttonClass("quiet")} !px-3 text-left font-normal`} onClick={() => { const v = ref.current; if (v) { v.currentTime = s.startMs / 1000; void v.play().catch(() => undefined); } }}><span className="timecode text-muted">{clock(s.startMs)}</span>{s.title}</button></li>)}</ol>}
    </div>
  );
}

export function FundingForm({ renderId, version, website, email }: { renderId: string; version: number; website: string; email: string }) {
  return (
    <ActionForm action={submitForFunding} submit="Submit for review">
      {(e) => {
        const input = (id: string, label: string, value = "", type = "text", autoComplete?: string) => <Field id={id} label={label} error={e[id]}><input id={id} name={id} type={type} autoComplete={autoComplete} defaultValue={value} className="field" aria-invalid={!!e[id]} aria-describedby={describedBy(id, null, e[id])} /></Field>;
        return (
          <div className="space-y-5">
            <input type="hidden" name="renderId" value={renderId} />
            <div className="grid gap-5 sm:grid-cols-2">
              {input("companyName", "Company", "", "text", "organization")}{input("website", "Website", website, "url", "url")}
              {input("contactName", "Your name", "", "text", "name")}{input("contactEmail", "Your email", email, "email", "email")}
              <Field id="stage" label="Stage" error={e.stage}><select id="stage" name="stage" className="field" aria-invalid={!!e.stage} aria-describedby={describedBy("stage", null, e.stage)}>{Object.entries(FUNDING_STAGES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            </div>
            <Field id="note" label="Anything else we should know?" hint="Optional, up to 2,000 characters" error={e.note}><textarea id="note" name="note" rows={3} maxLength={2000} className="field" aria-describedby={describedBy("note", true, e.note)} /></Field>
            <div><label className="flex items-start gap-3"><input type="checkbox" name="consent" className="mt-1.5 size-4 shrink-0 accent-accent" aria-invalid={!!e.consent} aria-describedby={describedBy("consent", null, e.consent)} />
              <span>AI Venture Holdings may view version {version} of this video and the details above, until I withdraw them.</span></label>
              {e.consent && <p id="consent-error" role="alert" className="mt-1.5 text-sm text-bad">{e.consent}</p>}</div>
          </div>
        );
      }}
    </ActionForm>
  );
}
