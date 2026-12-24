"use client";
import { FUNDING_STAGES } from "@brag/contracts";
import { withdrawFunding } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { describedBy, Field, Notice } from "@/components/ui";
import { submitVideo } from "./actions";
import type { Submission } from "./data";

const STATUS: Record<string, [string, string]> = {
  submitted: ["Submitted", "AI Venture Holdings can open this video. Nobody has started a review yet."],
  in_review: ["In review", "Someone at AI Venture Holdings is looking at it."],
  closed: ["Review finished", "AI Venture Holdings closed this review and can no longer open the video through Brag."],
  withdrawn: ["Withdrawn", "AI Venture Holdings can no longer open the video."],
};
const Home = () => <a href="https://aiventureholdings.com" target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-text">AI Venture Holdings<span className="sr-only"> (opens in a new tab)</span></a>;

export function SubmissionStatus({ s, version }: { s: Submission; version: number | null }) {
  const [title, text] = STATUS[s.status] ?? [s.status, ""], open = s.status === "submitted" || s.status === "in_review";
  return (
    <Notice tone={open ? "success" : "info"} title={title}>
      <p>{text}</p>
      <p className="mt-1">{version ? `Version ${version}, for` : "For"} {s.company}, sent {new Date(s.createdAt).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })}.</p>
      {open && <div className="mt-4"><ConfirmButton label="Withdraw" title="Withdraw this video?" action={withdrawFunding.bind(null, s.id)}>AI Venture Holdings will no longer be able to open it. You can submit again later.</ConfirmButton></div>}
    </Notice>
  );
}

export function FundingForm({ projectId, renderId, version, website, email }: { projectId: string; renderId: string; version: number; website: string; email: string }) {
  return (
    <ActionForm action={submitVideo.bind(null, projectId)} submit="Submit for funding review">
      {(e) => {
        const field = (id: string, label: string, value: string, o: { type?: string; auto?: string } = {}) => <Field id={id} label={label} error={e[id]}><input id={id} name={id} type={o.type ?? "text"} autoComplete={o.auto} defaultValue={value} className="field" aria-invalid={!!e[id]} aria-describedby={describedBy(id, null, e[id])} /></Field>;
        return (
          <div className="max-w-3xl space-y-5">
            <input type="hidden" name="renderId" value={renderId} />
            <div className="grid gap-5 sm:grid-cols-2">
              {field("companyName", "Company", "", { auto: "organization" })}{field("website", "Website", website, { type: "url", auto: "url" })}
              {field("contactName", "Your name", "", { auto: "name" })}{field("contactEmail", "Email", email, { type: "email", auto: "email" })}
              <Field id="stage" label="Stage" error={e.stage}><select id="stage" name="stage" defaultValue="" className="field" aria-invalid={!!e.stage} aria-describedby={describedBy("stage", null, e.stage)}><option value="" disabled>Choose one</option>{Object.entries(FUNDING_STAGES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            </div>
            <Field id="note" label="Anything else? (optional)" error={e.note}><textarea id="note" name="note" rows={3} maxLength={2000} className="field" /></Field>
            <div>
              <label htmlFor="consent" className="flex items-start gap-3"><input id="consent" name="consent" type="checkbox" className="mt-1 size-5 shrink-0 accent-[var(--color-accent)]" aria-invalid={!!e.consent} aria-describedby={describedBy("consent", null, e.consent)} />
                <span>I agree to share this one video (version {version}) and the details above with AI Venture Holdings, until I withdraw it. Nothing else in my project is shared.</span></label>
              {e.consent && <p id="consent-error" role="alert" className="mt-1.5 text-sm text-bad">{e.consent}</p>}
            </div>
          </div>
        );
      }}
    </ActionForm>
  );
}
export function FundingIntro() {
  return <p className="mb-6 max-w-3xl text-muted"><Home />, the company behind Brag, reviews walkthroughs from founders looking for funding. Submitting doesn't guarantee funding or a meeting.</p>;
}
