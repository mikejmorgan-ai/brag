import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BlockedError, JobError, type Json, type SpeechResult, type TtsProvider, type Voice } from "@brag/contracts";
import { loadArtifact, saveArtifact, type JobContext } from "@brag/jobs";
import { probe, withTemp } from "../ffmpeg.ts";
import { readBrief } from "../inputs.ts";
import { alignWritten, speak } from "../pronounce.ts";

export type Speaker = TtsProvider & { config(): SpeechResult["config"] };
/** Preview payload that means "whichever voice comes first". Used to fetch the list before anyone has chosen. */
export const ANY_VOICE = "any";
export const PREVIEW_TEXT = "Here's how your walkthrough will sound. One task, from start to finish.";

const stable = (o: unknown) => JSON.stringify(Object.entries((o ?? {}) as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)));
function refuseFixture(tts: Speaker, production: boolean) { if (production && tts.id === "fixture") throw new BlockedError("missing_tts_credentials"); }
/** Length of the real file. Providers don't report it reliably. */
const measure = (r: SpeechResult, signal: AbortSignal) => withTemp(async (dir) => {
  const file = join(dir, r.mimeType === "audio/wav" ? "voice.wav" : "voice.mp3");
  await writeFile(file, r.audio);
  const p = await probe(file, signal);
  if (!p?.audio || p.durationMs < 100) throw new JobError("voice_unplayable", "The voice provider returned audio that can't be played. Try again.", true);
  return p.durationMs;
});

export const synthesizeHandler = (tts: Speaker, o: { production: boolean }) => async ({ db, job, payload, signal, log }: JobContext<"synthesize_voice">) => {
  refuseFixture(tts, o.production);
  const { data: scene } = await db.from("scenes").select("scene_key,title,narration,narration_hash").eq("workspace_id", job.workspace_id)
    .eq("storyboard_version_id", job.storyboard_version_id ?? "").eq("scene_key", job.scene_key ?? "").maybeSingle();
  if (!scene) throw new JobError("scene_not_found", "That scene isn't in the approved script.");
  if (!scene.narration.trim()) throw new JobError("no_narration", "This scene has no script to narrate.");
  const { pronunciations } = await readBrief(db, job), spoken = speak(scene.narration, pronunciations), config = tts.config();

  // The same words, voice and settings are never paid for twice.
  const { data: earlier } = await db.from("voiceover_segments").select("id,artifact_id,provider_config,duration_ms").eq("workspace_id", job.workspace_id).eq("project_id", job.project_id)
    .eq("scene_key", scene.scene_key).eq("narration_hash", scene.narration_hash).eq("input_text", spoken.text).eq("voice_id", payload.voiceId).eq("provider", tts.id).order("created_at", { ascending: false });
  const match = earlier?.find((e) => stable(e.provider_config) === stable(config));
  if (match) {
    await log("voice.reused", "This narration was already generated, so it was reused at no cost");
    const { row, body } = await loadArtifact(db, job, match.artifact_id);
    // Completion needs a verified file from this job, so the same audio is filed under it too.
    const copy = await saveArtifact(db, job, { kind: "voice_audio", body, mimeType: row.mime_type, durationMs: match.duration_ms, metadata: { reusedFrom: row.id } });
    return { segmentId: match.id, artifactId: copy.id };
  }

  await log("voice.request", `Generating narration for “${scene.title}”`);
  const r = await tts.synthesize({ text: spoken.text, voiceId: payload.voiceId, signal });
  signal.throwIfAborted();
  const durationMs = await measure(r, signal), words = r.alignment && alignWritten(scene.narration, spoken, r.alignment);
  if (!words || words.words.at(-1)!.endMs > durationMs + 250) throw new JobError("timings_missing", "The voice provider didn't return usable word timings, so captions couldn't be made. Try again.", true);
  const artifact = await saveArtifact(db, job, { kind: "voice_audio", body: r.audio, mimeType: r.mimeType, durationMs, metadata: { provider: tts.id } });
  const { data: segment, error } = await db.from("voiceover_segments").insert({
    workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, storyboard_version_id: job.storyboard_version_id!, scene_key: scene.scene_key, narration_hash: scene.narration_hash,
    input_text: spoken.text, provider: tts.id, voice_id: payload.voiceId, provider_config: r.config as Json & object, artifact_id: artifact.id, duration_ms: durationMs, alignment: words, alignment_source: "provider",
    characters: r.characters, estimated_cost_usd: r.estimatedCostUsd,
  }).select("id").single();
  if (error) throw new JobError("voice_not_saved", "The narration couldn't be recorded.", true);
  return { segmentId: segment.id, artifactId: artifact.id };
};

/**
 * Speaks one short line and files the provider's voice list with it. The web app never holds the provider's key, so
 * this private file is how it learns which voices exist.
 */
export const previewHandler = (tts: Speaker, o: { production: boolean }) => async ({ db, job, payload, signal, log }: JobContext<"preview_voice">) => {
  refuseFixture(tts, o.production);
  const voices: Voice[] = (await tts.listVoices(signal)).slice(0, 200);
  const voice = payload.voiceId === ANY_VOICE ? voices[0] : voices.find((v) => v.id === payload.voiceId);
  if (!voice) throw new JobError("voice_not_found", voices.length ? "That voice isn't available anymore. Choose another one." : "The voice provider has no voices on this account.");
  await log("voice.preview", `Making a sample of ${voice.name}`);
  const r = await tts.synthesize({ text: PREVIEW_TEXT, voiceId: voice.id, signal });
  const durationMs = await measure(r, signal);
  const artifact = await saveArtifact(db, job, { kind: "voice_preview", body: r.audio, mimeType: r.mimeType, durationMs,
    metadata: { provider: tts.id, voiceId: voice.id, config: r.config, voices: voices.map(({ id, name, language }) => ({ id, name, language })) } });
  return { artifactId: artifact.id };
};
