/**
 * For the web end-to-end tests: acts as the signed-in test user to put a script, a brand kit and real footage of the
 * FIXTURE demo app into their project. Usage: tsx seed-cli.ts <projectId> script | record <scene,scene> | edit <scene> <narration>
 */
import { createClient } from "@supabase/supabase-js";
import { createWorkerDb } from "@brag/jobs";
import { sceneSpec, type Database } from "@brag/contracts";
import { demoScenes, saveApproved, seedBrand, seedRecordings } from "./seed.ts";

const url = process.env.SUPABASE_URL ?? "";
if (process.env.NODE_ENV === "production" || !["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error("Fixture data only goes into a local database.");
const [projectId = "", command, a = "", b = ""] = process.argv.slice(2);
const db = createClient<Database>(url, process.env.SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
const signIn = await db.auth.signInWithPassword({ email: process.env.E2E_EMAIL!, password: process.env.E2E_PASSWORD! });
if (signIn.error) throw signIn.error;
const project = await db.from("projects").select("workspace_id").eq("id", projectId).single();
if (project.error) throw new Error(project.error.message);
const t = { db, projectId, workspaceId: project.data.workspace_id };
const latest = async () => {
  const { data, error } = await db.from("storyboard_versions").select("id,scenes(position,spec)").eq("project_id", projectId).order("version", { ascending: false }).limit(1).single();
  if (error) throw new Error(error.message);
  return { id: data.id, scenes: data.scenes.sort((x, y) => x.position - y.position).map((s) => sceneSpec.parse(s.spec)) };
};
if (command === "script") { await seedBrand(t); await saveApproved(t, demoScenes()); }
else if (command === "record") { const v = await latest(), only = a.split(",").map(Number); await seedRecordings(t, createWorkerDb(), v.id, v.scenes, (i) => only.includes(i)); }
else if (command === "edit") { const v = await latest(); await saveApproved(t, v.scenes.map((s, i) => (i === Number(a) ? { ...s, narration: b } : s)), v.id); }
else throw new Error("Unknown command");
process.exit(0);
