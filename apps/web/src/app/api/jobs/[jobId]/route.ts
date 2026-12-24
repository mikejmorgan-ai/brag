import { z } from "zod";
import { getContext } from "@/lib/session";

export async function GET(_: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const ctx = await getContext();
  const id = z.uuid().safeParse((await params).jobId);
  if (ctx.mode === "sample" || !id.success) return Response.json({ error: "not_found" }, { status: 404 });
  const [job, events] = await Promise.all([
    ctx.db.from("jobs").select("id,kind,status,blocked_code,error,result,attempt,max_attempts,cancel_requested_at,created_at,started_at,finished_at,scene_key").eq("id", id.data).maybeSingle(),
    ctx.db.from("job_events").select("id,level,type,message,created_at").eq("job_id", id.data).order("id", { ascending: false }).limit(100),
  ]);
  if (!job.data) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ job: job.data, events: (events.data ?? []).reverse() }, { headers: { "cache-control": "no-store" } });
}
