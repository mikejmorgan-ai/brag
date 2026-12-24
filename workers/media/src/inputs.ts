import { JobError, projectBrief } from "@brag/contracts";
import type { Db, Job } from "@brag/jobs";

/** Voice choices and ending text from the project's brief, limited to the job's own workspace. */
export async function readBrief(db: Db, job: Job) {
  const { data, error } = await db.from("project_briefs").select("voice_id,pronunciations,call_to_action,application_url").eq("project_id", job.project_id).eq("workspace_id", job.workspace_id).single();
  if (error) throw new JobError("inputs_unavailable", "The project's details couldn't be read.", true);
  const p = projectBrief.shape.pronunciations.safeParse(data.pronunciations);
  if (!p.success) throw new JobError("invalid_pronunciations", "A pronunciation in this project can't be used. Check them in the project's options.");
  return { voiceId: data.voice_id, pronunciations: p.data, callToAction: data.call_to_action, applicationUrl: data.application_url };
}
