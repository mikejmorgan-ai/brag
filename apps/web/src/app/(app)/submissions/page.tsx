import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FUNDING_STAGES } from "@brag/contracts";
import { reviewFunding } from "@/app/actions";
import { Button, EmptyState, PageHeader } from "@/components/ui";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Submissions" };

/** For appointed AI Venture Holdings reviewers. The database decides what they can read; this check only hides the page. */
export default async function Submissions() {
  const ctx = await getContext();
  if (ctx.mode === "sample" || !(await ctx.db.rpc("am_reviewer")).data) notFound();
  const { data, error } = await ctx.db.from("funding_submissions").select("*, renders!funding_submissions_render_id_workspace_id_fkey(video_artifact_id)").in("status", ["submitted", "in_review"]).order("created_at");
  if (error) throw new Error(error.message);
  return (
    <>
      <PageHeader title="Submissions">Videos founders sent for funding review, oldest first.</PageHeader>
      {data.length === 0 ? <EmptyState title="Nothing waiting">New submissions appear here as soon as a founder sends one.</EmptyState> : <ul className="space-y-6">{data.map((s) => (
        <li key={s.id} className="panel grid gap-6 p-6 lg:grid-cols-[1.3fr_1fr]">
          {s.renders ? <video controls preload="metadata" className="aspect-video w-full rounded-lg bg-black" src={`/api/artifacts/${s.renders.video_artifact_id}`} /> : <p className="text-muted">This video is no longer available.</p>}
          <div>
            <h2 className="text-xl font-semibold">{s.company_name}</h2>
            <dl className="mt-3 grid grid-cols-[6rem_1fr] gap-y-1.5"><dt className="text-muted">Website</dt><dd className="break-all">{s.website}</dd><dt className="text-muted">Contact</dt><dd>{s.contact_name}<br /><a className="underline underline-offset-4" href={`mailto:${s.contact_email}`}>{s.contact_email}</a></dd><dt className="text-muted">Stage</dt><dd>{FUNDING_STAGES[s.stage as keyof typeof FUNDING_STAGES] ?? s.stage}</dd><dt className="text-muted">Sent</dt><dd>{new Date(s.created_at).toLocaleDateString("en-US", { dateStyle: "medium" })}</dd></dl>
            {s.note && <p className="mt-4 whitespace-pre-wrap">{s.note}</p>}
            <div className="mt-6 flex gap-2">{s.status === "submitted" && <form action={reviewFunding.bind(null, s.id, "in_review")}><Button type="submit">Start review</Button></form>}<form action={reviewFunding.bind(null, s.id, "closed")}><Button type="submit" variant="secondary">Close</Button></form></div>
          </div>
        </li>))}</ul>}
    </>
  );
}
