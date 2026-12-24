import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { JobPanel } from "@/components/job-panel";
import { StartJobButton } from "@/components/start-job-button";
import { EmptyState, Notice, PageHeader, TextLink } from "@/components/ui";
import { isActive, isReady, loadScriptPage } from "@/features/planning/data";
import { History, OldVersion } from "@/features/planning/history";
import { Ideas } from "@/features/planning/ideas";
import { RefreshWhenDone } from "@/features/planning/refresh-when-done";
import { OutlineButton } from "@/features/planning/look-button";
import { starterOutline } from "@/features/planning/script";
import { ScriptEditor } from "@/features/planning/script-editor";
import { getProject, getWorkers } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Outline & Script" };
const JOB_TITLE: Record<string, string> = { plan_concepts: "Finding ideas", draft_storyboard: "Writing your script", regenerate_scene: "Rewriting a scene" };

export default async function Page({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ version?: string | string[] }> }) {
  const ctx = await getContext(), project = await getProject(ctx, (await params).projectId), { version } = await searchParams;
  const header = <PageHeader title="Outline & Script">Scene by scene: what you'll do on screen, and what the voice will say. You'll have this in front of you while you record.</PageHeader>;
  if (ctx.mode === "sample") return <>{header}<EmptyState title="Scripts can't be saved in the sample workspace">Connect a database to start an outline, edit it and approve it.</EmptyState></>;

  const [view, workers] = await Promise.all([loadScriptPage(ctx, project.id, typeof version === "string" ? version : undefined), getWorkers(ctx)]);
  const { latest, viewing, job, ideas } = view, ai = isReady(workers, "draft_storyboard"), busy = !!job && isActive(job.status), { brief } = project;
  if (viewing && latest) return <>{header}<OldVersion projectId={project.id} script={viewing} latest={latest} /></>;
  const panel = job && <div className="mb-6"><JobPanel key={job.id} jobId={job.id} title={JOB_TITLE[job.kind] ?? "Working"} workerOnline={ai} />{busy && <RefreshWhenDone jobId={job.id} />}</div>;

  if (latest) return (
    <>{header}{panel}
      <ScriptEditor projectId={project.id} latest={latest} evidence={view.evidence} canRewrite={ai} busyJobId={busy ? job.id : null} check={{ targetSeconds: brief.durationSeconds, origins: brief.authorizedOrigins, leaveOut: brief.featuresExclude }} />
      {ai && !busy && <details className="mt-10 border-t border-line pt-5"><summary className="font-medium text-muted hover:text-text">Start over with a new idea</summary><p className="mb-4 mt-2 text-muted">A new draft replaces what's above. Your current script stays in earlier versions.</p>
        {ideas.length > 0 && <Ideas projectId={project.id} parentId={latest.id} ideas={ideas} />}<div className="mt-4"><StartJobButton projectId={project.id} kind="plan_concepts" label={ideas.length ? "Get different ideas" : "Get ideas"} variant="secondary" /></div></details>}
      {view.history.length > 1 && <History projectId={project.id} versions={view.history} open={false} />}
    </>);

  if (!brief.applicationUrl) return <>{header}<EmptyState title="Add your app's address first">Your outline starts from it. <TextLink href={`/projects/${project.id}`}>Go to Your app</TextLink></EmptyState></>;
  const outline = starterOutline(brief, randomUUID);
  const preview = <ol className="mt-5 max-w-xl divide-y divide-line border-y border-line">{outline.scenes.map((s, i) => <li key={s.sceneKey} className="flex gap-4 py-2.5"><span className="timecode w-4 pt-0.5 text-muted">{i + 1}</span>{s.title}</li>)}</ol>;
  return (
    <>{header}{panel}
      {ideas.length > 0 && <section aria-labelledby="ideas" className="mb-10"><h2 id="ideas" className="mb-1 text-xl font-semibold">Pick an idea</h2><p className="mb-4 text-muted">You can change every word afterward.</p>
        {ai ? !busy && <><Ideas projectId={project.id} parentId={null} ideas={ideas} /><div className="mt-4"><StartJobButton projectId={project.id} kind="plan_concepts" label="Get different ideas" variant="secondary" /></div></> : <Notice tone="blocked" title="AI writing isn't available right now"><p>Your ideas are saved. You can write the script yourself in the meantime.</p></Notice>}</section>}
      {ai && ideas.length === 0 && !busy && <section className="panel mb-6 px-8 py-10"><h2 className="text-xl font-semibold">Let AI suggest a few ideas</h2><p className="mb-6 mt-2 max-w-xl text-muted">You'll get up to three directions for your video. Pick one and the AI writes a full draft for you to edit.</p><StartJobButton projectId={project.id} kind="plan_concepts" label="Get ideas" /></section>}
      <section className="panel px-8 py-10">
        <h2 className="text-xl font-semibold">{ai ? "Or write it yourself" : "Start with an outline"}</h2>
        <p className="mt-2 max-w-xl text-muted">{brief.primaryWorkflow.trim() ? "Brag sets up these scenes from what you told it. You fill in the words, one question at a time." : "Brag sets up these scenes and asks you one question at a time."}{!ai && " This outline comes from your answers, not from AI."}</p>
        {preview}
        {!brief.primaryWorkflow.trim() && <p className="mt-4 max-w-xl text-muted">For a closer fit, <TextLink href={`/projects/${project.id}`}>say what the video should show</TextLink> first.</p>}
        <div className="mt-6"><OutlineButton projectId={project.id} label={ai ? "Write it myself" : "Start my outline"} variant={ai ? "secondary" : "primary"} /></div>
      </section>
    </>);
}
