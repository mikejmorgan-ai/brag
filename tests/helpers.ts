import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database, SceneSpec } from "@brag/contracts";
import { sceneSpec } from "@brag/contracts";

const url = process.env.SUPABASE_URL ?? "", secret = process.env.SUPABASE_SECRET_KEY ?? "", pub = process.env.SUPABASE_PUBLISHABLE_KEY ?? "";
// These tests create and delete users. Refuse anything but the local stack.
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) throw new Error("Database tests need the local stack: pnpm db:start && pnpm env:local");
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
export const admin = createClient<Database>(url, secret, opts);
export const anon = () => createClient<Database>(url, pub, opts);

export interface Tenant { db: SupabaseClient<Database>; userId: string; workspaceId: string; projectId: string }
/** Test tenants are invited (no video limit) unless a test asks for a free account. */
export async function createTenant({ free = false } = {}): Promise<Tenant> {
  const email = `t-${randomUUID()}@brag.test`, password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  if (!free) { const i = await admin.rpc("invite_account", { p_email: email }); if (i.error) throw i.error; }
  const db = anon();
  const s = await db.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  const ws = await db.rpc("ensure_workspace");
  if (ws.error) throw ws.error;
  const p = await db.from("projects").insert({ workspace_id: ws.data, name: "Test project" }).select().single();
  if (p.error) throw p.error;
  const b = await db.from("project_briefs").insert({ project_id: p.data.id, workspace_id: ws.data });
  if (b.error) throw b.error;
  return { db, userId: data.user.id, workspaceId: ws.data, projectId: p.data.id };
}
export async function deleteTenant(t: Tenant) {
  await admin.from("workspaces").delete().eq("id", t.workspaceId);
  await admin.auth.admin.deleteUser(t.userId);
}
export function scene(over: Partial<SceneSpec> = {}): SceneSpec {
  return sceneSpec.parse({
    sceneKey: randomUUID(), title: "Open contacts", goal: "Show the contact list",
    start: { url: "http://127.0.0.1:4600/" }, estimatedSeconds: 6, mode: "automated", narration: "Your contacts, in one place.",
    actions: [{ kind: "click", target: { by: "role", role: "link", name: "Contacts" } }],
    completion: [{ kind: "assertVisible", target: { by: "role", role: "heading", name: "Contacts" } }],
    ...over,
  });
}
export async function saveBoard(t: Tenant, scenes: SceneSpec[], parent: string | null = null, title = "Tour") {
  return t.db.rpc("save_storyboard_version", { p_project_id: t.projectId, p_parent_id: parent as string, p_storyboard: { title, conceptId: null, scenes } });
}
export const key = () => randomUUID();
