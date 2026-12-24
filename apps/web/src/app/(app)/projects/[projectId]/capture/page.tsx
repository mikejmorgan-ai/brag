import type { Metadata } from "next";
import Link from "next/link";
import { BLOCKED_REASONS, type BlockedCode } from "@brag/contracts";
import { buttonClass, EmptyState, PageHeader } from "@/components/ui";
import { loadRecord } from "@/features/capture/data";
import { RecordStudio } from "@/features/capture/studio";
import { getProject, getWorkers } from "@/lib/projects";
import { getContext } from "@/lib/session";

export const metadata: Metadata = { title: "Record" };

export default async function Page({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ scene?: string }> }) {
  const ctx = await getContext();
  const { scene } = await searchParams;
  const project = await getProject(ctx, (await params).projectId);
  const script = <Link href={`/projects/${project.id}/storyboard`} className={buttonClass()}>Go to Outline &amp; Script</Link>;
  if (ctx.mode === "sample") return <><PageHeader title="Record">{project.name}</PageHeader><EmptyState title="Recording is off in the sample workspace">Nothing here is recorded, and Brag doesn&apos;t show made-up footage. Connect a database to record your own screen.</EmptyState></>;
  const [data, workers] = await Promise.all([loadRecord(ctx, project.id), getWorkers(ctx)]);
  const checker = workers.find((w) => w.kind === "process_recording");
  const reason = checker?.unavailable && checker.unavailable in BLOCKED_REASONS ? (checker.unavailable as BlockedCode) : null;
  return (
    <>
      <PageHeader title="Record">{data.kind === "approved" ? "Record your own screen, one scene at a time. Your steps and script stay in view, and any scene can be redone alone." : project.name}</PageHeader>
      {data.kind === "none" && <EmptyState title="Write your script first" action={script}>Each scene in your script becomes one short recording, with its steps on screen as you go. Approve the script, then come back here.</EmptyState>}
      {data.kind === "draft" && <EmptyState title="Approve your script first" action={script}>Your script has changes that aren&apos;t approved yet. Recordings of scenes whose steps didn&apos;t change are kept.</EmptyState>}
      {data.kind === "approved" && <RecordStudio startScene={scene ?? null} projectId={project.id} versionId={data.versionId} scenes={data.scenes} checkerOnline={!!checker?.online} checkerBlocked={checker?.online ? null : reason} />}
    </>
  );
}
