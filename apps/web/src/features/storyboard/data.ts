import "server-only";
import { z } from "zod";
import type { AppContext } from "@/lib/session";

/** One thing the founder said and, once the job is done, what Brag answered. */
export interface Turn { id: string; said: string; reply: string | null; state: "waiting" | "done" | "failed" }

const asked = z.object({ sceneKey: z.null(), instruction: z.string().min(1) });

/** The chat is the history of whole-script requests, so it needs no table of its own. */
export async function loadChat(ctx: AppContext, projectId: string): Promise<Turn[]> {
  if (ctx.mode === "sample") return [];
  const jobs = await ctx.db.from("jobs").select("id,status,payload").eq("project_id", projectId).eq("kind", "regenerate_scene").is("payload->>sceneKey", null).order("created_at", { ascending: false }).limit(20);
  if (jobs.error) throw new Error(jobs.error.message);
  const said = jobs.data.flatMap((j) => { const p = asked.safeParse(j.payload); return p.success ? [{ id: j.id, status: j.status, said: p.data.instruction }] : []; }).reverse();
  if (!said.length) return [];
  const events = await ctx.db.from("job_events").select("job_id,message").in("job_id", said.map((t) => t.id)).eq("type", "chat.reply").order("id");
  if (events.error) throw new Error(events.error.message);
  const replies = new Map(events.data.map((e) => [e.job_id, e.message]));
  return said.map((t) => ({ id: t.id, said: t.said, reply: replies.get(t.id) ?? null, state: t.status === "queued" || t.status === "running" ? "waiting" : t.status === "completed" ? "done" : "failed" }));
}

/** Black-and-white thumbnails use the page pictures from the newest read of the app, keyed by address. */
export async function loadShots(ctx: AppContext, projectId: string): Promise<Record<string, string>> {
  if (ctx.mode === "sample") return {};
  const { data, error } = await ctx.db.from("application_pages").select("url,screenshot_artifact_id").eq("project_id", projectId).not("screenshot_artifact_id", "is", null).order("observed_at").limit(100);
  if (error) throw new Error(error.message);
  return Object.fromEntries(data.map((p) => [p.url.split("#")[0]!, p.screenshot_artifact_id!]));
}
