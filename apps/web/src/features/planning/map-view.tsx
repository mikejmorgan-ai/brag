import Link from "next/link";
import { JobPanel } from "@/components/job-panel";
import { EmptyState, EvidenceBadge, Notice, buttonClass } from "@/components/ui";
import type { ProjectView } from "@/lib/projects";
import { isActive, type FindingView, type MapView, type PageView } from "./data";
import { things } from "./format";
import { RefreshWhenDone } from "./refresh-when-done";
import { When } from "./time";
import { LookButton, OutlineButton } from "./look-button";

const STOPPED: Record<string, string> = {
  max_pages: "Brag stopped at its page limit, so some pages weren't read.", max_seconds: "Brag stopped at its time limit, so some pages weren't read.", max_actions: "Brag stopped pressing buttons at its limit, then finished reading pages.",
};
const SHOWN = 4;

function Finding({ f }: { f: FindingView }) {
  return <li className="py-3"><div className="flex items-start justify-between gap-4"><p>{f.claim}</p><EvidenceBadge status={f.status} /></div>{f.limitations && <p className="mt-1 text-sm text-muted">{f.limitations}</p>}</li>;
}
function PageCard({ page }: { page: PageView }) {
  const name = page.title || new URL(page.url).pathname, src = page.screenshotId && `/api/artifacts/${page.screenshotId}`;
  return (
    <li className="panel overflow-hidden lg:grid lg:grid-cols-[20rem_1fr]">
      {/* A signed, short-lived private image: next/image would cache it outside that protection. */}
      {src ? <a href={src} target="_blank" rel="noreferrer" className="block border-b border-line bg-raised lg:border-b-0 lg:border-r">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`${name}, as Brag saw it. Opens full size.`} width={1920} height={1080} loading="lazy" className="aspect-video w-full object-cover object-top" /></a>
        : <p className="flex aspect-video items-center justify-center border-b border-line bg-raised px-6 text-center text-sm text-muted lg:border-b-0 lg:border-r">No picture was saved for this page.</p>}
      <div className="min-w-0 px-6 py-5">
        <h3 className="text-lg font-semibold">{name}</h3>
        <p className="mt-0.5 truncate text-sm text-muted"><span className="timecode">{new URL(page.url).pathname}</span> · read <When iso={page.observedAt} /></p>
        {page.findings.length === 0 ? <p className="mt-4 text-muted">Nothing here that would help a script.</p>
          : <ul className="mt-2 divide-y divide-line">{page.findings.slice(0, SHOWN).map((f) => <Finding key={f.id} f={f} />)}</ul>}
        {page.findings.length > SHOWN && <details><summary className="py-2 text-sm font-medium text-muted hover:text-text">Show {page.findings.length - SHOWN} more</summary><ul className="divide-y divide-line">{page.findings.slice(SHOWN).map((f) => <Finding key={f.id} f={f} />)}</ul></details>}
      </div>
    </li>
  );
}

export function MapContent({ project, view, online }: { project: ProjectView; view: MapView; online: boolean }) {
  const { job, result, connection } = view, busy = !!job && isActive(job.status), script = `/projects/${project.id}/storyboard`;
  const write = (primary: boolean) => view.hasScript ? <Link href={script} className={buttonClass(primary ? "primary" : "secondary")}>Go to your script</Link> : <OutlineButton projectId={project.id} label="Write it myself" variant={primary ? "primary" : "secondary"} />;
  const refused = !busy && connection?.status === "blocked" ? connection : null, login = refused?.code === "authenticated_capture_unavailable";
  const stopped = result?.stoppedBy && STOPPED[result.stoppedBy];

  return (
    <div className="space-y-8">
      {refused && <Notice tone="blocked" title={login ? "Your app needs a login, and that's fine" : "Brag couldn't look at your app"}>
        <p>{login ? "Brag never signs in for you, so it can't see past the login page. Write the outline yourself. You'll record your own screen, already signed in, so your video can show everything." : refused.detail}</p>
        <div className="mt-4 flex flex-wrap gap-3">{write(true)}{!login && <LookButton projectId={project.id} label="Try again" variant="secondary" />}<Link href={`/projects/${project.id}`} className={buttonClass("quiet")}>Change the address</Link></div>
      </Notice>}
      {job && (busy || (!refused && ["failed", "blocked", "canceled"].includes(job.status))) && <JobPanel key={job.id} jobId={job.id} title="Looking at your app" workerOnline={online} />}

      {busy && <RefreshWhenDone jobId={job.id} />}

      {!result && !refused && (busy ? <div className="flex flex-wrap items-center gap-4 text-muted"><p>You don't have to wait for this.</p>{write(false)}</div>
        : <EmptyState title={online ? "Let Brag look at your app first" : "Write your outline yourself"} action={<div className="flex flex-wrap items-start gap-3">
          {online ? <><LookButton projectId={project.id} label="Look at my app" />{write(false)}</> : <>{write(true)}<LookButton projectId={project.id} label="Look at my app" variant="secondary" /></>}</div>}>
          <p>Brag opens the public pages at {new URL(project.brief.applicationUrl || "https://example.com").host}, takes pictures and notes what's there, so your script uses your app's real words. It only looks. It never signs in, fills in a form or changes anything.</p>
          <p className="mt-3">This is optional. If your app is behind a login, write the outline yourself.</p>
          {!online && <p className="mt-3 text-warn">Brag can't look at apps right now. You can still write your outline.</p>}
        </EmptyState>)}

      {result && <>
        {result.missingHosts.length > 0 && !busy && <Notice tone="info" title="Some pictures may look incomplete">
          <p>These pages load styles or images from other sites, and Brag only opens the address you gave it: {result.missingHosts.map((h) => new URL(h).host).join(", ")}. If you recognize them, Brag can load their files and look again.</p>
          <div className="mt-3"><LookButton projectId={project.id} label="Allow these sites and look again" variant="secondary" allowHosts={result.missingHosts} /></div>
        </Notice>}
        {result.workflows.length > 0 && <section aria-labelledby="workflows">
          <h2 id="workflows" className="text-xl font-semibold">Ideas for what to show</h2>
          <p className="mt-1 max-w-2xl text-muted">Guesses from what's on your pages. Brag hasn't tried any of them.</p>
          <ul className="mt-4 grid gap-4 md:grid-cols-2">{result.workflows.map((w) => <li key={w.id} className="panel flex flex-col p-5">
            <div className="flex items-start justify-between gap-3"><h3 className="font-semibold">{w.name}</h3><EvidenceBadge status={w.status} /></div>
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-muted">{w.steps.slice(0, 6).map((s, i) => <li key={i}>{s}</li>)}</ol>
            {w.steps.length > 6 && <p className="mt-1 pl-5 text-sm text-muted">and {w.steps.length - 6} more</p>}
            {w.prerequisites.map((p) => <p key={p} className="mt-3 text-sm text-warn">{p}</p>)}
            {!view.hasScript && <div className="mt-auto pt-4"><OutlineButton projectId={project.id} workflowId={w.id} label="Start a script from this" variant="secondary" /></div>}
          </li>)}</ul>
        </section>}
        <section aria-labelledby="pages">
          <div className="flex flex-wrap items-end justify-between gap-4"><div><h2 id="pages" className="text-xl font-semibold">What Brag saw</h2>
            <p className="mt-1 text-muted">{things(result.pages.length, "page")}, <When iso={result.finishedAt} />. {stopped}</p></div>
            {!busy && <LookButton projectId={project.id} label="Look again" variant="secondary" />}</div>
          <ul className="mt-4 space-y-4">{result.pages.map((p) => <PageCard key={p.id} page={p} />)}</ul>
        </section>
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6"><p className="text-muted">Next, turn this into scenes with steps and words.</p>
          <Link href={script} className={buttonClass()}>Continue to Outline & Script</Link></div>
      </>}
    </div>
  );
}
