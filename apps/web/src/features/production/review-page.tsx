import Link from "next/link";
import { BLOCKED_REASONS, type BlockedCode } from "@brag/contracts";
import { withdrawFunding } from "@/app/actions";
import { ConfirmButton } from "@/components/confirm-button";
import { buttonClass, EmptyState, Notice, PageHeader, StaleBadge, TextLink } from "@/components/ui";
import type { ProjectView } from "@/lib/projects";
import type { AppContext, LiveContext } from "@/lib/session";
import { FundingForm, Player, RenderControls } from "./client";
import { loadCues, loadProduction, workerFor, type Production, type RenderView } from "./data";
import { ApprovalNotice, isActive, JobState } from "./parts";
import { seconds } from "@brag/contracts/rules";
import { clock, readiness } from "./state";

const day = (iso: string) => new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
const size = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const DOWNLOADS = [["video", "Video, MP4"], ["poster", "Poster image, JPEG"], ["srt", "Captions, SRT"], ["vtt", "Captions, VTT"], ["script", "Script, text"], ["storyboard", "Storyboard, JSON"]] as const;

export async function ReviewPage({ ctx, project, chosen }: { ctx: AppContext; project: ProjectView; chosen: number | null }) {
  const header = <PageHeader title="Review & Export">Render the finished video, check it, then download it.</PageHeader>;
  if (ctx.mode === "sample") return <>{header}<EmptyState title="No video yet">The sample workspace has no recordings or render worker, so there&apos;s no video to show.</EmptyState></>;
  const p = await loadProduction(ctx, project);
  if (!p.version || !p.scenes.length) return <>{header}<EmptyState title="Write your script first" action={<Link className={buttonClass()} href={`/projects/${project.id}/storyboard`}>Go to the script</Link>}>A video needs an approved script and a recording of each scene.</EmptyState></>;

  const worker = workerFor(p, "render_video"), job = p.jobs.find((j) => j.kind === "render_video");
  const shown = p.renders.find((r) => r.version === chosen) ?? p.renders[0];
  const plan = (silent: boolean) => { const r = readiness(p.scenes, p.brief, p.text, silent); return { missing: r.missing, length: r.plannedMs === null ? null : seconds(r.plannedMs) }; };
  return (
    <>
      {header}
      {!p.version.approved && <ApprovalNotice projectId={project.id} what="A new video can only be made from an approved script." />}
      {shown && <Finished ctx={ctx} r={shown} latest={shown === p.renders[0]} project={project} />}

      <section aria-labelledby="render-heading" className="panel mb-10 p-6">
        <h2 id="render-heading" className="mb-4 text-xl font-semibold">{p.renders.length ? "Make another version" : "Render your video"}</h2>
        {p.version.approved ? <RenderControls projectId={project.id} versionId={p.version.id} voiced={plan(false)} silent={plan(true)} unavailable={worker.unavailable && (BLOCKED_REASONS[worker.unavailable as BlockedCode] ?? "Rendering isn't available right now.")}
          active={isActive(job)} again={p.renders.length > 0} hasNarration={p.scenes.some((s) => s.narrationState !== "none")} /> : <p className="text-muted">Approve the script to see what else is needed.</p>}
        {!worker.unavailable && worker.online === 0 && <p className="mt-4 text-warn">No render worker is online. A render you start will wait in the queue.</p>}
        {job && job.status !== "completed" && <div className="mt-6"><JobState job={job} title="Render" workerOnline={worker.online > 0} /></div>}
      </section>

      <SceneList p={p} projectId={project.id} />
      {p.renders.length > 0 && <History p={p} shown={shown!} projectId={project.id} />}
      {(p.renders.length > 0 || p.funding) && <Funding p={p} shown={shown} website={project.brief.applicationUrl} email={ctx.email} />}
    </>
  );
}

async function Finished({ ctx, r, latest, project }: { ctx: LiveContext; r: RenderView; latest: boolean; project: ProjectView }) {
  const cues = r.files.vtt ? await loadCues(ctx, r.files.vtt) : null, silent = r.manifest.silent;
  const captions = silent ? "This version was made without a voice, so it has no captions."
    : !r.files.vtt ? "This version has no captions, because the voice provider sent no word timings."
    : r.untimedScenes.length ? `No word timings came back for ${r.untimedScenes.length === 1 ? "scene" : "scenes"} ${r.untimedScenes.join(", ")}, so those have no captions.` : null;
  return (
    <section aria-labelledby="video-heading" className="mb-10">
      <div className="mb-3 flex flex-wrap items-center gap-3"><h2 id="video-heading" className="text-xl font-semibold">Version {r.version}{latest ? "" : ", an earlier version"}</h2>{r.changes.length > 0 ? <StaleBadge /> : <span className="text-ok">Current</span>}</div>
      {r.changes.length > 0 && <div className="mb-4"><Notice tone="info" title="This video no longer matches your project"><ul className="list-disc pl-5">{r.changes.map((c) => <li key={c}>{c}</li>)}</ul></Notice></div>}
      <Player key={r.id} video={r.files.video} poster={r.files.poster} label={`${project.name}, version ${r.version}`} scenes={r.sceneStartsMs.length === r.scenes.length ? r.scenes.map((s, i) => ({ title: s.title, startMs: r.sceneStartsMs[i]! })) : []} />
      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          <details className="panel px-6 py-4"><summary className="font-semibold">Script in this version</summary>
            <ol className="mt-4 space-y-4">{r.scenes.map((s) => <li key={s.key}><h3 className="font-semibold">{s.title}</h3><p>{s.narration.trim() || <span className="text-muted">No narration</span>}</p>{s.onScreenText.length > 0 && <p className="text-sm text-muted">On screen: {s.onScreenText.join(" / ")}</p>}</li>)}</ol></details>
          <details className="panel px-6 py-4"><summary className="font-semibold">Captions{cues ? ` (${cues.length})` : ""}</summary>
            <div className="mt-4">{captions && <p className="mb-3 text-warn">{captions}</p>}{r.files.vtt && !cues && <p className="text-bad">The caption file couldn&apos;t be read. Reload to try again.</p>}
              {cues && <ol className="max-h-96 space-y-2 overflow-y-auto" tabIndex={0} aria-label="Captions">{cues.map((c) => <li key={c.startMs} className="grid grid-cols-[4rem_1fr] gap-3"><span className="timecode pt-0.5 text-muted">{clock(c.startMs)}</span><span>{c.text}</span></li>)}</ol>}</div></details>
          <details className="panel px-6 py-4"><summary className="font-semibold">Checks before saving ({r.qa.checks.length} passed)</summary><ul className="mt-4 space-y-1.5">{r.qa.checks.map((c) => <li key={c.id}>{c.detail}</li>)}</ul></details>
        </div>
        <div>
          <h3 className="font-semibold">Download</h3>
          <ul className="mt-2">{DOWNLOADS.map(([k, label]) => r.files[k] && <li key={k}><a className="inline-flex min-h-10 items-center text-[#9dbbff] underline underline-offset-4 hover:text-white" href={`/api/artifacts/${r.files[k]}?download`}>{label}</a>{k === "video" && r.bytes !== null && <span className="ml-2 text-sm text-muted">{size(r.bytes)}</span>}</li>)}</ul>
          <p className="mt-2 text-sm text-muted">{r.durationMs !== null && `${seconds(r.durationMs)}, `}made {day(r.createdAt)}</p>
        </div>
      </div>
    </section>
  );
}

function SceneList({ p, projectId }: { p: Production; projectId: string }) {
  return (
    <section aria-labelledby="scenes-heading" className="mb-10">
      <h2 id="scenes-heading" className="mb-4 text-xl font-semibold">Scenes</h2>
      <ol className="panel divide-y divide-line">{p.scenes.map((s) => (
        <li key={s.key} className="grid gap-x-6 gap-y-2 px-6 py-4 md:grid-cols-[1fr_auto]">
          <div><h3 className="font-semibold"><span className="timecode mr-3 text-muted">{s.position + 1}</span>{s.title}</h3>
            <p className="mt-1 text-sm text-muted">{s.trimmedMs === null ? <span className="text-warn">Needs a recording</span> : `${seconds(s.trimmedMs)} of footage`}. {s.narrationState === "none" ? "No narration" : s.narrationState === "current" ? `${seconds(s.segment!.durationMs)} of narration` : <span className="text-warn">{s.narrationState === "missing" ? "Needs narration" : "Narration is out of date"}</span>}.</p></div>
          <p className="flex flex-wrap items-center gap-x-5 gap-y-1"><TextLink href={`/projects/${projectId}/storyboard`}>Edit script</TextLink><TextLink href={`/projects/${projectId}/capture`}>{s.run ? "Trim or record again" : "Record"}</TextLink>{s.narrationState !== "none" && <TextLink href={`/projects/${projectId}/voiceover`}>Voice</TextLink>}</p>
        </li>))}</ol>
    </section>
  );
}

function History({ p, shown, projectId }: { p: Production; shown: RenderView; projectId: string }) {
  return (
    <section aria-labelledby="versions-heading" className="mb-10">
      <h2 id="versions-heading" className="mb-4 text-xl font-semibold">Versions</h2>
      <ul className="panel divide-y divide-line">{p.renders.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-4">
          <div><h3 className="font-semibold">Version {r.version}</h3><p className="text-sm text-muted">{day(r.createdAt)}{r.durationMs !== null && `, ${seconds(r.durationMs)}`}{r.manifest.silent && ", without a voice"}</p>{r.changes.length > 0 && <p className="mt-1 text-sm text-muted">{r.changes.join(". ")}.</p>}</div>
          <div className="flex items-center gap-4">{r.changes.length > 0 ? <StaleBadge /> : <span className="text-ok">Current</span>}
            {r.id === shown.id ? <span className="text-muted" aria-current="true">Shown above</span> : <TextLink href={`/projects/${projectId}/review?version=${r.version}`}>Watch version {r.version}</TextLink>}</div>
        </li>))}</ul>
    </section>
  );
}

const STATUS: Record<string, string> = { submitted: "Sent. Nobody has started reviewing it yet.", in_review: "A reviewer has started looking at it.", closed: "The review is closed.", withdrawn: "You withdrew it, so reviewers can no longer see it." };
function Funding({ p, shown, website, email }: { p: Production; shown: RenderView | undefined; website: string; email: string }) {
  const f = p.funding, open = f?.status === "submitted" || f?.status === "in_review", version = p.renders.find((r) => r.id === f?.renderId)?.version;
  return (
    <section aria-labelledby="funding-heading" className="panel p-6">
      <h2 id="funding-heading" className="text-xl font-semibold">Submit for funding review</h2>
      <p className="mt-2 max-w-2xl text-muted">Optional. AI Venture Holdings can look at this video as part of its funding review. Submitting isn&apos;t an offer or a promise of funding, and you may not be selected. Reviewers see only the video you submit, and only until you withdraw it.</p>
      {f && <div className="mt-5"><Notice tone="info" title={`${f.company}${version ? `, version ${version}` : ""}, submitted ${day(f.createdAt)}`}>{STATUS[f.status]}</Notice></div>}
      {open ? <div className="mt-5"><ConfirmButton label="Withdraw" title="Withdraw this video?" action={withdrawFunding.bind(null, f.id)}>Reviewers will lose access to it right away. You can submit again later.</ConfirmButton></div>
        : shown && <div className="mt-6">{shown.changes.length > 0 && <p className="mb-5 text-warn">You&apos;re about to submit version {shown.version}, which is out of date. Render a new version first if you want reviewers to see your changes.</p>}
          <FundingForm key={shown.id} renderId={shown.id} version={shown.version} website={website} email={email} /></div>}
    </section>
  );
}
