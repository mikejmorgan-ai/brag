import Link from "next/link";
import { JobPanel } from "@/components/job-panel";
import { StartJobButton } from "@/components/start-job-button";
import { Blocked, EmptyState, Notice, StaleBadge, buttonClass } from "@/components/ui";
import type { ProjectView } from "@/lib/projects";
import type { Production, RenderView } from "./data";
import { FramingEditor } from "./framing-editor";
import { FundingForm, FundingIntro, SubmissionStatus } from "./funding";
import { NarrationEditor } from "./narration-editor";
import { Player } from "./player";
import { FitLine, NoScript, showJob } from "./voiceover-view";

const length = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const names = (list: { number: number }[]) => `${list.length === 1 ? "Scene" : "Scenes"} ${list.map((s) => s.number).join(", ")}`;
const kind = (r: RenderView) => (r.fixture ? "fixture voice, test only" : r.silent ? "silent version" : "with narration");

/** What stands between the project and a finished video, and the one thing to do next. */
function Finish({ project, p }: { project: ProjectView; p: Production }) {
  const { version, scenes } = p, base = `/projects/${project.id}`;
  const unrecorded = scenes.filter((s) => s.recording.state !== "current"), unvoiced = scenes.filter((s) => s.voice.state === "missing" || s.voice.state === "stale"), misfit = scenes.filter((s) => s.fit && !s.fit.ok && s.fit.sure);
  const spoken = scenes.some((s) => s.voice.state !== "none"), voiced = spoken && !unvoiced.length, update = p.renders.length > 0;
  const running = p.renderJob && ["queued", "running"].includes(p.renderJob.status);
  if (!version?.approved) return <NoScript projectId={project.id} version={version} />;
  const silent = (variant: "primary" | "secondary") => <StartJobButton projectId={project.id} kind="render_video" payload={{ silent: true }} storyboardVersionId={version.id} label="Make a silent version" variant={variant} />;
  if (running) return <JobPanel key={p.renderJob!.id} jobId={p.renderJob!.id} title="Making your video" workerOnline={p.renderWorker.online} />;
  const silentCurrent = p.current?.silent;
  return (
    <div className="space-y-4">
      {showJob(p.renderJob, p.renders[0]?.createdAt) && <JobPanel key={p.renderJob!.id} jobId={p.renderJob!.id} title="Making your video" workerOnline={p.renderWorker.online} />}
      {p.renderWorker.blocked ? <Blocked code={p.renderWorker.blocked as Parameters<typeof Blocked>[0]["code"]} />
        : unrecorded.length ? <Notice tone="info" title={`${names(unrecorded)} ${unrecorded.length === 1 ? "needs" : "need"} a recording`}><Link href={`${base}/capture`} className={`${buttonClass("primary")} mt-3`}>Record</Link></Notice>
        : voiced && !p.current ? <div className="panel p-6"><h2 className="text-xl font-semibold">{update ? "Make an updated video" : "Everything's ready"}</h2>
          <p className="mb-4 mt-1 text-muted">{misfit.length ? `${names(misfit)} ${misfit.length === 1 ? "doesn't" : "don't"} fit the voice yet. Fix that below first.` : "Brag puts your recordings, voice, captions and brand together. It usually takes a few minutes."}</p>
          <div className="flex flex-wrap gap-3">{!misfit.length && <StartJobButton projectId={project.id} kind="render_video" payload={{ silent: false }} storyboardVersionId={version.id} label={update ? "Make the updated video" : "Make the video"} />}{silent("secondary")}</div></div>
        : voiced && silentCurrent && !misfit.length ? <div className="panel p-6"><h2 className="text-xl font-semibold">Your voice is ready</h2><p className="mb-4 mt-1 text-muted">The video below is silent. Make one with narration and captions.</p><StartJobButton projectId={project.id} kind="render_video" payload={{ silent: false }} storyboardVersionId={version.id} label="Make the video with narration" /></div>
        : !voiced && !(p.current && silentCurrent) ? <div className="panel p-6"><h2 className="text-xl font-semibold">{p.voiceWorker.blocked ? "The voice isn't available right now" : spoken ? `${names(unvoiced)} ${unvoiced.length === 1 ? "needs" : "need"} a voice` : "This script has no words to narrate"}</h2>
          <p className="mb-4 mt-1 max-w-2xl text-muted">You can make a silent version now, without a voice or captions, and add the voice later.</p>
          <div className="flex flex-wrap gap-3">{p.voiceWorker.blocked || !spoken ? silent("primary") : <><Link href={`${base}/voiceover`} className={buttonClass("primary")}>Go to Voiceover</Link>{silent("secondary")}</>}</div></div>
        : null}
    </div>
  );
}

export function ReviewView({ project, p, email, chosen }: { project: ProjectView; p: Production; email: string; chosen: string | null }) {
  if (!p.version) return <NoScript projectId={project.id} version={null} />;
  const shown = p.renders.find((r) => r.id === chosen) ?? p.current ?? p.renders[0] ?? null, base = `/projects/${project.id}`;
  const open = p.submission && ["submitted", "in_review"].includes(p.submission.status), submitted = p.renders.find((r) => r.id === p.submission?.renderId)?.version ?? null;
  const files: [string, string, string | null][] = shown ? [["Video", "MP4, 1920 × 1080", shown.files.video], ["Captions", "SRT", shown.files.srt], ["Captions for the web", "VTT", shown.files.vtt], ["Cover image", "PNG", shown.files.poster], ["Script", "Text", shown.files.script], ["Outline", "JSON", shown.files.storyboard]] : [];
  return (
    <div className="space-y-12">
      <Finish project={project} p={p} />
      {shown && <section aria-labelledby="video-h">
        <div className="mb-4 flex flex-wrap items-center gap-3"><h2 id="video-h" className="text-xl font-semibold">Version {shown.version}</h2>
          {shown.id === p.current?.id ? <span className="rounded-md border border-ok/50 px-2 py-0.5 text-[0.8125rem] font-medium text-ok">Current</span> : <StaleBadge>{shown.changes.length ? "Out of date" : "Earlier version"}</StaleBadge>}
          <span className="text-muted">{length(shown.durationMs)}, {kind(shown)}</span></div>
        <Player key={shown.id} video={shown.files.video} poster={shown.files.poster} cues={shown.cues} label={`Finished video, version ${shown.version}`} />
        {shown.changes.length > 0 && <div className="mt-4"><Notice tone="blocked" title="What changed since this was made"><ul className="list-disc space-y-1 pl-5">{shown.changes.map((c) => <li key={c}>{c}</li>)}</ul></Notice></div>}
        <h3 className="mb-3 mt-8 text-lg font-semibold">Download</h3>
        <ul className="flex flex-wrap gap-2">{files.filter((f) => f[2]).map(([label, note, id], i) => <li key={label}><a href={`/api/artifacts/${id}?download`} className={buttonClass(i === 0 && shown.id === p.current?.id ? "primary" : "secondary")}>{label}<span className="text-sm font-normal opacity-75">{note}</span></a></li>)}</ul>
        {shown.silent && <p className="mt-3 text-sm text-muted">This is a silent version, so it has no captions.</p>}
      </section>}

      {(shown || p.submission) && <section aria-labelledby="funding-h" className="panel p-6">
        <h2 id="funding-h" className="mb-2 text-xl font-semibold">Submit for funding review</h2>
        <FundingIntro />
        {p.submission && <div className={open ? "" : "mb-6"}><SubmissionStatus s={p.submission} version={submitted} /></div>}
        {!open && (p.current && !p.current.fixture ? <FundingForm key={p.current.id} projectId={project.id} renderId={p.current.id} version={p.current.version} website={project.brief.applicationUrl} email={email} />
          : <p className="text-warn">{p.current?.fixture ? "A video with a test voice can't be submitted." : "This video is out of date. Make an updated one to submit it."}</p>)}
      </section>}

      <section aria-labelledby="scenes-h">
        <h2 id="scenes-h" className="text-xl font-semibold">Adjust your scenes</h2>
        <p className="mb-4 mt-1 text-muted">Optional. Trim a recording, zoom in on what matters, or change the words.</p>
        <ol className="space-y-3">{p.scenes.map((s) => (
          <li key={s.input.sceneKey} id={`scene-${s.number}`}><details className="panel" open={!!s.fit && !s.fit.ok && s.recording.state === "current"}>
            <summary className="flex min-h-14 flex-wrap items-center gap-3 px-5 py-3"><span className="font-semibold">{s.number}. {s.input.title}</span>
              {s.recording.state !== "current" && <StaleBadge>Needs a recording</StaleBadge>}{!p.voiceWorker.blocked && (s.voice.state === "stale" || s.voice.state === "missing") && <StaleBadge>Needs a voice</StaleBadge>}{s.fit && !s.fit.ok && <StaleBadge>{s.fit.sure ? "Doesn't fit" : "May not fit"}</StaleBadge>}</summary>
            <div className="space-y-8 border-t border-line p-5">
              <FitLine s={s} />
              {s.recording.state !== "missing" && <FramingEditor key={s.recording.run.id + JSON.stringify(s.recording.run.framing)} runId={s.recording.run.id} artifactId={s.recording.run.videoArtifactId} durationMs={s.recording.run.durationMs} saved={s.recording.run.framing} title={s.input.title} />}
              <NarrationEditor key={s.input.narrationHash} projectId={project.id} versionId={p.version!.id} sceneKey={s.input.sceneKey} narration={s.input.narration} number={s.number} />
              <div className="flex flex-wrap gap-x-6 gap-y-2"><Link className="underline underline-offset-4" href={`${base}/capture?scene=${s.input.sceneKey}`}>Record this scene again</Link>
                {p.version!.approved && !p.voiceWorker.blocked && project.brief.voiceId && (s.voice.state === "stale" || s.voice.state === "missing") && <StartJobButton projectId={project.id} kind="synthesize_voice" payload={{ voiceId: project.brief.voiceId }} storyboardVersionId={p.version!.id} sceneKey={s.input.sceneKey} label="Regenerate the voice" variant="secondary" />}</div>
              {showJob(s.job, s.voice.state === "current" || s.voice.state === "stale" ? s.voice.segment.createdAt : undefined) && <JobPanel key={s.job!.id} jobId={s.job!.id} title={`Narration for scene ${s.number}`} workerOnline={p.voiceWorker.online} />}
            </div></details></li>))}</ol>
      </section>

      {p.renders.length > 1 && <section aria-labelledby="versions-h">
        <h2 id="versions-h" className="mb-3 text-xl font-semibold">All versions</h2>
        <ul className="panel divide-y divide-line">{p.renders.map((r) => <li key={r.id}><Link href={`${base}/review?video=${r.id}`} aria-current={r.id === shown?.id ? "true" : undefined} className={`flex min-h-12 flex-wrap items-center gap-3 px-5 py-2 hover:bg-raised ${r.id === shown?.id ? "bg-raised" : ""}`}><span className="font-semibold">Version {r.version}</span><span className="text-muted">{length(r.durationMs)}, {kind(r)}, {new Date(r.createdAt).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })}</span>{r.id === p.current?.id ? <span className="text-ok">Current</span> : r.changes.length > 0 && <span className="text-warn">Out of date</span>}</Link></li>)}</ul>
      </section>}
    </div>
  );
}
export function SampleState({ title }: { title: string }) {
  return <EmptyState title={title}>The sample workspace has no recordings, voice or finished videos, because none of those services are connected. Sign in to a real workspace to make one.</EmptyState>;
}
