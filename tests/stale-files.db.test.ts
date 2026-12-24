import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { sweepFiles } from "@brag/jobs";
import { admin, createTenant, deleteTenant, type Tenant } from "./helpers.ts";

let gone: Tenant, kept: Tenant;
beforeEach(async () => { [gone, kept] = [await createTenant(), await createTenant()]; });
afterEach(async () => { await deleteTenant(gone); await deleteTenant(kept); await sweepFiles(admin); });
const put = async (bucket: string, path: string, type: string) => { expect((await admin.storage.from(bucket).upload(path, new Uint8Array([1, 2, 3]), { contentType: type })).error).toBeNull(); return path; };
const exists = async (bucket: string, path: string) => (await admin.storage.from(bucket).download(path)).error === null;
const files = async (t: Tenant) => ({ video: await put("artifacts", `${t.workspaceId}/${t.projectId}/${randomUUID()}/${randomUUID()}.mp4`, "video/mp4"), upload: await put("recordings", `${t.workspaceId}/${t.projectId}/${randomUUID()}.webm`, "video/webm") });

it("erases a deleted project's files and leaves every other project's alone", async () => {
  const a = await files(gone), b = await files(kept);
  await sweepFiles(admin);
  expect([await exists("artifacts", a.video), await exists("recordings", a.upload)]).toEqual([true, true]);
  expect((await gone.db.from("projects").delete().eq("id", gone.projectId)).error).toBeNull();
  expect(await sweepFiles(admin)).toBeGreaterThanOrEqual(2);
  expect([await exists("artifacts", a.video), await exists("recordings", a.upload)]).toEqual([false, false]);
  expect([await exists("artifacts", b.video), await exists("recordings", b.upload)]).toEqual([true, true]);
});
it("can't be called by a signed-in user", async () => {
  expect((await kept.db.rpc("stale_files", { p_limit: 10 })).error?.code).toBe("42501");
});
