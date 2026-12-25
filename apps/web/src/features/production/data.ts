import "server-only";
import { z } from "zod";
import { isApprovedVoice, projectBrief, renderManifest, renderQa, sceneFraming, type JobKind, type JobStatus, type RenderManifest, type RenderQa } from "@brag/contracts";
import { getWorkers, type ProjectView } from "@/lib/projects";
import type { LiveContext } from "@/lib/session";
import { parseVtt, renderChanges, sceneStates, type Cue, type RunRow, type SegmentRow } from "./state";
import { videoText } from "@brag/contracts/rules";

export interface JobRow { id: string; kind: JobKind; status: JobStatus; sceneKey: string | null; createdAt: string; message: string | null; blockedCode: string | null }
export interface VoiceOption { id: string; name: string; language: string | null }
export interface Catalog { provider: string; loadedAt: string; voices: VoiceOption[]; previews: Record<string, { artifactId: string; characters: number | null; costUsd: number | null }> }
const catalogMeta = z.object({
  provider: z.string(), voiceId: z.string(), characters: z.number().nullable().catch(null), estimatedCostUsd: z.number().nullable().catch(null),
  voices: z.array(z.object({ id: z.string(), name: z.string(), language: z.string().nullable().catch(null) })).min(1),
});
const renderMeta = z.object({
  template: z.string(), videoText: z.object({ opening: z.string(), closing: z.string(), callToAction: z.string(), site: z.string(), link: z.string().default(""), disclosure: z.string().optional() }),
  scenesWithoutCaptionTimings: z.array(z.number()).catch([]), sceneStartsMs: z.array(z.number()).catch([]),
});
const need = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as NonNullable<T>; };

/** The voice list a media worker saved with its newest sample. The web app never holds a provider key. */
export async function loadCatalog(ctx: LiveContext): Promise<Catalog | null> {
  const rows = need(await ctx.db.from("artifacts").select("id,metadata,created_at").eq("workspace_id", ctx.workspaceId).eq("kind", "voice_preview").not("verified_at", "is", null).order("created_at", { ascending: false }).limit(60));
  const all = rows.flatMap((r) => { const m = catalogMeta.safeParse(r.metadata); return m.success ? [{ id: r.id, at: r.created_at, ...m.data }] : []; });
  const newest = all[0];
  if (!newest) return null;
  const previews: Catalog["previews"] = {};
  for (const p of all) if (p.provider === newest.provider) previews[p.voiceId] ??= { artifactId: p.id, characters: p.characters, costUsd: p.estimatedCostUsd };
  // Lists saved before voices were limited can still hold others; they are never offered.
  const voices = newest.provider === "elevenlabs" ? newest.voices.filter((v) => isApprovedVoice(v.id)) : newest.voices;
  return voices.length ? { provider: newest.provider, loadedAt: newest.at, voices, previews } : null;
}

export interface RenderView {
  id: string; version: number; createdAt: string; durationMs: number | null; bytes: number | null; manifest: RenderManifest; qa: RenderQa; changes: string[];
  files: { video: string; poster: string | null; srt: string | null; vtt: string | null; script: string | null; storyboard: string | null };
  sceneStartsMs: number[]; untimedScenes: number[]; scenes: { key: string; title: string; narration: string; onScreenText: string[] }[];
}

export async function loadProduction(ctx: LiveContext, project: ProjectView) {
  const { db } = ctx, id = project.id;
  const [versions, runRows, segRows, kitRow, jobRows, renderRows, fundingRows, workers] = await Promise.all([
    db.from("storyboard_versions").select("id,version,title,status,content_hash,scenes(scene_key,position,title,narration,capture_hash,narration_hash,spec)").eq("project_id", id).order("version", { ascending: false }).limit(1),
    db.from("scene_runs").select("id,scene_key,capture_hash,video_artifact_id,artifacts!scene_runs_video_artifact_id_workspace_id_fkey(duration_ms,verified_at,metadata),scene_framing(trim_start_ms,trim_end_ms,focus)")
      .eq("project_id", id).eq("outcome", "passed").in("mode", ["guided", "capture"]).not("video_artifact_id", "is", null).order("finished_at", { ascending: false }).limit(500),
    db.from("voiceover_segments").select("id,scene_key,narration_hash,input_text,voice_id,provider,artifact_id,duration_ms,alignment_source,characters,estimated_cost_usd").eq("project_id", id).order("created_at", { ascending: false }).limit(1000),
    db.from("projects").select("brand_kits(id,revision,opening_line,closing_line)").eq("id", id).single(),
    db.from("jobs").select("id,kind,status,scene_key,created_at,error,blocked_code").eq("project_id", id).in("kind", ["preview_voice", "synthesize_voice", "render_video"]).order("created_at", { ascending: false }).limit(200),
    db.from("renders").select("*,jobs!inner(status),storyboard_versions!inner(content_hash,scenes(scene_key,position,title,narration,spec))").eq("project_id", id).eq("jobs.status", "completed").order("version", { ascending: false }).limit(30),
    db.from("funding_submissions").select("id,render_id,company_name,status,created_at").eq("project_id", id).order("created_at", { ascending: false }).limit(1),
    getWorkers(ctx),
  ]);
  const v = need(versions)[0] ?? null, kit = need(kitRow).brand_kits;
  const onScreen = (spec: unknown) => z.object({ onScreenText: z.array(z.string()) }).catch({ onScreenText: [] }).parse(spec).onScreenText;
  const runs: RunRow[] = need(runRows).filter((r) => r.artifacts?.verified_at).map((r) => {
    const f = [r.scene_framing].flat()[0];
    return { id: r.id, sceneKey: r.scene_key, captureHash: r.capture_hash, videoId: r.video_artifact_id!, durationMs: r.artifacts!.duration_ms, metadata: r.artifacts!.metadata,
      framing: sceneFraming.catch({ trimStartMs: 0, trimEndMs: null, focus: [] }).parse(f ? { trimStartMs: f.trim_start_ms, trimEndMs: f.trim_end_ms, focus: f.focus } : {}) };
  });
  const segments: SegmentRow[] = need(segRows).map((s) => ({ id: s.id, sceneKey: s.scene_key, narrationHash: s.narration_hash, inputText: s.input_text, voiceId: s.voice_id, provider: s.provider, artifactId: s.artifact_id,
    durationMs: s.duration_ms, hasTimings: s.alignment_source !== null, characters: s.characters, costUsd: s.estimated_cost_usd }));
  const plan = project.videoPlan;
  const brief = { voiceId: project.brief.voiceId, customerVoiceId: plan.customerVoiceId, sceneVoices: plan.sceneVoices, pronunciations: projectBrief.shape.pronunciations.catch([]).parse(project.brief.pronunciations) };
  const scenes = sceneStates((v?.scenes ?? []).sort((a, b) => a.position - b.position).map((s) => ({ key: s.scene_key, position: s.position, title: s.title, narration: s.narration, captureHash: s.capture_hash, narrationHash: s.narration_hash, onScreenText: onScreen(s.spec) })), runs, segments, brief);
  const noCta = plan.scenes.cta === "never";
  const text = videoText({ title: v?.title ?? project.name, openingLine: kit?.opening_line, closingLine: kit?.closing_line, callToAction: noCta ? "" : project.brief.callToAction, ctaKind: noCta ? "" : project.brief.ctaKind, ctaUrl: noCta ? "" : project.brief.ctaUrl, applicationUrl: project.brief.applicationUrl, narrations: (v?.scenes ?? []).map((s) => s.narration) });
  const now = { contentHash: v?.content_hash ?? null, approved: v?.status === "approved", scenes, brand: kit && { id: kit.id, revision: kit.revision }, text };

  const rows = need(renderRows);
  const videos = rows.length ? need(await db.from("artifacts").select("id,duration_ms,bytes,metadata").not("verified_at", "is", null).in("id", rows.map((r) => r.video_artifact_id))) : [];
  const renders: RenderView[] = rows.flatMap((r) => {
    const video = videos.find((a) => a.id === r.video_artifact_id), manifest = renderManifest.safeParse(r.manifest), qa = renderQa.safeParse(r.qa);
    if (!video || !manifest.success || !qa.success || !qa.data.passed) return [];
    const meta = renderMeta.safeParse(video.metadata).data;
    return [{ id: r.id, version: r.version, createdAt: r.created_at, durationMs: video.duration_ms, bytes: video.bytes, manifest: manifest.data, qa: qa.data,
      files: { video: r.video_artifact_id, poster: r.poster_artifact_id, srt: r.srt_artifact_id, vtt: r.vtt_artifact_id, script: r.script_artifact_id, storyboard: r.storyboard_artifact_id },
      sceneStartsMs: meta?.sceneStartsMs ?? [], untimedScenes: meta?.scenesWithoutCaptionTimings ?? [],
      scenes: r.storyboard_versions.scenes.sort((a, b) => a.position - b.position).map((s) => ({ key: s.scene_key, title: s.title, narration: s.narration, onScreenText: onScreen(s.spec) })),
      changes: renderChanges({ manifest: manifest.data, contentHash: r.storyboard_versions.content_hash, template: meta?.template ?? null, text: meta?.videoText ?? null }, now) }];
  });
  const jobs: JobRow[] = need(jobRows).map((j) => ({ id: j.id, kind: j.kind, status: j.status, sceneKey: j.scene_key, createdAt: j.created_at, blockedCode: j.blocked_code,
    message: z.object({ message: z.string() }).safeParse(j.error).data?.message ?? null }));
  const f = need(fundingRows)[0];
  return {
    version: v && { id: v.id, number: v.version, title: v.title, approved: v.status === "approved" }, scenes, brief, text, renders, jobs, workers,
    /** Every generation is counted, regenerations included, because each one was charged. */
    segments, funding: f ? { id: f.id, renderId: f.render_id, company: f.company_name, status: f.status, createdAt: f.created_at } : null,
  };
}
export type Production = Awaited<ReturnType<typeof loadProduction>>;

/** The caption file a finished render actually shipped with. */
export async function loadCues(ctx: LiveContext, artifactId: string): Promise<Cue[] | null> {
  const row = need(await ctx.db.from("artifacts").select("bucket,path").eq("id", artifactId).eq("kind", "captions_vtt").not("verified_at", "is", null).maybeSingle());
  const file = row && (await ctx.db.storage.from(row.bucket).download(row.path));
  return file?.data ? parseVtt(await file.data.text()) : null;
}
/** A worker missing something only matters while no other worker can do the job: `online` counts the ones that can. */
export function workerFor(p: Pick<Production, "workers">, kind: JobKind) {
  const w = p.workers.find((x) => x.kind === kind);
  return { online: w?.online ?? 0, unavailable: w && !w.online ? w.unavailable : null };
}
