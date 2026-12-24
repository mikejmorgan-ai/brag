/** Puts real recordings of the FIXTURE demo app into a project through the real queue, as the recording worker will. */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, SceneSpec } from "@brag/contracts";
import { Runner, saveArtifact, type Handlers } from "@brag/jobs";
import { findStills } from "../src/ingest/media.ts";
import { footage, readFootage, takeSpec, TAKES } from "./footage.ts";

type Client = SupabaseClient<Database>;
export interface Target { db: Client; workspaceId: string; projectId: string }
const check = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => { if (r.error || r.data === null) throw new Error(r.error?.message ?? "No data"); return r.data as NonNullable<T>; };

/** Measured the way the recording worker does. */
async function stillsOf(file: string, durationMs: number) {
  const cwd = await mkdtemp(join(tmpdir(), "brag-seed-"));
  try { return await findStills({ ffmpeg: "ffmpeg", ffprobe: "ffprobe" }, file, durationMs, { signal: AbortSignal.timeout(120_000), cwd }); } finally { await rm(cwd, { recursive: true, force: true }); }
}
export async function seedBrand(t: Target) {
  // A dark mark on a transparent ground: on this dark brand color it needs the light plate.
  const c = createCanvas(300, 90), x = c.getContext("2d");
  x.fillStyle = "#163a3a"; x.beginPath(); x.arc(45, 45, 40, 0, 7); x.fill(); x.fillRect(110, 20, 180, 18); x.fillRect(110, 52, 120, 18);
  const path = `${t.workspaceId}/${randomUUID()}.png`;
  check(await t.db.storage.from("brand").upload(path, c.toBuffer("image/png"), { contentType: "image/png" }));
  const kit = check(await t.db.from("brand_kits").insert({ workspace_id: t.workspaceId, name: "Harbor (fixture)", primary_color: "#5FD0A0", background_color: "#10201E", text_color: "#F3F7F5", opening_line: "Know where every deal stands", closing_line: "See your own pipeline in Harbor", logo_path: path }).select().single());
  check(await t.db.from("projects").update({ brand_kit_id: kit.id }).eq("id", t.projectId).select().single());
  check(await t.db.from("project_briefs").update({ application_url: "https://harbor.example", call_to_action: "Start free", pronunciations: [{ from: "Priya Nand", to: "Pree ya Nand" }] }).eq("project_id", t.projectId).select().single());
  return kit;
}
export const demoScenes = (): SceneSpec[] => TAKES.map((take) => takeSpec(take, randomUUID()));
export async function saveApproved(t: Target, scenes: SceneSpec[], parent: string | null = null): Promise<string> {
  const id = check(await t.db.rpc("save_storyboard_version", { p_project_id: t.projectId, p_parent_id: parent as string, p_storyboard: { title: "Harbor tour", conceptId: null, scenes } }));
  const r = await t.db.rpc("approve_storyboard_version", { p_version_id: id });
  if (r.error) throw new Error(r.error.message);
  return id;
}
/** scenes[i] gets the recording of TAKES[i], with the focus areas a founder would set on it. */
export async function seedRecordings(t: Target, admin: Client, versionId: string, scenes: SceneSpec[], only?: (i: number) => boolean) {
  const files = await footage(), byKey = new Map(scenes.map((s, i) => [s.sceneKey, TAKES[i]!]));
  const handlers: Handlers = { process_recording: async ({ db, job }) => {
    const take = byKey.get(job.scene_key!)!, { body, durationMs } = await readFootage(files[take.id]!);
    const a = await saveArtifact(db, job, { kind: "scene_video", body, mimeType: "video/mp4", width: 1920, height: 1080, durationMs, metadata: { stills: await stillsOf(files[take.id]!, durationMs) } });
    const s = check(await db.from("scenes").select("capture_hash").eq("storyboard_version_id", job.storyboard_version_id!).eq("scene_key", job.scene_key!).single());
    const run = check(await db.from("scene_runs").insert({ workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, storyboard_version_id: job.storyboard_version_id!, scene_key: job.scene_key!, capture_hash: s.capture_hash, mode: "guided", outcome: "passed", video_artifact_id: a.id, started_at: new Date().toISOString() }).select().single());
    check(await t.db.from("scene_framing").insert({ scene_run_id: run.id, workspace_id: t.workspaceId, focus: take.focus.map((f) => ({ highlight: false, ...f, endMs: Math.min(f.endMs, durationMs) })) }).select().single());
    return { sceneRunId: run.id, artifactId: a.id };
  } };
  const runner = new Runner({ db: admin, handlers });
  for (const [i, s] of scenes.entries()) {
    if (only && !only(i)) continue;
    const id = check(await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "process_recording", p_idempotency_key: randomUUID(), p_payload: { uploadPath: `${t.workspaceId}/${t.projectId}/fixture.webm` }, p_storyboard_version_id: versionId, p_scene_key: s.sceneKey }));
    while (check(await admin.from("jobs").select("status").eq("id", id).single()).status === "queued") await runner.runOnce();
    if (check(await admin.from("jobs").select("status").eq("id", id).single()).status !== "completed") throw new Error("Seeding a recording failed");
  }
}
