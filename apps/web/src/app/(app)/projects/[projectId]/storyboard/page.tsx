import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { FORMAT_INFO } from "@brag/contracts";
import { FormatPanel } from "@/features/format/panel";
import { AutoAdvance } from "@/components/auto-advance";
import { buttonClass, EmptyState, Notice, PageHeader } from "@/components/ui";
import { Concepts } from "@/features/planning/concepts";
import { loadPlan } from "@/features/planning/data";
import { History, OldVersion } from "@/features/planning/history";
import { OutlineEditor } from "@/features/planning/outline-editor";
import { ReadinessCheck } from "@/features/planning/readiness-panel";
import { starterOutline } from "@/features/planning/outline";
import { StartWriting } from "@/features/planning/start-writing";
import { JobPanel } from "@/components/job-panel";
import { WorkerNote } from "@/features/planning/worker-note";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
import { StoryboardView } from "@/features/storyboard/board";
import { StoryChat } from "@/features/storyboard/chat";
import { loadChat, loadShots } from "@/features/storyboard/data";
import { storyboardPanels } from "@/features/storyboard/panels";
export const metadata: Metadata = { title: "Outline & Script" };

const JOB_TITLE: Record<string, string> = { plan_concepts: "Suggesting ideas", draft_storyboard: "Writing your script", regenerate_scene: "Rewriting" };
export default async function Page({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ version?: string | string[] }> }) {
  const ctx = await getContext(), project = await getProject(ctx, (await params).projectId), asked = (await searchParams).version;
  const plan = await loadPlan(ctx, project.id, typeof asked === "string" ? asked : undefined);
  const [chat, shots] = await Promise.all([loadChat(ctx, project.id), loadShots(ctx, project.id)]);
  const { brief } = project, { job, latest, viewing } = plan, sample = ctx.mode === "sample";
  const busy = job?.status === "queued" || job?.status === "running";
  // Step 1 gave enough to write from, so the draft starts by itself. Without a worker it would only sit in the queue.
  const draftNow = !sample && !latest && !job && plan.ai.draft_storyboard.online && !!(brief.primaryWorkflow || brief.vision || brief.sourceBrief || plan.hasEvidence);
  const header = <PageHeader title="Outline & Script">{project.name}</PageHeader>;
  if (!brief.applicationUrl) return <>{header}<EmptyState title="Add your app's address first" action={<Link href={`/projects/${project.id}`} className={buttonClass()}>Edit project</Link>}>Every scene starts on a page of your app.</EmptyState></>;
  if (viewing && latest) return <>{header}<OldVersion projectId={project.id} version={viewing} latest={latest} /><History projectId={project.id} versions={plan.versions} viewing={viewing.id} /></>;

  const editor = <OutlineEditor projectId={project.id} appUrl={brief.applicationUrl} origins={brief.authorizedOrigins} targetSeconds={brief.durationSeconds} readOnly={sample} latest={latest} starter={starterOutline(project.name, project.videoPlan.scenes.cta === "never" ? { ...brief, callToAction: "", ctaKind: "" } : brief)}
    flags={plan.flags} findings={plan.findings} busy={busy} rewriter={plan.ai.regenerate_scene} />;
  const ideas = <Concepts projectId={project.id} concepts={plan.concepts} hasEvidence={plan.hasEvidence} latest={latest && { id: latest.id, version: latest.version }} busy={busy} planner={plan.ai.plan_concepts} />;
  return (
    <>
      <AutoAdvance key={project.id} done={latest?.status === "approved"} to={`/projects/${project.id}/capture`} />
      {header}
      <div className="space-y-8">
        {asked && !viewing && asked !== latest?.id && <Notice tone="info" title="That version isn't in this project">Showing the newest one instead.</Notice>}
        {!sample && latest?.status !== "approved" && <ReadinessCheck ctx={ctx} projectId={project.id} address={brief.applicationUrl} startDraft={draftNow} />}
        {busy && job?.kind === "draft_storyboard" && !latest && <Notice tone="info" title="Brag is writing your script">It will appear on this page when it&apos;s ready, usually in a minute or two. You don&apos;t need to do anything.</Notice>}
        {!sample && <details className="panel p-5"><summary className="font-semibold">Format, story and what to show: {FORMAT_INFO[project.videoPlan.format].label}</summary>
          <div className="mt-5"><FormatPanel key={project.id} projectId={project.id} plan={project.videoPlan} leaveOut={brief.featuresExclude} requestKey={randomUUID()} hasScript={!!latest} /></div></details>}
        {job && <JobPanel key={job.id} active={busy} jobId={job.id} title={JOB_TITLE[job.kind] ?? "Writing"} workerOnline={plan.ai[job.kind as keyof typeof plan.ai]?.online ?? false} />}
        {!sample && (latest
          ? <details className="panel p-5"><summary className="font-semibold">Ideas from your app</summary><div className="mt-5 space-y-5"><WorkerNote worker={plan.ai.plan_concepts} />{ideas}</div></details>
          : <section aria-labelledby="ideas"><h2 id="ideas" className="mb-4 text-xl font-semibold">Ideas from your app</h2><div className="space-y-5">{(plan.hasEvidence || plan.ai.plan_concepts.blocked) && <WorkerNote worker={plan.ai.plan_concepts}><p>You can write the outline yourself below.</p></WorkerNote>}{ideas}</div></section>)}
        {latest && <StoryboardView panels={storyboardPanels(latest.board.scenes)} product={project.name} shots={shots} version={latest.version} />}
        {!sample && latest && !plan.ai.regenerate_scene.blocked && <StoryChat projectId={project.id} versionId={latest.id} turns={chat} disabled={busy} />}
        <StartWriting key={project.id} started={!!latest || sample}>{editor}</StartWriting>
      </div>
      {plan.versions.length > 0 && <History projectId={project.id} versions={plan.versions} />}
    </>
  );
}
