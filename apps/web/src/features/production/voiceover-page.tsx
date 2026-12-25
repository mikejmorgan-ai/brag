import Link from "next/link";
import { AutoAdvance } from "@/components/auto-advance";
import { BLOCKED_REASONS, type BlockedCode } from "@brag/contracts";
import { StartJobButton } from "@/components/start-job-button";
import { Blocked, buttonClass, EmptyState, Notice, PageHeader, StaleBadge, TextLink } from "@/components/ui";
import type { ProjectView } from "@/lib/projects";
import type { AppContext } from "@/lib/session";
import { GenerateAll, SceneVoice, VoicePicker } from "./client";
import { loadCatalog, loadProduction, workerFor, type JobRow, type Production } from "./data";
import { ApprovalNotice, isActive, JobState } from "./parts";
import { seconds } from "@brag/contracts/rules";
import { costLine, type NarrationState, type SceneState } from "./state";

const WHY: Record<Exclude<NarrationState, "none" | "current" | "missing">, string> = {
  script_changed: "The narration was edited after this audio was made.", voice_changed: "This audio uses a different voice.", pronunciation_changed: "A pronunciation changed after this audio was made.",
};

export async function VoiceoverPage({ ctx, project }: { ctx: AppContext; project: ProjectView }) {
  const header = (actions?: React.ReactNode) => <PageHeader title="Voiceover" actions={actions}>Choose a voice, then generate narration for each scene. Any scene can use a different one. Your recordings are never changed.</PageHeader>;
  if (ctx.mode === "sample") return <>{header()}<EmptyState title="No narration yet">The sample workspace has no voice provider or worker, so there&apos;s no audio to show.</EmptyState></>;
  const [p, catalog] = await Promise.all([loadProduction(ctx, project), loadCatalog(ctx)]);
  if (!p.version || !p.scenes.length) return <>{header()}<EmptyState title="Write your script first" action={<Link className={buttonClass()} href={`/projects/${project.id}/storyboard`}>Go to the script</Link>}>Narration is generated from the approved script, one scene at a time.</EmptyState></>;

  const worker = workerFor(p, "synthesize_voice"), online = worker.online > 0;
  const preview = p.jobs.find((j) => j.kind === "preview_voice"), previewing = isActive(preview);
  const jobFor = (s: SceneState) => p.jobs.find((j) => j.kind === "synthesize_voice" && j.sceneKey === s.key);
  const needed = p.scenes.filter((s) => s.narrationState !== "none" && s.narrationState !== "current" && !isActive(jobFor(s)));
  const ready = p.version.approved && !!p.brief.voiceId && !worker.unavailable;
  const narrated = p.scenes.filter((s) => s.narrationState === "current").length, spoken = p.scenes.filter((s) => s.narrationState !== "none").length;
  return (
    <>
      <AutoAdvance key={project.id} done={p.version.approved && spoken > 0 && narrated === spoken} to={`/projects/${project.id}/review`} />
      {header(ready && needed.length > 0 && <GenerateAll projectId={project.id} versionId={p.version.id} voiceId={p.brief.voiceId} scenes={needed.map((s) => s.key)} label={`Generate ${needed.length} ${needed.length === 1 ? "scene" : "scenes"}`} />)}
      {!p.version.approved && <ApprovalNotice projectId={project.id} what="Narration can only be generated from an approved script." />}
      {worker.unavailable && <div className="mb-8"><Blocked code={worker.unavailable as BlockedCode} /></div>}
      {!worker.unavailable && !online && <div className="mb-8"><Notice tone="info" title="This may take longer than usual">You can start now. Your request is saved, and you can leave and come back.</Notice></div>}

      <section aria-labelledby="voice-heading" className="panel mb-10 p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h2 id="voice-heading" className="text-xl font-semibold">Voice</h2>
          {catalog && !worker.unavailable && <StartJobButton label="Reload voices" variant="secondary" disabled={previewing} projectId={project.id} kind="preview_voice" payload={{ voiceId: "default" }} />}
        </div>
        {catalog?.provider === "fixture" && <p className="mb-5 text-warn">This is test narration for development. It plays beeps, not a voice.</p>}
        {catalog ? <VoicePicker key={p.brief.voiceId} projectId={project.id} saved={p.brief.voiceId} catalog={catalog} narrated={narrated} busy={previewing} />
          : <><p className="mb-4 max-w-xl text-muted">Load the voices in your provider account. Brag also makes one short sample, which uses a few of the account&apos;s characters.</p>
            <StartJobButton label="Load voices" disabled={previewing || !!worker.unavailable} projectId={project.id} kind="preview_voice" payload={{ voiceId: "default" }} /></>}
        {preview && preview.status !== "completed" && <div className="mt-6"><JobState job={preview} title="Voice sample" workerOnline={workerFor(p, "preview_voice").online > 0} /></div>}
      </section>

      <section aria-labelledby="scenes-heading">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3"><h2 id="scenes-heading" className="text-xl font-semibold">Scenes</h2><p className="text-muted">{narrated} of {spoken} narrated</p></div>
        {!p.brief.voiceId && <p className="mb-4 text-muted">{BLOCKED_REASONS.voice_not_selected}</p>}
        <ol className="panel divide-y divide-line">{p.scenes.map((s) => <SceneRow key={s.key} s={s} p={p} job={jobFor(s)} project={project} ready={ready} online={online} voices={catalog?.voices ?? []} />)}</ol>
        {p.segments.length > 0 && <p className="mt-4 text-sm text-muted">Generated so far, including replaced versions: {costLine(p.segments)}.</p>}
        <p className="mt-2 text-sm text-muted">If a name sounds wrong, spell it out under Pronunciation in <TextLink href={`/projects/${project.id}`}>your app&apos;s settings</TextLink>. Captions keep your written words.</p>
      </section>
    </>
  );
}

function SceneRow({ s, p, job, project, ready, online, voices }: { s: SceneState; p: Production; job: JobRow | undefined; project: ProjectView; ready: boolean; online: boolean; voices: { id: string; name: string }[] }) {
  const seg = s.segment, active = isActive(job), stale = s.narrationState !== "current" && s.narrationState !== "none";
  const voice = seg && seg.voiceId.split("+").map((id) => voices.find((v) => v.id === id)?.name ?? id).join(" and ");
  return (
    <li className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <h3 className="text-lg font-semibold"><span className="timecode mr-3 text-muted">{s.position + 1}</span>{s.title}</h3>
        {s.narrationState === "none" ? <span className="text-muted">No narration</span> : s.narrationState === "current" ? <span className="text-ok">Current</span> : <StaleBadge>{s.narrationState === "missing" ? "Needs narration" : "Out of date"}</StaleBadge>}
      </div>
      {s.narrationState === "none" ? <p className="mt-2 text-muted">This scene plays without a voice. <TextLink href={`/projects/${project.id}/storyboard`}>Write narration</TextLink></p> : <>
        <p className="mt-2 max-w-3xl">{s.narration}</p>
        {s.spoken && <p className="mt-1 max-w-3xl text-sm text-muted">Spoken as: {s.spoken}</p>}
        {stale && s.narrationState !== "missing" && <p className="mt-3 text-warn">{WHY[s.narrationState as keyof typeof WHY]}</p>}
        {seg && <div className="mt-4 grid items-center gap-x-6 gap-y-2 md:grid-cols-[minmax(0,22rem)_1fr]">
          <audio controls preload="none" className="w-full" aria-label={`Narration for ${s.title}${stale ? ", out of date" : ""}`} src={`/api/artifacts/${seg.artifactId}`} />
          <p className="text-sm text-muted">{voice}, {seconds(seg.durationMs)}{s.trimmedMs !== null && ` over ${seconds(s.trimmedMs)} of footage`}. {costLine([seg])}.{!seg.hasTimings && " No word timings came back, so this scene can't have timed captions."}</p>
        </div>}
        {s.misfit && <p className="mt-3 text-warn">{s.misfit} <TextLink href={`/projects/${project.id}/storyboard`}>Edit the narration</TextLink> or <TextLink href={`/projects/${project.id}/capture`}>trim or record again</TextLink>.</p>}
        {job && job.status !== "completed" && !(job.status === "canceled" && !stale) && <div className="mt-4"><JobState job={job} title="Narration" workerOnline={online} /></div>}
        <div className="mt-4 flex flex-wrap items-center gap-4">
          {p.version && <StartJobButton label={seg ? "Generate again" : "Generate"} variant="secondary" disabled={!ready || active} projectId={project.id} kind="synthesize_voice" payload={{ voiceId: p.brief.sceneVoices?.[s.key] || p.brief.voiceId }} storyboardVersionId={p.version.id} sceneKey={s.key} />}
          {voices.length > 0 && <SceneVoice projectId={project.id} sceneKey={s.key} title={s.title} saved={p.brief.sceneVoices?.[s.key] ?? ""} voices={voices} />}
        </div>
      </>}
    </li>
  );
}
