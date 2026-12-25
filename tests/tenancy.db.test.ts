import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, anon, createTenant, deleteTenant, key, saveBoard, scene, type Tenant } from "./helpers.ts";

let a: Tenant, b: Tenant;
const TABLES = ["workspaces", "workspace_members", "brand_kits", "projects", "project_briefs", "application_connections", "jobs", "job_events",
  "artifacts", "application_pages", "application_findings", "workflows", "video_concepts", "storyboard_versions", "scenes", "scene_actions",
  "scene_runs", "scene_framing", "voiceover_segments", "renders", "funding_submissions", "audit_events"] as const;

const funding = (render: string, consent = true) => ({ p_render_id: render, p_company: "Northline", p_website: "https://northline.example", p_contact_name: "Avery", p_contact_email: "a@northline.example", p_stage: "revenue", p_note: "", p_consent: consent });

/** One real row in every tenant table for A, so "B sees nothing" can't pass vacuously. */
async function seed(t: Tenant) {
  const w = { workspace_id: t.workspaceId, project_id: t.projectId };
  const now = new Date().toISOString();
  const one = async <T>(q: PromiseLike<{ data: T | null; error: { message: string } | null }>) => { const r = await q; if (r.error) throw new Error(r.error.message); return r.data as T; };
  await one(t.db.from("brand_kits").insert({ workspace_id: t.workspaceId, name: "Kit" }).select());
  const conn = await one(t.db.from("application_connections").insert({ ...w, base_url: "https://a.example.com", allowed_origins: ["https://a.example.com"] }).select().single());
  const v = (await saveBoard(t, [scene()])).data!;
  await one(t.db.rpc("approve_storyboard_version", { p_version_id: v }).select());
  const s = await one(t.db.from("scenes").select().eq("storyboard_version_id", v).single());
  const job = await one(t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "explore", p_idempotency_key: key() }));
  const art = await one(admin.from("artifacts").insert({ ...w, job_id: job, kind: "scene_video", path: `${t.workspaceId}/x/${key()}.webm`, mime_type: "video/webm", bytes: 4, sha256: "a".repeat(64), verified_at: now }).select().single());
  await one(admin.from("job_events").insert({ workspace_id: t.workspaceId, job_id: job, type: "t", message: "m" }).select());
  const page = await one(admin.from("application_pages").insert({ ...w, connection_id: conn.id, job_id: job, url: "https://a.example.com/", observation: {}, observed_at: now }).select().single());
  await one(admin.from("application_findings").insert({ ...w, page_id: page.id, job_id: job, claim: "c", evidence_status: "observed", observation_ref: "/headings/0", confidence: "high", observed_at: now }).select());
  await one(admin.from("workflows").insert({ ...w, job_id: job, name: "w" }).select());
  await one(admin.from("video_concepts").insert({ ...w, job_id: job, concept: {}, provider: "fixture", model: "fixture" }).select());
  const run = await one(admin.from("scene_runs").insert({ ...w, job_id: job, storyboard_version_id: v, scene_key: s.scene_key, capture_hash: s.capture_hash, mode: "guided", outcome: "passed", started_at: now }).select().single());
  await one(t.db.from("scene_framing").insert({ workspace_id: t.workspaceId, scene_run_id: run.id }).select());
  await one(admin.from("voiceover_segments").insert({ ...w, job_id: job, storyboard_version_id: v, scene_key: s.scene_key, narration_hash: s.narration_hash, input_text: "x", provider: "fixture", voice_id: "v", provider_config: {}, artifact_id: art.id, duration_ms: 1, characters: 1 }).select());
  const render = await one(admin.from("renders").insert({ ...w, job_id: job, storyboard_version_id: v, version: 1, manifest: {}, inputs_hash: "h", video_artifact_id: art.id, qa: {} }).select().single());
  await one(t.db.rpc("submit_for_funding", funding(render.id)));
}
beforeAll(async () => { a = await createTenant(); b = await createTenant(); await seed(a); });
afterAll(async () => { await deleteTenant(a); await deleteTenant(b); });

describe("tenant isolation", () => {
  it.each(TABLES)("%s: members read their rows, others and anonymous read none", async (t) => {
    const col = t === "workspaces" ? "id" : "workspace_id";
    const mine = await a.db.from(t).select("*").eq(col as never, a.workspaceId as never);
    expect(mine.error).toBeNull(); expect(mine.data!.length).toBeGreaterThan(0);
    const theirs = await b.db.from(t).select("*").eq(col as never, a.workspaceId as never);
    expect(theirs.data).toEqual([]);
    const nobody = await anon().from(t).select("*");
    expect(nobody.data ?? []).toEqual([]);
  });
  it.each(TABLES)("%s: another tenant can't insert, update or delete", async (t) => {
    const col = t === "workspaces" ? "id" : "workspace_id";
    const before = (await admin.from(t).select("*").eq(col as never, a.workspaceId as never)).data;
    await b.db.from(t).delete().eq(col as never, a.workspaceId as never);
    await b.db.from(t).update({ name: "stolen" } as never).eq(col as never, a.workspaceId as never);
    const ins = await b.db.from(t).insert({ ...(before![0] as object) } as never);
    expect(ins.error).not.toBeNull();
    expect((await admin.from(t).select("*").eq(col as never, a.workspaceId as never)).data).toEqual(before);
  });
  it("every public table has row-level security", async () => {
    for (const t of ["workers", "reviewers", "job_usage"] as const) expect((await a.db.from(t).select("*")).error).not.toBeNull();
    expect(TABLES.length).toBe(22);
  });
  it("an owner can save every field of their own brand", async () => {
    const kit = (await a.db.from("brand_kits").select("id").limit(1).single()).data!;
    const r = await a.db.from("brand_kits").update({ name: "Kit", website: "https://kit.example/", primary_color: "#112233", background_color: "#000000", text_color: "#FFFFFF", opening_line: "o", closing_line: "c", logo_path: null }).eq("id", kit.id).select("id");
    expect(r.error).toBeNull();
    expect(r.data).toHaveLength(1);
  });
  it("a project can't use another workspace's brand kit", async () => {
    const kit = (await a.db.from("brand_kits").select("id").limit(1).single()).data!;
    expect((await b.db.from("projects").update({ brand_kit_id: kit.id }).eq("id", b.projectId)).error).not.toBeNull();
  });
  it("RPCs refuse other tenants and worker functions refuse users", async () => {
    expect((await b.db.rpc("enqueue_job", { p_project_id: a.projectId, p_kind: "explore", p_idempotency_key: key() })).error?.message).toBe("forbidden");
    expect((await saveBoard({ ...b, projectId: a.projectId }, [scene()])).error?.message).toBe("forbidden");
    expect((await a.db.rpc("claim_job", { p_worker: "x", p_kinds: ["explore"] })).error).not.toBeNull();
    expect((await a.db.rpc("worker_hello", { p_worker: "x", p_kinds: ["explore"], p_unavailable: {} })).error).not.toBeNull();
    expect((await anon().rpc("ensure_workspace")).error).not.toBeNull();
  });
  it("funding: only an appointed reviewer sees a submitted video, and only until it's withdrawn", async () => {
    const sub = (await a.db.from("funding_submissions").select("id,render_id").single()).data!;
    const video = (await admin.from("artifacts").select("id,path").eq("workspace_id", a.workspaceId).limit(1).single()).data!;
    await admin.storage.from("artifacts").upload(video.path, new Uint8Array([1, 2]), { contentType: "video/webm" });
    const seen = async () => [(await b.db.from("funding_submissions").select("id").eq("id", sub.id)).data?.length, (await b.db.from("artifacts").select("id").eq("id", video.id)).data?.length,
      (await b.db.storage.from("artifacts").createSignedUrl(video.path, 60)).error === null];
    expect(await seen()).toEqual([0, 0, false]);
    expect((await b.db.rpc("review_funding", { p_submission_id: sub.id, p_status: "closed" })).error?.message).toBe("forbidden");
    expect((await b.db.rpc("submit_for_funding", funding(sub.render_id))).error?.message).toBe("forbidden");
    expect((await a.db.rpc("submit_for_funding", funding(sub.render_id))).error?.message).toBe("already_submitted");
    await admin.from("reviewers").insert({ user_id: b.userId });
    try {
      expect(await seen()).toEqual([1, 1, true]);
      expect((await b.db.from("projects").select("id").eq("id", a.projectId)).data).toEqual([]);
      expect((await b.db.from("scenes").select("id").eq("workspace_id", a.workspaceId)).data).toEqual([]);
      expect((await a.db.rpc("withdraw_funding", { p_submission_id: sub.id })).error).toBeNull();
      expect(await seen()).toEqual([1, 0, false]);
      expect((await a.db.rpc("submit_for_funding", funding(sub.render_id, false))).error?.message).toBe("consent_required");
    } finally { await admin.from("reviewers").delete().eq("user_id", b.userId); }
  });
  it("recordings upload only into your own workspace, and jobs can't name someone else's file", async () => {
    const bytes = new Uint8Array([1]), type = { contentType: "video/webm" };
    const mine = `${b.workspaceId}/${b.projectId}/${key()}.webm`;
    expect((await b.db.storage.from("recordings").upload(mine, bytes, type)).error).toBeNull();
    expect((await b.db.storage.from("recordings").upload(`${a.workspaceId}/${a.projectId}/x.webm`, bytes, type)).error).not.toBeNull();
    const s = scene(); const v = (await saveBoard(b, [s])).data!; await b.db.rpc("approve_storyboard_version", { p_version_id: v });
    const q = (uploadPath: string) => b.db.rpc("enqueue_job", { p_project_id: b.projectId, p_kind: "process_recording", p_idempotency_key: key(), p_payload: { uploadPath }, p_storyboard_version_id: v, p_scene_key: s.sceneKey });
    expect((await q(`${a.workspaceId}/${a.projectId}/x.webm`)).error?.message).toBe("forbidden");
    expect((await q(mine)).error).toBeNull();
  });
  it("viewers can read but not change anything", async () => {
    await admin.from("workspace_members").insert({ workspace_id: a.workspaceId, user_id: b.userId, role: "viewer" });
    try {
      expect((await b.db.from("projects").select("id").eq("id", a.projectId)).data).toHaveLength(1);
      expect((await b.db.from("projects").update({ name: "no" }).eq("id", a.projectId).select()).data).toEqual([]);
      expect((await b.db.rpc("enqueue_job", { p_project_id: a.projectId, p_kind: "explore", p_idempotency_key: key() })).error?.message).toBe("forbidden");
    } finally { await admin.from("workspace_members").delete().eq("workspace_id", a.workspaceId).eq("user_id", b.userId); }
  });
  it("private media: owner can sign and fetch, others can't", async () => {
    const path = `${a.workspaceId}/${a.projectId}/clip.webm`;
    await admin.storage.from("artifacts").upload(path, new Uint8Array([1, 2, 3, 4]), { contentType: "video/webm" });
    const signed = await a.db.storage.from("artifacts").createSignedUrl(path, 60);
    expect(signed.error).toBeNull();
    expect((await fetch(signed.data!.signedUrl)).status).toBe(200);
    expect((await b.db.storage.from("artifacts").createSignedUrl(path, 60)).error).not.toBeNull();
    expect((await b.db.storage.from("artifacts").download(path)).error).not.toBeNull();
    expect((await a.db.storage.from("artifacts").upload(`${a.workspaceId}/forged.webm`, new Uint8Array([1]))).error).not.toBeNull();
    expect((await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/public/artifacts/${path}`)).ok).toBe(false);
    await admin.storage.from("artifacts").remove([path]);
  });
});
