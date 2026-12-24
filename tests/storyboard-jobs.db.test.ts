import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BlockedError, DAILY_LIMITS, JobError } from "@brag/contracts";
import { Runner, saveArtifact, type Handlers } from "@brag/jobs";
import { admin, createTenant, deleteTenant, key, saveBoard, scene, type Tenant } from "./helpers.ts";

let t: Tenant;
beforeEach(async () => { t = await createTenant(); });
afterEach(async () => { await deleteTenant(t); });
const enqueue = (kind: "explore" | "capture_scene" | "plan_concepts", version?: string, sceneKey?: string, k = key(), payload = {}) =>
  t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: kind, p_idempotency_key: k, p_payload: payload, p_storyboard_version_id: version, p_scene_key: sceneKey });
const job = async (id: string) => (await admin.from("jobs").select().eq("id", id).single()).data!;
const runner = (handlers: Handlers, extra = {}) => new Runner({ db: admin, handlers, ...extra });

describe("storyboard versions", () => {
  it("approval belongs to one version and a later edit withdraws it", async () => {
    const s = scene();
    const v1 = (await saveBoard(t, [s])).data!;
    expect((await enqueue("capture_scene", v1, s.sceneKey)).error?.message).toBe("storyboard_not_approved");
    expect((await t.db.rpc("approve_storyboard_version", { p_version_id: v1 })).error).toBeNull();
    const queued = (await enqueue("capture_scene", v1, s.sceneKey)).data!;
    expect(queued).toBeTruthy();

    const v2 = (await saveBoard(t, [{ ...s, narration: "New words." }], v1)).data!;
    expect(v2).not.toBe(v1);
    expect((await job(queued)).status).toBe("canceled");
    const rows = (await t.db.from("storyboard_versions").select("id,status").order("version")).data;
    expect(rows).toEqual([{ id: v1, status: "superseded" }, { id: v2, status: "draft" }]);
    expect((await enqueue("capture_scene", v1, s.sceneKey)).error?.message).toBe("storyboard_not_approved");
    expect((await t.db.rpc("approve_storyboard_version", { p_version_id: v1 })).error?.message).toBe("not_latest_version");
  });
  it("hashes change only for what each edit affects", async () => {
    const s = scene();
    const v1 = (await saveBoard(t, [s])).data!;
    const v2 = (await saveBoard(t, [{ ...s, narration: "Changed." }], v1)).data!;
    const v3 = (await saveBoard(t, [{ ...s, narration: "Changed.", actions: [...s.actions, { kind: "scroll", deltaY: 200 }] }], v2)).data!;
    const h = async (v: string) => (await t.db.from("scenes").select("capture_hash,narration_hash").eq("storyboard_version_id", v).single()).data!;
    const [a, b, c] = [await h(v1), await h(v2), await h(v3)];
    expect(b.capture_hash).toBe(a.capture_hash); expect(b.narration_hash).not.toBe(a.narration_hash);
    expect(c.capture_hash).not.toBe(b.capture_hash); expect(c.narration_hash).toBe(b.narration_hash);
  });
  it("saved content can't be changed, even with elevated credentials", async () => {
    const v = (await saveBoard(t, [scene()])).data!;
    expect((await t.db.from("scenes").update({ narration: "x" }).eq("storyboard_version_id", v)).error).not.toBeNull();
    for (const r of [
      await admin.from("scenes").update({ narration: "x" }).eq("storyboard_version_id", v),
      await admin.from("scenes").delete().eq("storyboard_version_id", v),
      await admin.from("scene_actions").update({ position: 9 }).eq("workspace_id", t.workspaceId),
      await admin.from("storyboard_versions").update({ title: "x" }).eq("id", v),
    ]) expect(r.error?.message).toBe("storyboard content is immutable");
  });
  it("rejects a stale editor and foreign evidence; an unchanged save is a no-op", async () => {
    const s = scene();
    const v1 = (await saveBoard(t, [s])).data!;
    expect((await saveBoard(t, [s], v1)).data).toBe(v1);
    await saveBoard(t, [{ ...s, title: "B" }], v1);
    expect((await saveBoard(t, [{ ...s, title: "C" }], v1)).error?.message).toBe("stale_parent");
    const other = await createTenant();
    expect((await saveBoard(other, [scene({ evidenceIds: [key()] })])).error?.message).toBe("unknown_evidence");
    await deleteTenant(other);
  });
  it("deleting a project removes its storyboards", async () => {
    await saveBoard(t, [scene()]);
    expect((await t.db.from("projects").delete().eq("id", t.projectId)).error).toBeNull();
    expect((await admin.from("scenes").select("id").eq("workspace_id", t.workspaceId)).data).toEqual([]);
  });
});

describe("daily allowance", () => {
  it("stops at the limit published in the contracts", async () => {
    for (let i = 0; i < DAILY_LIMITS.explore; i++) expect((await enqueue("explore")).error).toBeNull();
    expect((await enqueue("explore")).error?.message).toBe("daily_limit_reached");
    await admin.from("jobs").delete().eq("workspace_id", t.workspaceId);
    expect((await enqueue("explore")).error?.message).toBe("daily_limit_reached");
  });
});

describe("jobs", () => {
  it("same idempotency key returns the same job", async () => {
    const k = key();
    const [x, y] = await Promise.all([enqueue("plan_concepts", undefined, undefined, k), enqueue("plan_concepts", undefined, undefined, k)]);
    expect(x.data).toBeTruthy(); expect(x.data).toBe(y.data);
  });
  it("two workers never claim the same job", async () => {
    await enqueue("plan_concepts");
    const c = (w: string) => admin.rpc("claim_job", { p_worker: w, p_kinds: ["plan_concepts"] });
    const r = await Promise.all([c("w1"), c("w2"), c("w3")]);
    expect(r.flatMap((x) => x.data ?? []).filter((j) => j.workspace_id === t.workspaceId)).toHaveLength(1);
  });
  it("completed needs a verified artifact for captures", async () => {
    const s = scene(); const v = (await saveBoard(t, [s])).data!;
    await t.db.rpc("approve_storyboard_version", { p_version_id: v });
    const id = (await enqueue("capture_scene", v, s.sceneKey)).data!;
    await runner({ capture_scene: async () => ({ sceneRunId: key(), artifactId: key() }) }).runOnce();
    expect((await job(id)).status).not.toBe("completed");
    const again = (await enqueue("capture_scene", v, s.sceneKey)).data!;
    await runner({ capture_scene: async ({ db, job }) => ({ sceneRunId: key(), artifactId: (await saveArtifact(db, job, { kind: "scene_video", body: new Uint8Array([1, 2]), mimeType: "video/webm" })).id }) }).runOnce();
    expect((await job(again)).status).toBe("completed");
  });
  it("missing dependency is blocked, known errors fail, retryable errors requeue then fail", async () => {
    const b = (await enqueue("plan_concepts")).data!;
    await runner({ plan_concepts: async () => { throw new BlockedError("missing_llm_credentials"); } }).runOnce();
    expect(await job(b)).toMatchObject({ status: "blocked", blocked_code: "missing_llm_credentials", result: null });

    const f = (await enqueue("plan_concepts")).data!;
    const bad = runner({ plan_concepts: async () => { throw new JobError("rate_limited", "Provider is busy.", true); } });
    await bad.runOnce(); expect((await job(f)).status).toBe("queued");
    await bad.runOnce(); expect(await job(f)).toMatchObject({ status: "failed", attempt: 2, error: { code: "rate_limited" } });
  });
  it("unexpected errors don't leak internals to users", async () => {
    const id = (await enqueue("plan_concepts")).data!;
    const r = runner({ plan_concepts: async () => { throw new Error("key sk-secret-123 rejected"); } });
    await r.runOnce(); await r.runOnce();
    const ev = (await t.db.from("job_events").select("message,data").eq("job_id", id)).data;
    expect(JSON.stringify([await job(id), ev])).not.toContain("sk-secret");
  });
  it("cancel stops running work and is never reported as completed", async () => {
    const id = (await enqueue("plan_concepts")).data!;
    let aborted = false;
    const run = runner({ plan_concepts: async ({ signal }) => { await t.db.rpc("cancel_job", { p_job_id: id }); await new Promise<void>((r) => signal.addEventListener("abort", () => { aborted = true; r(); })); return { conceptIds: [key()] }; } }, { leaseSeconds: 5 }).runOnce();
    await run;
    expect(aborted).toBe(true); expect((await job(id)).status).toBe("canceled");
  });
  it("a lost worker's expired lease is reclaimed, and the old worker can't finish it", async () => {
    const id = (await enqueue("plan_concepts")).data!;
    const first = (await admin.rpc("claim_job", { p_worker: "dead", p_kinds: ["plan_concepts"] })).data![0]!;
    await admin.from("jobs").update({ lease_expires_at: new Date(Date.now() - 1000).toISOString() }).eq("id", id);
    const second = (await admin.rpc("claim_job", { p_worker: "alive", p_kinds: ["plan_concepts"] })).data![0]!;
    expect(second.id).toBe(id); expect(second.attempt).toBe(2);
    expect((await admin.rpc("finish_job", { p_job_id: id, p_worker: "dead", p_attempt: first.attempt, p_status: "completed", p_result: {} })).error?.message).toBe("lease_lost");
  });
});
