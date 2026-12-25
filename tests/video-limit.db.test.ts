import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { admin, createTenant, deleteTenant, key, type Tenant } from "./helpers";

let t: Tenant;
beforeAll(async () => { t = await createTenant({ free: true }); });
afterAll(async () => { await deleteTenant(t); });

const project = async () => {
  const p = await t.db.from("projects").insert({ workspace_id: t.workspaceId, name: "Another" }).select().single();
  if (p.error) throw p.error;
  return p.data.id;
};
const plan = (projectId: string) => t.db.rpc("enqueue_job", { p_project_id: projectId, p_kind: "plan_concepts", p_idempotency_key: key() });

describe("free account video limit", () => {
  it("covers two projects, and deleting one doesn't free its place", async () => {
    const second = await project(), third = await project();
    expect((await plan(t.projectId)).error).toBeNull();
    expect((await plan(second)).error).toBeNull();
    expect((await plan(third)).error?.message).toBe("video_limit_reached");
    expect((await plan(second)).error).toBeNull();
    expect((await admin.from("projects").delete().eq("id", second)).error).toBeNull();
    expect((await plan(third)).error?.message).toBe("video_limit_reached");
  });
});
