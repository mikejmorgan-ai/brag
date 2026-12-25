"use client";
import { useState } from "react";
import { CHOICE_LABEL, DEFAULT_NAMES, EXPERIENCE, EXPERIENCE_LABEL, FEATURED_VOICES, FORMAT_INFO, SCENE_CHOICES, SCENE_ITEMS, STORY_FIELDS, TYPE_INFO, VIDEO_FORMATS, VIDEO_TYPES, type VideoPlan } from "@brag/contracts";
import { ActionForm } from "@/components/action-form";
import { describedBy, Field } from "@/components/ui";
import { saveFormat } from "./actions";

export function FormatPanel({ projectId, plan, leaveOut, requestKey, hasScript }: { projectId: string; plan: VideoPlan; leaveOut: string[]; requestKey: string; hasScript: boolean }) {
  const [format, setFormat] = useState(plan.format);
  return (
    <ActionForm action={saveFormat.bind(null, projectId)} submit="Save choices">
      {(e) => {
        const wire = (id: string, hint?: string) => ({ id, name: id, className: "field", "aria-invalid": !!e[id], "aria-describedby": describedBy(id, hint, e[id]) });
        const input = (id: string, label: string, value: string, max: number, o: { hint?: string; placeholder?: string } = {}) =>
          <Field key={id} id={id} label={label} hint={o.hint} error={e[id]}><input {...wire(id, o.hint)} defaultValue={value} maxLength={max} placeholder={o.placeholder} /></Field>;
        const area = (id: string, label: string, value: string, hint: string) =>
          <Field id={id} label={label} hint={hint} error={e[id]}><textarea {...wire(id, hint)} rows={3} defaultValue={value} /></Field>;
        return (
          <div className="space-y-6">
            <input type="hidden" name="requestKey" value={requestKey} />
            <fieldset className="space-y-3">
              <legend className="mb-2 font-semibold">What kind of video?</legend>
              {VIDEO_TYPES.map((t) => <label key={t} className="flex items-start gap-3"><input type="radio" name="videoType" value={t} defaultChecked={plan.videoType === t} className="mt-1 size-4 shrink-0 accent-[#6ea8fe]" />
                <span>{TYPE_INFO[t].label}<span className="block text-sm text-muted">{TYPE_INFO[t].hint}</span></span></label>)}
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="mb-2 font-semibold">Video format</legend>
              {VIDEO_FORMATS.map((f) => <label key={f} className="flex items-start gap-3"><input type="radio" name="format" value={f} checked={format === f} onChange={() => setFormat(f)} className="mt-1 size-4 shrink-0 accent-[#6ea8fe]" />
                <span>{FORMAT_INFO[f].label}<span className="block text-sm text-muted">{FORMAT_INFO[f].hint}</span></span></label>)}
            </fieldset>

            <div hidden={format !== "conversation"} className="space-y-4 rounded-xl border border-line p-4">
              <p className="text-sm text-muted">The video says the customer is simulated. Pick the presenter&apos;s voice on the Voiceover page. In the script, a line that starts with &ldquo;Customer:&rdquo; is spoken in the second voice.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {input("presenterName", "Presenter's name", plan.presenterName, 40, { placeholder: DEFAULT_NAMES.presenter })}
                {input("customerName", "Customer's name", plan.customerName, 40, { placeholder: DEFAULT_NAMES.customer })}
                {input("customerRole", "Customer's role and business", plan.customerRole, 120, { placeholder: "Owner of a 6-person roofing company" })}
                <Field id="experience" label="How much they know"><select {...wire("experience")} defaultValue={plan.experience}>{EXPERIENCE.map((x) => <option key={x} value={x}>{EXPERIENCE_LABEL[x]}</option>)}</select></Field>
                <Field id="customerVoiceId" label="Customer's voice"><select {...wire("customerVoiceId")} defaultValue={plan.customerVoiceId}><option value="">Brag picks one unlike the presenter</option>{FEATURED_VOICES.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
              </div>
              {input("frustration", "Their main frustration", plan.frustration, 300)}
              {area("questions", "Questions they should ask", plan.questions.join("\n"), "One per line, up to 8. Brag answers only what it can back up.")}
            </div>

            <details className="rounded-xl border border-line p-4">
              <summary className="font-semibold">The customer&apos;s story</summary>
              <p className="mt-2 text-sm text-muted">Problem, what it costs, what changes. Fill in what you know. Brag doesn&apos;t invent the rest.</p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">{STORY_FIELDS.map(([k, label, hint]) => input(`story.${k}`, label, plan.story[k], 300, { placeholder: hint }))}</div>
            </details>

            <details className="rounded-xl border border-line p-4">
              <summary className="font-semibold">What to show and what to leave out</summary>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">{SCENE_ITEMS.map(([k, label]) => <label key={k} className="flex items-center justify-between gap-3"><span>{label}</span>
                <select name={`scenes.${k}`} defaultValue={plan.scenes[k]} className="field w-44 shrink-0">{SCENE_CHOICES.map((c) => <option key={c} value={c}>{CHOICE_LABEL[c]}</option>)}</select></label>)}</div>
              <div className="mt-4">{area("leaveOut", "Never mention or show", leaveOut.join("\n"), "Features, pages, claims, competitors or names. One per line.")}</div>
            </details>

            <label className="flex items-start gap-3"><input key={requestKey} type="checkbox" name="rewrite" className="mt-1 size-4 shrink-0 accent-[#6ea8fe]" />
              <span>{hasScript ? "Write the script again with these choices" : "Write the script now"}<span className="block text-sm text-muted">{hasScript ? "Your current script stays in the history." : "Uses your description and whatever Brag has read."}</span></span></label>
          </div>
        );
      }}
    </ActionForm>
  );
}
