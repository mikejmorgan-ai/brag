import { createHash, randomUUID } from "node:crypto";
import { JobError } from "@brag/contracts";
import type { Database, Json } from "@brag/contracts";
import type { Db } from "./client.ts";

type Job = Database["public"]["Tables"]["jobs"]["Row"];
const EXT: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "video/webm": "webm", "video/mp4": "mp4", "audio/mpeg": "mp3", "audio/wav": "wav",
  "application/x-subrip": "srt", "text/vtt": "vtt", "text/plain": "txt", "application/json": "json",
};
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

export interface ArtifactInput {
  kind: string; body: Uint8Array; mimeType: string;
  width?: number; height?: number; durationMs?: number;
  sceneKey?: string; metadata?: Json;
}

/**
 * Uploads privately, downloads the stored object again, compares checksums, and only then records the
 * artifact as verified. Media must already have been probed for playability by the caller.
 */
export async function saveArtifact(db: Db, job: Job, input: ArtifactInput) {
  const ext = EXT[input.mimeType];
  if (!ext) throw new JobError("artifact_type", `Unsupported artifact type ${input.mimeType}.`);
  if (input.body.byteLength === 0) throw new JobError("artifact_empty", "The generated file was empty.");
  const id = randomUUID();
  const path = `${job.workspace_id}/${job.project_id}/${job.id}/${id}.${ext}`;
  const bucket = db.storage.from("artifacts");
  const up = await bucket.upload(path, input.body, { contentType: input.mimeType, upsert: false });
  if (up.error) throw new JobError("upload_failed", "The file couldn't be stored.", true);
  const back = await bucket.download(path);
  const digest = sha(input.body);
  if (back.error || sha(new Uint8Array(await back.data.arrayBuffer())) !== digest) {
    await bucket.remove([path]);
    throw new JobError("upload_unverified", "The stored file didn't match what was generated.", true);
  }
  const { data, error } = await db.from("artifacts").insert({
    id, workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, kind: input.kind, path,
    mime_type: input.mimeType, bytes: input.body.byteLength, sha256: digest,
    width: input.width ?? null, height: input.height ?? null, duration_ms: input.durationMs ?? null,
    storyboard_version_id: job.storyboard_version_id, scene_key: input.sceneKey ?? job.scene_key,
    metadata: input.metadata ?? {}, verified_at: new Date().toISOString(),
  }).select().single();
  if (error) { await bucket.remove([path]); throw new JobError("artifact_record_failed", "The file couldn't be recorded.", true); }
  return data;
}

/** Loads by artifact id, scoped to the job's own project. Callers never pass URLs or storage paths. */
export async function loadArtifact(db: Db, job: Job, artifactId: string) {
  const { data: row } = await db.from("artifacts").select().eq("id", artifactId)
    .eq("workspace_id", job.workspace_id).eq("project_id", job.project_id).not("verified_at", "is", null).maybeSingle();
  if (!row) throw new JobError("artifact_missing", "A file this job needs doesn't exist in this project.");
  const { data, error } = await db.storage.from("artifacts").download(row.path);
  if (error) throw new JobError("artifact_missing", "A file this job needs couldn't be read.", true);
  const body = new Uint8Array(await data.arrayBuffer());
  if (sha(body) !== row.sha256) throw new JobError("artifact_corrupt", "A stored file failed its integrity check.");
  return { row, body };
}
