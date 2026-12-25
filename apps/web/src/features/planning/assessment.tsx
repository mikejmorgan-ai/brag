import { JobPanel } from "@/components/job-panel";
import { buttonClass, EvidenceBadge, EmptyState, Notice, TextLink } from "@/components/ui";
import Link from "next/link";
import { AssessForm } from "./assess-form";
import { LinksForm } from "./links-form";
import type { Assessment, FindingView, MapData, PageView } from "./data";
import { WorkerNote } from "./worker-note";

const when = (iso: string) => `${new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const STOPPED: Record<string, string> = { max_pages: "It stopped at its page limit, so there may be more to your app.", max_actions: "It stopped at its limit of pages to open, so there may be more to your app.", max_seconds: "It ran out of time, so there may be more to your app." };

export function AssessmentView({ projectId, address, data, sample }: { projectId: string; address: string; data: MapData; sample: boolean }) {
  const { connection, job, result, worker } = data, active = job?.status === "queued" || job?.status === "running";
  const byHand = <Link href={`/projects/${projectId}/storyboard`} className={buttonClass("secondary")}>{data.hasOutline ? "Open your outline" : "Write the outline yourself"}</Link>;
  if (sample) return <EmptyState title="Not assessed" action={byHand}>The sample workspace doesn&apos;t read any app, so there&apos;s nothing to show here.</EmptyState>;
  if (!address) return <EmptyState title="Add your app's address first" action={<Link href={`/projects/${projectId}`} className={buttonClass()}>Edit project</Link>}>Brag needs to know which app to read.</EmptyState>;
  const wall = job?.blockedCode === "authenticated_capture_unavailable", moved = connection && connection.baseUrl !== address;
  const reader = !active && (
        <section className="panel p-6" aria-labelledby="assess">
          <h2 id="assess" className="text-xl font-semibold">{result ? "Read it again" : "Let Brag read your app"}</h2>
          <p className="mt-2 max-w-2xl text-muted">Brag opens the public pages at <strong className="break-all text-text">{address}</strong>, takes screenshots and notes what it sees. It follows links but never presses buttons, fills in forms or signs in. Start this only for an app you&apos;re allowed to show.</p>
          <div className="mt-5"><WorkerNote worker={worker} /></div>
          {!worker.blocked && <AssessForm projectId={projectId} requestKey={data.requestKey} again={!!result} dependencyOrigins={connection?.dependencyOrigins ?? []} />}
        </section>
      );
  return (
    <div className="space-y-8">
      {job && <JobPanel key={job.id} active={active} jobId={job.id} title="Reading your app" workerOnline={worker.online} />}
      {wall && <Notice tone="blocked" title="Your app needs a login"><p>Brag only reads public pages and never signs in. You can still make the video: write the outline yourself, then record your own screen.</p><div className="mt-4">{byHand}</div></Notice>}
      {moved && !active && <Notice tone="info" title="Your app's address changed">What&apos;s below was read from {connection.baseUrl}. Read the new address to replace it.</Notice>}
      {!result && reader}
      {result ? <Results projectId={projectId} result={result} older={!!job && job.status !== "completed"} detail={connection?.detail ?? null} />
        : !active && !wall && <EmptyState title="Nothing read yet" action={byHand}>Reading your app is optional. It gives Brag real evidence to suggest ideas from.</EmptyState>}
      {result && reader}
      <LinksForm projectId={projectId} links={data.links} />
    </div>
  );
}

function Results({ projectId, result, older, detail }: { projectId: string; result: Assessment; older: boolean; detail: string | null }) {
  const all = result.pages.flatMap((p) => p.findings), seen = all.filter((f) => f.status === "observed").length;
  return (
    <>
      <section aria-labelledby="summary">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div><h2 id="summary" className="text-xl font-semibold">What Brag saw</h2>
            <p className="mt-1 text-muted">{count(result.pages.length, "page")}, {count(seen, "observation")} and {count(all.length - seen, "guess", "guesses")}, read {when(result.finishedAt)}.{older && " This is from the last read that finished."}</p></div>
          <Link href={`/projects/${projectId}/storyboard`} className={buttonClass()}>Continue to the outline</Link>
        </div>
        {(STOPPED[result.stoppedBy] || (detail && !older)) && <div className="mt-4"><Notice tone="info" title="What this doesn't cover">{STOPPED[result.stoppedBy] && <p>{STOPPED[result.stoppedBy]}</p>}{!older && detail && <p>{detail}</p>}</Notice></div>}
        <p className="mt-4 text-sm text-muted"><EvidenceBadge status="observed" /> was on the page, but nobody tried it. <EvidenceBadge status="inferred" /> is a guess from labels, so check it before you say it.</p>
      </section>
      {result.workflows.length > 0 && <section aria-labelledby="workflows">
        <h2 id="workflows" className="text-xl font-semibold">Tasks people might do here</h2>
        <ul className="mt-4 grid gap-4 md:grid-cols-2">{result.workflows.map((w) => <li key={w.id} className="panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{w.name}</h3><EvidenceBadge status={w.status} /></div>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-muted">{w.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          {w.prerequisites.length > 0 && <p className="mt-3 text-sm text-muted">Needs: {w.prerequisites.join(", ")}</p>}
        </li>)}</ul>
      </section>}
      <section aria-labelledby="pages">
        <h2 id="pages" className="text-xl font-semibold">Pages</h2>
        <ul className="mt-4 space-y-6">{result.pages.map((p) => <PageCard key={p.id} page={p} />)}</ul>
      </section>
      <p className="text-muted">Something missing? Pages behind a login or a button aren&apos;t here. <TextLink href={`/projects/${projectId}/storyboard`}>Describe them in the outline</TextLink> instead.</p>
    </>
  );
}
function PageCard({ page }: { page: PageView }) {
  const o = page.observation;
  const facts: [string, string[]][] = o ? [["Headings", o.headings], ["Buttons and controls", o.controls.map((c) => c.name).filter(Boolean)], ["Fields", o.inputs.map((i) => i.label).filter(Boolean)]] : [];
  return (
    <li className="panel grid gap-6 p-5 lg:grid-cols-[minmax(0,22rem)_1fr]">
      {page.screenshotId
        /* The route checks access, then redirects to a short-lived private link, so next/image can't cache it. */
        // eslint-disable-next-line @next/next/no-img-element
        ? <a href={`/api/artifacts/${page.screenshotId}`} target="_blank" rel="noreferrer" className="self-start"><img src={`/api/artifacts/${page.screenshotId}`} alt={`Screenshot of ${page.title || page.path}`} loading="lazy" className="aspect-video w-full rounded-lg border border-line object-cover object-top" /></a>
        : <p className="flex aspect-video items-center justify-center rounded-lg border border-line text-sm text-muted">No screenshot</p>}
      <div className="min-w-0">
        <h3 className="font-semibold">{page.title || "Untitled page"}</h3>
        <p className="timecode mt-1 break-all text-muted">{page.path}</p>
        <Findings list={page.findings} />
        {facts.some(([, l]) => l.length > 0) && <details className="mt-4"><summary className="text-sm font-medium text-muted">Everything on this page</summary>
          <dl className="mt-3 space-y-2 text-sm">{facts.filter(([, l]) => l.length).map(([label, l]) => <div key={label}><dt className="font-medium">{label}</dt><dd className="break-words text-muted">{l.join(", ")}</dd></div>)}</dl></details>}
      </div>
    </li>
  );
}
export function Findings({ list }: { list: FindingView[] }) {
  if (!list.length) return <p className="mt-4 text-muted">Nothing worth noting was found on this page.</p>;
  return <ul className="mt-4 space-y-3">{list.map((f) => <li key={f.id} className="grid gap-x-3 gap-y-1 sm:grid-cols-[5.5rem_1fr]">
    <span><EvidenceBadge status={f.status} /></span><div className="min-w-0"><p className="break-words">{f.claim}</p>{f.limitations && <p className="text-sm text-muted">{f.limitations}</p>}</div></li>)}</ul>;
}
