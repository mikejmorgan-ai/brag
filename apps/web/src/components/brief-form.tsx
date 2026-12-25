"use client";
import { useState } from "react";
import { CTA_KINDS, DURATION_LIMITS, TONES, TYPE_INFO, VIDEO_TYPES, type CtaKind, type ProjectBrief } from "@brag/contracts";
import { saveProject } from "@/app/actions";
import { Vision } from "@/features/brief/vision";
import { SiteBrand } from "@/features/brands/site-brand";
import type { BrandView } from "@/lib/projects";
import { ActionForm } from "./action-form";
import { Button, Field, describedBy } from "./ui";

const CTA_LABEL: Record<CtaKind, string> = { "": "Nothing set", demo: "Schedule a demo", register: "Register", free: "Sign up for a free account", paid: "Start a paid account", contact: "Contact us" };
const TONE_LABEL: Record<(typeof TONES)[number], string> = { clear: "Clear and calm", confident: "Confident", friendly: "Friendly", technical: "Technical" };
export interface Draft { name: string; brief: Partial<ProjectBrief>; newBrandKit: string | null }
export function BriefForm({ project, brandKits, draft, brand }: { project: { id: string; name: string; brandKitId: string | null; brief: ProjectBrief } | null; brandKits: BrandView[]; draft?: Draft; brand?: BrandView }) {
  const b: Partial<ProjectBrief> | undefined = project?.brief ?? draft?.brief;
  const [spoken, setSpoken] = useState(b?.pronunciations ?? []);
  return (
    <ActionForm action={saveProject.bind(null, project?.id ?? null)} submit={project ? "Save changes" : "Continue"}>
      {(e) => {
        const text = (id: string, label: string, value: string, o: { hint?: string; area?: boolean; type?: string; placeholder?: string } = {}) => {
          const p = { id, name: id, defaultValue: value, className: "field", placeholder: o.placeholder, "aria-invalid": !!e[id], "aria-describedby": describedBy(id, o.hint, e[id]) };
          return <Field id={id} label={label} hint={o.hint} error={e[id]}>{o.area ? <textarea rows={3} {...p} /> : <input type={o.type ?? "text"} {...p} />}</Field>;
        };
        const group = "grid gap-6 border-t border-line py-8 first:border-0 first:pt-0 md:grid-cols-[15rem_1fr] md:gap-10";
        return (
          <div className="max-w-3xl">
            <div className="space-y-6">
              {!project && <fieldset className="space-y-3"><legend className="mb-2 font-semibold">What kind of video?</legend>
                {VIDEO_TYPES.map((t) => <label key={t} className="flex items-start gap-3"><input type="radio" name="videoType" value={t} defaultChecked={t === "feature"} className="mt-1 size-4 shrink-0 accent-[#6ea8fe]" />
                  <span>{TYPE_INFO[t].label}<span className="block text-sm text-muted">{TYPE_INFO[t].hint}</span></span></label>)}
              </fieldset>}
              {text("applicationUrl", "Your app's web address", b?.applicationUrl ?? brand?.website ?? "", { type: "url", placeholder: "app.example.com" })}
              {!project && <SiteBrand brandKits={brandKits} />}
              {text("primaryWorkflow", "What should the video show?", b?.primaryWorkflow ?? "", { area: true, placeholder: "Create an invoice, send it, and see it marked as paid", hint: "One workflow from start to result works best." })}
              {text("audience", "Who is it for?", b?.audience ?? "", { placeholder: "Owners of small service firms", hint: "Brag writes in words they'd use. Say if they're experts or new to this." })}
              <Field id="ctaKind" label="What should viewers do next?" hint="Brag asks after the result, and again at the end." error={e.ctaKind}><select id="ctaKind" name="ctaKind" defaultValue={b?.ctaKind ?? ""} className="field" aria-describedby={describedBy("ctaKind", true, e.ctaKind)}>{CTA_KINDS.map((k) => <option key={k} value={k}>{CTA_LABEL[k]}</option>)}</select></Field>
              {text("callToAction", "Your own wording (optional)", b?.callToAction ?? "", { placeholder: "Book a 20-minute demo" })}
              {text("ctaUrl", "Link for it (optional)", b?.ctaUrl ?? "", { placeholder: "example.com/demo", hint: "Shown on screen. Uses your app's address if left blank." })}
              <Vision vision={b?.vision ?? ""} surpriseMe={b?.surpriseMe ?? false} error={e.vision} />
              <input type="hidden" name="sourceBrief" value={b?.sourceBrief ?? ""} />
              {draft?.newBrandKit && <label className="flex items-start gap-3"><input type="checkbox" name="createBrandKit" value="on" defaultChecked className="mt-1.5" /><span>Also create the brand <b>{draft.newBrandKit}</b> from your AI&apos;s answer<span className="block text-sm text-muted">Used if no other brand is picked under More options.</span></span></label>}
            </div>
            <details className="mt-8 border-t border-line pt-6" open={!!draft || Object.keys(e).some((k) => !["applicationUrl", "primaryWorkflow", "audience", "vision", "ctaKind", "callToAction", "ctaUrl"].includes(k))}>
            <summary className="text-lg font-semibold">More options</summary>
            <div className="mt-6">
            <fieldset className={group}><legend className="contents"><span className="text-lg font-semibold">The story</span></legend>
              <div className="space-y-5">
                {text("name", "Project name", project?.name ?? draft?.name ?? "", { hint: "Uses your app's address if left blank." })}
                {text("objective", "What should viewers understand or do?", b?.objective ?? "", { area: true })}
                {text("featuresEmphasize", "Features to emphasize", b?.featuresEmphasize?.join("\n") ?? "", { area: true, hint: "One per line" })}
                {text("featuresExclude", "Features or pages to leave out", b?.featuresExclude?.join("\n") ?? "", { area: true, hint: "One per line" })}
              </div></fieldset>
            <fieldset className={group}><legend className="contents"><span className="text-lg font-semibold">The video</span></legend>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field id="durationSeconds" label="Target length" hint={`${DURATION_LIMITS.min} to ${DURATION_LIMITS.max} seconds`} error={e.durationSeconds}><input id="durationSeconds" name="durationSeconds" type="number" min={DURATION_LIMITS.min} max={DURATION_LIMITS.max} defaultValue={b?.durationSeconds ?? DURATION_LIMITS.default} className="field" aria-invalid={!!e.durationSeconds} aria-describedby={describedBy("durationSeconds", true, e.durationSeconds)} /></Field>
                <Field id="aspectRatio" label="Shape" hint="1920 × 1080 is the only format available now."><select id="aspectRatio" name="aspectRatio" className="field" aria-describedby="aspectRatio-hint"><option value="16:9">Landscape, 16:9</option></select></Field>
                <Field id="tone" label="Tone"><select id="tone" name="tone" defaultValue={b?.tone ?? "clear"} className="field">{TONES.map((t) => <option key={t} value={t}>{TONE_LABEL[t]}</option>)}</select></Field>
                <Field id="brandKitId" label="Brand"><select id="brandKitId" name="brandKitId" defaultValue={project?.brandKitId ?? brand?.id ?? ""} className="field"><option value="">None</option>{brandKits.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select></Field>
                <input type="hidden" name="allowedMutations" value={JSON.stringify(b?.allowedMutations ?? [])} />
                <input type="hidden" name="authorizedOrigins" value={b?.authorizedOrigins?.join("\n") ?? ""} />
                <input type="hidden" name="voiceId" value={b?.voiceId ?? ""} />
              </div></fieldset>
            <fieldset className={group}><legend className="contents"><span className="text-lg font-semibold">Pronunciation</span></legend>
              <div>
                <p className="mb-4 text-muted">Spell out names the narrator might get wrong. This changes the audio, not the captions.</p>
                <input type="hidden" name="pronunciations" value={JSON.stringify(spoken)} />
                <ul className="space-y-3">{spoken.map((s, i) => <li key={i} className="flex flex-wrap items-end gap-3">
                  <div className="flex-1"><Field id={`p${i}f`} label="Written" error={e[`pronunciations.${i}.from`]}><input id={`p${i}f`} className="field" value={s.from} onChange={(ev) => setSpoken(spoken.map((x, j) => j === i ? { ...x, from: ev.target.value } : x))} /></Field></div>
                  <div className="flex-1"><Field id={`p${i}t`} label="Spoken" error={e[`pronunciations.${i}.to`]}><input id={`p${i}t`} className="field" value={s.to} onChange={(ev) => setSpoken(spoken.map((x, j) => j === i ? { ...x, to: ev.target.value } : x))} /></Field></div>
                  <Button variant="quiet" onClick={() => setSpoken(spoken.filter((_, j) => j !== i))}>Remove</Button></li>)}</ul>
                <Button variant="secondary" className="mt-4" onClick={() => setSpoken([...spoken, { from: "", to: "" }])}>Add a word</Button>
              </div></fieldset>
            </div></details>
          </div>
        );
      }}
    </ActionForm>
  );
}
