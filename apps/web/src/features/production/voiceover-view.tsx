import Link from "next/link";
import { JobPanel } from "@/components/job-panel";
import { StartJobButton } from "@/components/start-job-button";
import { Blocked, EmptyState, Notice, StaleBadge, buttonClass } from "@/components/ui";
import type { ProjectView } from "@/lib/projects";
import type { JobView, Production, SceneView } from "./data";
import { GenerateAll, VoicePicker } from "./voice-controls";

const ACTIVE = ["queued", "running"];
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** Work worth showing: still going, or it ended badly and nothing newer replaced it. */
export const showJob = (j: JobView | null, doneAt?: string) => !!j && (ACTIVE.includes(j.status) || (["failed", "blocked"].includes(j.status) && (!doneAt || Date.parse(doneAt) < Date.parse(j.createdAt))));
const isActive = (j: JobView | null) => !!j && ACTIVE.includes(j.status);

export function FitLine({ s }: { s: SceneView }) {
  if (s.fit) return <p className={s.fit.ok ? "text-ok" : "text-warn"}>{s.fit.text}</p>;
  if (s.recording.state !== "current") return <p className="text-muted">{s.recording.state === "stale" ? "The steps changed, so this scene needs a new recording." : "Not recorded yet."}</p>;
  return null;
}

export function NoScript({ projectId, version }: { projectId: string; version: Production["version"] }) {
  return version
    ? <Notice tone="info" title="Approve your script to continue"><p>It changed since it was last approved. Nothing you recorded is lost.</p><Link href={`/projects/${projectId}/storyboard`} className={`${buttonClass("primary")} mt-3`}>Open the script</Link></Notice>
    : <EmptyState title="Write your script first" action={<Link href={`/projects/${projectId}/storyboard`} className={buttonClass("primary")}>Open Outline & Script</Link>}>The voice reads the words you write for each scene.</EmptyState>;
}

export function VoiceoverView({ project, p }: { project: ProjectView; p: Production }) {
  if (!p.version) return <NoScript projectId={project.id} version={null} />;
  const { version, scenes, voiceWorker } = p, voiceId = project.brief.voiceId, chosen = p.voices.some((v) => v.id === voiceId);
  const canRun = version.approved && !voiceWorker.blocked;
  const spoken = scenes.filter((s) => s.voice.state !== "none"), needed = spoken.filter((s) => s.voice.state !== "current" && !isActive(s.job));
  const finished = spoken.length > 0 && spoken.every((s) => s.voice.state === "current");
  const costs = spoken.flatMap((s) => (s.voice.state === "current" ? [s.voice.segment] : [])), known = costs.length > 0 && costs.every((c) => c.costUsd !== null);
  const review = `/projects/${project.id}/review`;
  return (
    <div className="space-y-8">
      {!version.approved && <NoScript projectId={project.id} version={version} />}
      {voiceWorker.blocked && <Blocked code={voiceWorker.blocked as Parameters<typeof Blocked>[0]["code"]}>
        <p className="mt-2">You can still finish a silent version now: your recordings, labels, opening and ending, without a voice or captions.</p>
        <Link href={review} className={`${buttonClass("secondary")} mt-3`}>Continue to the silent version</Link></Blocked>}
      {(!voiceWorker.blocked || p.voices.length > 0) && <section className="panel p-6" aria-labelledby="voice-h">
        <h2 id="voice-h" className="mb-4 text-xl font-semibold">Choose a voice</h2>
        <VoicePicker key={`${voiceId}-${p.voices.length}`} projectId={project.id} voiceId={voiceId} voices={p.voices} samples={p.samples} disabled={!!voiceWorker.blocked || isActive(p.previewJob)} />
        {showJob(p.previewJob) && !voiceWorker.blocked && <div className="mt-5"><JobPanel key={p.previewJob!.id} jobId={p.previewJob!.id} title="Making a sample" workerOnline={voiceWorker.online} /></div>}
      </section>}
      <section aria-labelledby="scenes-h">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div><h2 id="scenes-h" className="text-xl font-semibold">Your script, scene by scene</h2>
            {costs.length > 0 && <p className="mt-1 text-sm text-muted">{costs.reduce((n, c) => n + c.characters, 0).toLocaleString("en-US")} characters spoken, {known ? `about $${costs.reduce((n, c) => n + (c.costUsd ?? 0), 0).toFixed(2)} in voice costs` : "cost not known"}. Free for you.</p>}</div>
          {canRun && chosen && needed.length > 0 && <GenerateAll projectId={project.id} versionId={version.id} voiceId={voiceId} sceneKeys={needed.map((s) => s.input.sceneKey)} />}
        </div>
        <ol className="space-y-4">{scenes.map((s) => {
          const segment = s.voice.state === "current" || s.voice.state === "stale" ? s.voice.segment : null;
          return (
            <li key={s.input.sceneKey} className="panel p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-semibold">{s.number}. {s.input.title}</h3>
                <div className="flex items-center gap-2">{segment?.fixture && <StaleBadge>Fixture voice, test only</StaleBadge>}{s.voice.state === "stale" && <StaleBadge />}
                  {canRun && chosen && (s.voice.state === "missing" || s.voice.state === "stale") && !isActive(s.job) && <StartJobButton projectId={project.id} kind="synthesize_voice" payload={{ voiceId }} storyboardVersionId={version.id} sceneKey={s.input.sceneKey} label={s.voice.state === "stale" ? "Regenerate" : "Generate"} variant="secondary" />}</div>
              </div>
              <p className="mt-2 max-w-3xl whitespace-pre-wrap">{s.input.narration || <span className="text-muted">No script for this scene, so it plays without a voice.</span>}</p>
              {segment && <div className="mt-4 flex flex-wrap items-center gap-4"><audio controls preload="none" src={`/api/artifacts/${segment.artifactId}`} aria-label={`Narration for ${s.input.title}`} className="h-10 w-full max-w-sm" />
                <span className="text-sm text-muted">{secs(segment.durationMs)}{s.recording.state === "current" && `, recording ${secs(s.recording.run.durationMs)}`}, {segment.characters} characters{segment.costUsd !== null && `, about $${segment.costUsd.toFixed(3)}`}</span></div>}
              <div className="mt-3 space-y-1 text-[0.9375rem]">{s.voice.state === "stale" && <p className="text-warn">{s.voice.reason}</p>}<FitLine s={s} />
                {s.fit && !s.fit.ok && s.recording.state === "current" && <p><Link className="underline underline-offset-4" href={`${review}#scene-${s.number}`}>Trim the recording or edit the script</Link></p>}</div>
              {showJob(s.job, segment?.createdAt) && !voiceWorker.blocked && <div className="mt-4"><JobPanel key={s.job!.id} jobId={s.job!.id} title={`Narration for scene ${s.number}`} workerOnline={voiceWorker.online} /></div>}
            </li>);
        })}</ol>
      </section>
      {finished && version.approved && <div className="flex flex-wrap items-center gap-4 border-t border-line pt-6"><Link href={review} className={buttonClass("primary")}>Next: finish the video</Link>{scenes.some((s) => s.fit && !s.fit.ok) && <p className="text-warn">Some scenes may not fit yet. Check the notes above.</p>}</div>}
    </div>
  );
}
