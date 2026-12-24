import "server-only";
import { z } from "zod";
import { renderManifest, renderQa, sceneFraming, sceneSpec, type JobKind, type JobStatus, type RenderQa, type SceneFraming, type SceneSpec } from "@brag/contracts";
import { getWorkers, listBrandKits, type ProjectView } from "@/lib/projects";
import type { LiveContext } from "@/lib/session";
import { endCard, explainMismatch, fitScene, isMismatch, narrationState, readingMs, recordingState, renderChanges, type NarrationState, type RecordingState, type RunInput, type SceneInput, type SegmentInput } from "./media";

export interface Run extends RunInput { videoArtifactId: string; durationMs: number }
export interface Segment extends SegmentInput { artifactId: string; durationMs: number; characters: number; costUsd: number | null; fixture: boolean }
export interface JobView { id: string; kind: JobKind; status: JobStatus; sceneKey: string | null; message: string | null; createdAt: string }
export interface Fit { ok: boolean; sure: boolean; text: string }
export interface SceneView { number: number; input: SceneInput; spec: SceneSpec; recording: RecordingState<Run>; voice: NarrationState<Segment>; fit: Fit | null; job: JobView | null }
export interface Cue { startMs: number; endMs: number; text: string }
export interface RenderView {
  id: string; version: number; createdAt: string; silent: boolean; fixture: boolean; durationMs: number; changes: string[]; qa: RenderQa | null; cues: Cue[];
  /** Verified files only. */
  files: { video: string; poster: string | null; srt: string | null; vtt: string | null; script: string | null; storyboard: string | null };
}
export interface VoiceOption { id: string; name: string; language: string | null }
export interface Submission { id: string; renderId: string; status: string; createdAt: string; company: string }

const meta = z.object({ silent: z.boolean().catch(false), fixtureVoice: z.boolean().catch(false), endCard: z.object({ callToAction: z.string(), address: z.string() }).nullable().catch(null), cues: z.array(z.object({ startMs: z.number(), endMs: z.number(), text: z.string() })).catch([]) });
const preview = z.object({ voiceId: z.string(), provider: z.string(), voices: z.array(z.object({ id: z.string(), name: z.string(), language: z.string().nullable() })) });

/** Everything the voice and review pages show, read as the signed-in user. */
export async function loadProduction(ctx: LiveContext, project: ProjectView) {
  const { db } = ctx, id = project.id;
  const need = <R extends { data: unknown; error: { message: string } | null }>(r: R): NonNullable<R["data"]> => { if (r.error) throw new Error(r.error.message); return (r.data ?? []) as NonNullable<R["data"]>; };
  const [versionRows, runRows, segmentRows, renderRows, jobRows, previewRows, submissionRows, workers, kits] = await Promise.all([
    db.from("storyboard_versions").select("id,version,title,status,concept_id").eq("project_id", id).order("version", { ascending: false }).then(need),
    db.from("scene_runs").select("id,scene_key,capture_hash,finished_at,video_artifact_id,scene_framing(trim_start_ms,trim_end_ms,focus)").eq("project_id", id).in("mode", ["guided", "capture"]).eq("outcome", "passed").order("finished_at", { ascending: false }).then(need),
    db.from("voiceover_segments").select("id,scene_key,narration_hash,input_text,voice_id,created_at,artifact_id,duration_ms,characters,estimated_cost_usd,provider").eq("project_id", id).order("created_at", { ascending: false }).then(need),
    db.from("renders").select("*").eq("project_id", id).order("version", { ascending: false }).then(need),
    db.from("jobs").select("id,kind,status,scene_key,error,created_at,storyboard_version_id").eq("project_id", id).in("kind", ["synthesize_voice", "preview_voice", "render_video"]).order("created_at", { ascending: false }).limit(200).then(need),
    db.from("artifacts").select("id,metadata").eq("workspace_id", ctx.workspaceId).eq("kind", "voice_preview").not("verified_at", "is", null).order("created_at", { ascending: false }).limit(60).then(need),
    db.from("funding_submissions").select("id,render_id,status,created_at,company_name").eq("project_id", id).order("created_at", { ascending: false }).limit(1).then(need),
    getWorkers(ctx), listBrandKits(ctx),
  ]);
  const latest = versionRows[0] ?? null;
  const wanted = [...new Set([latest?.id, ...renderRows.map((r) => r.storyboard_version_id)].filter((x) => x !== undefined))];
  const fileIds = [...new Set([...runRows.map((r) => r.video_artifact_id), ...renderRows.flatMap((r) => [r.video_artifact_id, r.poster_artifact_id, r.srt_artifact_id, r.vtt_artifact_id, r.script_artifact_id, r.storyboard_artifact_id])].filter((x) => x !== null))];
  const inBatches = async <T>(ids: string[], read: (batch: string[]) => PromiseLike<T[]>) => { const out: T[] = []; for (let i = 0; i < ids.length; i += 100) out.push(...(await read(ids.slice(i, i + 100)))); return out; };
  const [sceneRows, fileRows] = await Promise.all([
    inBatches(wanted, (b) => db.from("scenes").select("*").in("storyboard_version_id", b).order("position").then(need)),
    inBatches(fileIds, (b) => db.from("artifacts").select("id,duration_ms,metadata").in("id", b).not("verified_at", "is", null).then(need)),
  ]);
  const files = new Map(fileRows.map((f) => [f.id, f]));
  const scenesOf = (version: string) => sceneRows.filter((s) => s.storyboard_version_id === version).flatMap((s) => {
    const spec = sceneSpec.safeParse(s.spec);
    return spec.success ? [{ spec: spec.data, input: { sceneKey: s.scene_key, title: s.title, narration: s.narration, captureHash: s.capture_hash, narrationHash: s.narration_hash, onScreenText: spec.data.onScreenText } satisfies SceneInput }] : [];
  });
  const runs: Run[] = runRows.flatMap((r) => {
    const file = r.video_artifact_id ? files.get(r.video_artifact_id) : undefined, saved = Array.isArray(r.scene_framing) ? r.scene_framing[0] : r.scene_framing;
    if (!file || !r.video_artifact_id) return [];
    const framing: SceneFraming = sceneFraming.catch({ trimStartMs: 0, trimEndMs: null, focus: [] }).parse(saved ? { trimStartMs: saved.trim_start_ms, trimEndMs: saved.trim_end_ms, focus: saved.focus } : {});
    return [{ id: r.id, sceneKey: r.scene_key, captureHash: r.capture_hash, finishedAt: r.finished_at, videoArtifactId: r.video_artifact_id, durationMs: file.duration_ms ?? 0, framing }];
  });
  const segments: Segment[] = segmentRows.map((s) => ({ id: s.id, sceneKey: s.scene_key, narrationHash: s.narration_hash, inputText: s.input_text, voiceId: s.voice_id, createdAt: s.created_at, artifactId: s.artifact_id, durationMs: s.duration_ms, characters: s.characters, costUsd: s.estimated_cost_usd, fixture: s.provider === "fixture" }));
  const jobs: JobView[] = jobRows.filter((j) => j.kind === "preview_voice" || j.storyboard_version_id === latest?.id)
    .map((j) => ({ id: j.id, kind: j.kind, status: j.status, sceneKey: j.scene_key, createdAt: j.created_at, message: z.object({ message: z.string() }).safeParse(j.error).data?.message ?? null }));
  const voice = { voiceId: project.brief.voiceId, pronunciations: project.brief.pronunciations };

  const scenes: SceneView[] = (latest ? scenesOf(latest.id) : []).map(({ spec, input }, i) => {
    const recording = recordingState(input, runs), said = narrationState(input, segments, voice), number = i + 1;
    let fit: Fit | null = null;
    if (recording.state === "current" && (said.state === "current" || said.state === "none")) {
      const t = fitScene({ footageMs: recording.run.durationMs, ...recording.run.framing, narrationMs: said.state === "current" ? said.segment.durationMs : null, readMs: input.onScreenText.reduce((n, l) => n + readingMs(l) + 650, 0) });
      // Still moments at the ends are only measured while rendering, and cutting them can only shorten the footage.
      if (!isMismatch(t)) fit = { ok: true, sure: true, text: said.state === "current" ? "The voice and recording fit together." : "Ready." };
      else if (t.kind === "footage_too_long") fit = { ok: false, sure: false, text: `${explainMismatch({ number, title: input.title }, t)} Still moments at the start and end are cut automatically, which may be enough.` };
      else fit = { ok: false, sure: true, text: explainMismatch({ number, title: input.title }, t) };
    }
    return { number, input, spec, recording, voice: said, fit, job: jobs.find((j) => j.kind === "synthesize_voice" && j.sceneKey === input.sceneKey) ?? null };
  });

  const kit = kits.find((k) => k.id === project.brandKitId);
  const inputs = { storyboardVersionId: latest?.id ?? "", title: latest?.title ?? "", scenes: scenes.map((s) => s.input), runs, segments, voice, brand: kit ? { id: kit.id, revision: kit.revision } : null, endCard: endCard(project.brief) };
  const have = (x: string | null) => (x && files.has(x) ? x : null);
  const renders: RenderView[] = renderRows.flatMap((r) => {
    const manifest = renderManifest.safeParse(r.manifest), video = files.get(r.video_artifact_id);
    if (!manifest.success || !video) return [];
    const m = meta.parse(video.metadata), made = versionRows.find((v) => v.id === r.storyboard_version_id);
    return [{ id: r.id, version: r.version, createdAt: r.created_at, silent: manifest.data.silent, fixture: m.fixtureVoice, durationMs: video.duration_ms ?? 0, qa: renderQa.safeParse(r.qa).data ?? null,
      cues: r.vtt_artifact_id && files.has(r.vtt_artifact_id) ? meta.parse(files.get(r.vtt_artifact_id)!.metadata).cues : [],
      changes: renderChanges({ manifest: manifest.data, endCard: m.endCard, title: made?.title ?? "", scenes: scenesOf(r.storyboard_version_id).map((s) => s.input) }, inputs),
      files: { video: r.video_artifact_id, poster: have(r.poster_artifact_id), srt: have(r.srt_artifact_id), vtt: have(r.vtt_artifact_id), script: have(r.script_artifact_id), storyboard: have(r.storyboard_artifact_id) } }];
  });

  const samples = previewRows.flatMap((p) => { const m = preview.safeParse(p.metadata); return m.success ? [{ artifactId: p.id, ...m.data }] : []; });
  const state = (kind: JobKind) => { const w = workers.find((x) => x.kind === kind); return { online: !!w?.online, blocked: w && !w.online ? w.unavailable : null }; };
  const s = submissionRows[0];
  return {
    version: latest ? { id: latest.id, title: latest.title, approved: latest.status === "approved" } : null,
    scenes, renders,
    /** The newest video that still matches everything. Only this one can be submitted. */
    current: renders.find((r) => r.changes.length === 0) ?? null,
    voices: samples[0]?.voices ?? [] as VoiceOption[], samples: Object.fromEntries(samples.map((x) => [x.voiceId, x.artifactId]).reverse()) as Record<string, string>,
    previewJob: jobs.find((j) => j.kind === "preview_voice") ?? null, renderJob: jobs.find((j) => j.kind === "render_video") ?? null,
    voiceWorker: state("synthesize_voice"), renderWorker: state("render_video"),
    submission: s ? { id: s.id, renderId: s.render_id, status: s.status, createdAt: s.created_at, company: s.company_name } satisfies Submission : null,
  };
}
export type Production = Awaited<ReturnType<typeof loadProduction>>;
