import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlockedError, JobError, customerVoice, isDialogue, projectBrief, readVideoPlan, spokenScript, type JobResult, type SpeechResult, type TtsProvider } from "@brag/contracts";
import { saveArtifact, type JobContext } from "@brag/jobs";
import { loudness, probe } from "../media/probe.ts";
import { speak, voiceKey } from "@brag/contracts/rules";
import { mapToWritten } from "./align.ts";
import { speakDialogue } from "./dialogue.ts";
import { ttsUnavailable } from "./provider.ts";

export interface VoiceDeps { provider: () => TtsProvider | null }
export const PREVIEW_TEXT = "Here's how your walkthrough will sound. Each step gets a clear explanation, right when it appears on screen.";
/** Asks for the voice list without naming a voice: the worker previews the first one it finds. */
export const DEFAULT_VOICE = "default";
const pairs = projectBrief.shape.pronunciations.catch([]);

function need(deps: VoiceDeps): TtsProvider {
  const p = deps.provider();
  if (!p) throw new BlockedError(ttsUnavailable() ?? "missing_tts_credentials");
  return p;
}

/** Duration comes from the file itself, never from the provider or an estimate. */
async function measure(speech: SpeechResult, signal: AbortSignal): Promise<number> {
  const dir = await mkdtemp(join(tmpdir(), "brag-media-voice-"));
  try {
    const file = join(dir, speech.mimeType === "audio/wav" ? "voice.wav" : "voice.mp3");
    await writeFile(file, speech.audio);
    const p = await probe(file, signal);
    if (!p.audio || p.durationMs < 200) throw new JobError("tts_bad_response", "The voice provider sent back something Brag couldn't use.", true);
    if ((await loudness(file, signal)).integrated === null) throw new JobError("tts_silent", "The generated narration was silent.", true);
    return p.durationMs;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export const previewVoiceHandler = (deps: VoiceDeps) => async (ctx: JobContext<"preview_voice">): Promise<JobResult<"preview_voice">> => {
  const provider = need(deps);
  const { db, job, signal, log } = ctx;
  await log("voice.listing", "Reading the available voices");
  const voices = await provider.listVoices(signal);
  if (!voices.length) throw new JobError("tts_no_voices", "The voice provider account has no voices to choose from.");
  const voice = ctx.payload.voiceId === DEFAULT_VOICE ? voices[0]! : voices.find((v) => v.id === ctx.payload.voiceId);
  if (!voice) throw new JobError("tts_voice_unavailable", "That voice isn't available any more. Choose another one.");
  await log("voice.preview", `Generating a sample of ${voice.name}`);
  const speech = await provider.synthesize({ text: PREVIEW_TEXT, voiceId: voice.id, signal });
  const durationMs = await measure(speech, signal);
  signal.throwIfAborted();
  // The web app has no provider key, so the voice list travels with this verified file.
  const a = await saveArtifact(db, job, { kind: "voice_preview", body: speech.audio, mimeType: speech.mimeType, durationMs,
    metadata: { provider: provider.id, voiceId: voice.id, voiceName: voice.name, characters: speech.characters, estimatedCostUsd: speech.estimatedCostUsd, config: speech.config,
      voices: voices.slice(0, 300).map(({ id, name, language }) => ({ id, name, language })) } });
  return { artifactId: a.id };
};

export const synthesizeVoiceHandler = (deps: VoiceDeps) => async (ctx: JobContext<"synthesize_voice">): Promise<JobResult<"synthesize_voice">> => {
  const provider = need(deps);
  const { db, job, signal, log } = ctx;
  if (!job.storyboard_version_id || !job.scene_key) throw new JobError("invalid_payload", "This job's settings are invalid.");
  const [scene, brief] = await Promise.all([
    db.from("scenes").select("title,narration,narration_hash,storyboard_versions!inner(status,project_id)").eq("storyboard_version_id", job.storyboard_version_id)
      .eq("scene_key", job.scene_key).eq("workspace_id", job.workspace_id).maybeSingle(),
    db.from("project_briefs").select("pronunciations,video_plan").eq("project_id", job.project_id).eq("workspace_id", job.workspace_id).maybeSingle(),
  ]);
  const s = scene.data, version = s?.storyboard_versions;
  if (!s || !version || version.project_id !== job.project_id) throw new JobError("scene_missing", "That scene doesn't exist in this project.");
  if (version.status !== "approved") throw new JobError("storyboard_not_approved", "The script changed after this was requested. Approve it and try again.");
  if (!s.narration.trim()) throw new JobError("no_narration", "This scene has no narration to speak.");
  const plan = readVideoPlan(brief.data?.video_plan), customerVoiceId = plan.customerVoiceId;
  const voiceId = plan.sceneVoices[job.scene_key] || ctx.payload.voiceId, written = spokenScript(s.narration);
  const rules = pairs.parse(brief.data?.pronunciations), { text, spans } = speak(written, rules);
  await log("voice.requested", `Generating narration for "${s.title}" (${[...text].length} characters)`);
  let speech: SpeechResult, durationMs: number, alignment;
  if (isDialogue(s.narration)) {
    const made = await speakDialogue(provider, { narration: s.narration, rules, presenterVoiceId: voiceId, customerVoiceId: customerVoice(customerVoiceId, voiceId), signal });
    ({ speech, alignment } = made);
    durationMs = await measure(speech, signal);
  } else {
    speech = await provider.synthesize({ text, voiceId, signal });
    durationMs = await measure(speech, signal);
    alignment = mapToWritten(written, text, spans, speech.alignment);
  }
  const voices = voiceKey(s.narration, voiceId, customerVoiceId);
  await log("voice.measured", `The narration is ${(durationMs / 1000).toFixed(1)} seconds long${alignment ? "" : ". The provider sent no usable word timings, so this scene can't have timed captions"}`, {}, alignment ? "info" : "warn");
  signal.throwIfAborted();
  const a = await saveArtifact(db, job, { kind: "voice_audio", body: speech.audio, mimeType: speech.mimeType, durationMs, metadata: { provider: provider.id, voiceId: voices } });
  signal.throwIfAborted();
  const { data, error } = await db.from("voiceover_segments").insert({
    workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, storyboard_version_id: job.storyboard_version_id, scene_key: job.scene_key,
    narration_hash: s.narration_hash, input_text: text, provider: provider.id, voice_id: voices, provider_config: speech.config, artifact_id: a.id, duration_ms: durationMs,
    alignment, alignment_source: alignment ? "provider" : null, characters: speech.characters, estimated_cost_usd: speech.estimatedCostUsd,
  }).select("id").single();
  if (error) throw new JobError("segment_record_failed", "The narration couldn't be recorded.", true);
  return { segmentId: data.id, artifactId: a.id };
};
