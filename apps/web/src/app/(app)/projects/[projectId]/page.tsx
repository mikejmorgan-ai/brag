import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";
import { deleteProject, setArchived } from "@/app/actions";
import { BriefForm } from "@/components/brief-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Button, PageHeader } from "@/components/ui";
import { getProject, listBrandKits } from "@/lib/projects";
import { getStages } from "@/features/production/stages";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Your app" };
export default async function Project({ params }: { params: Promise<{ projectId: string }> }) {
  const ctx = await getContext();
  const p = await getProject(ctx, (await params).projectId);
  const [kits, s] = await Promise.all([listBrandKits(ctx), getStages(ctx, p)]);
  const stages: [string, string, boolean][] = [
    ["Look at your app", "map", s.map], ["Approve your script", "storyboard", s.approved], ["Record your screen", "capture", s.captured],
    ["Add the voice", "voiceover", s.voiced], ["Finish the video", "review", s.rendered]];
  // Looking at the app is optional: founders can write the outline themselves.
  const next = stages.findIndex(([, path, done]) => !done && !(path === "map" && s.storyboard));
  return (
    <>
      <PageHeader title={p.name} actions={ctx.mode === "live" && <><form action={setArchived.bind(null, p.id, !p.archived)}><Button type="submit" variant="quiet">{p.archived ? "Restore" : "Archive"}</Button></form>
        <ConfirmButton label="Delete" title="Delete this project?" action={deleteProject.bind(null, p.id)}>Its brief, storyboards, recordings and videos will be removed, and the files are erased from storage soon after. This can't be undone.</ConfirmButton></>} />
      <ol aria-label="Production steps" className="panel mb-12 grid divide-line sm:grid-cols-2 lg:grid-cols-5">
        {stages.map(([label, path, done], i) => <li key={label}><Link href={`/projects/${p.id}/${path}`} className="flex min-h-14 items-center gap-3 px-5 py-3 hover:bg-raised">
          <span className={`timecode flex size-7 shrink-0 items-center justify-center rounded-md border ${done ? "border-ok/60 text-ok" : i === next ? "border-accent text-text" : "border-line-strong text-muted"}`}>{done ? <Check size={15} aria-hidden /> : i + 1}</span>
          <span className={i === next ? "font-semibold" : done ? "" : "text-muted"}>{label}<span className="sr-only">{done ? ", done" : i === next ? ", next" : ", not started"}</span></span></Link></li>)}
      </ol>
      <BriefForm key={p.id} project={p} brandKits={kits} />
    </>
  );
}
